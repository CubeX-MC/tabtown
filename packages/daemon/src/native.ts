import * as Y from 'yjs';
import {
  createNativeRegistry, createRentalEngine, createSponsorDesk, escapeUntrustedWorldText, issueCoreClaim, issueSponsorClaim,
  MAX_NATIVE_STATE_B64,
  nativeIdOf, pruneMoved, readNativeDoc, roomyChunk, shiftPos, writeNativeDoc, NATIVE_MAP, SPONSOR_MAP,
  type ChunkKey, type ComputeRentalConfig, type CoreSignedClaim, type EnvelopeSigner, type NativeClaimRedeemPayload,
  type NativeGenesisPayload, type NativeId, type NativeLeaseBidPayload, type NativeRecord, type NativeSwarmHarness, type NativeTickCommitPayload,
  type PeerId, type NativeSensoryContext, type PromptMessage, type SignedEnvelope, type StorageAdapter, type TransportAdapter, type Vec3,
} from 'tabtown-core';
import { createNativeCradle } from './nativeCradle.js';
import type { BudgetGate } from './sandbox/budgetGate.js';

/** Headless hosting of world natives: chunk documents without any renderer. */

export interface NativeHostOptions {
  signer: EnvelopeSigner;
  transport: TransportAdapter;
  storage: StorageAdapter;
  budget: BudgetGate;
  displayName: string;
  now: () => number;
  chunk: () => ChunkKey;
  pos: () => Vec3;
  /** Optional shared Y.Doc accessor so WebRTC mode syncs nativeAgents/nativeSponsors over CRDT. */
  docOf?: (chunk: ChunkKey) => Y.Doc;
  /** Optional non-creating check used to avoid instantiating an unloaded chunk doc. */
  hasDoc?: (chunk: ChunkKey) => boolean;
  /** Optional list of currently loaded chunk docs to prune moved natives without caching Y.Doc refs. */
  knownChunks?: () => Iterable<ChunkKey>;
  /** When true (unified WebRTC mesh), suppress browser-unknown legacy beacon/genesis/sponsor broadcasts. */
  isWebRtc?: boolean;
  rental?: Partial<ComputeRentalConfig>;
  /** absent: this daemon never takes rental work */
  generate?: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  modelLabel?: string;
  modelTier?: number;
  sense?: (native: NativeSwarmHarness) => NativeSensoryContext;
  trustOf: (peer: PeerId) => number;
  onSay?: (nativeId: NativeId, name: string, text: string, seq: number, ts: number) => void;
  /** Optional hook after a resonance birth has been written into the chunk doc. */
  onBorn?: (record: NativeRecord) => void;
  cradleAt: (propId: string) => Vec3 | null;
  others: () => Iterable<[PeerId, Vec3]>;
}

const BEACON_MS = 60_000;
const REDEEMED_KEY = 'state:nativeRedeemed';
const REWARD_PREFIX = 'native-reward-';

const encode = (doc: Y.Doc): string => Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');

export const createNativeHost = async (opts: NativeHostOptions) => {
  const { signer, now } = opts;
  const registry = createNativeRegistry(now);
  const fallbackDocs = new Map<ChunkKey, Y.Doc>();
  const borrowedChunks = new Set<ChunkKey>();
  const requested = new Map<string, number>();
  let lastBeaconAt = 0;

  const docOf = (chunk: ChunkKey): Y.Doc => {
    borrowedChunks.add(chunk);
    if (opts.docOf) return opts.docOf(chunk);
    let fallback = fallbackDocs.get(chunk);
    if (!fallback) {
      fallback = new Y.Doc();
      fallbackDocs.set(chunk, fallback);
    }
    return fallback;
  };
  const hasExistingDoc = (chunk: ChunkKey): boolean =>
    opts.hasDoc ? opts.hasDoc(chunk) : Boolean(opts.docOf) && borrowedChunks.has(chunk) || fallbackDocs.has(chunk);
  const applyState = (chunk: ChunkKey, update: string) => {
    const temp = new Y.Doc();
    try {
      Y.applyUpdate(temp, Buffer.from(update, 'base64'));
      // Decode/validate in a temporary doc; known native maps only, unknown collections ignored.
      readNativeDoc(temp, registry);
      const validIds = new Set<string>();
      for (const [key, record] of temp.getMap<NativeRecord>(NATIVE_MAP).entries()) {
        if (registry.recordOf(key as NativeId) && record?.state?.nativeId === key) validIds.add(key);
      }
      for (const claim of temp.getMap<CoreSignedClaim>(SPONSOR_MAP).values()) {
        const beneficiary = claim?.terms?.beneficiaryPeerId;
        if (typeof beneficiary !== 'string') continue;
        if (registry.sponsorsOf(beneficiary as NativeId).some((c) => c.signature === claim.signature)) validIds.add(beneficiary);
      }
      if (!validIds.size) return;
      const doc = docOf(chunk);
      for (const id of validIds) writeNativeDoc(doc, registry, id as NativeId);
      // Repair our own replica if the peer's copy carried something we reject.
      pruneMoved(doc, chunk, registry);
      for (const s of registry.list(chunk)) writeNativeDoc(doc, registry, s.nativeId);
    } catch {
      // A malformed update from a stranger is dropped; our replica is unchanged.
    } finally {
      temp.destroy();
    }
  };

  const persist = (record: NativeRecord): boolean => {
    const doc = docOf(record.state.chunk);
    writeNativeDoc(doc, registry, record.state.nativeId);
    const chunks = opts.knownChunks ? [...opts.knownChunks()] : [...borrowedChunks];
    for (const chunk of chunks) pruneMoved(docOf(chunk), chunk, registry);
    return doc.getMap<NativeRecord>(NATIVE_MAP).get(record.state.nativeId)?.state?.stateHash === record.state.stateHash;
  };
  const send = <T>(payload: T, to?: PeerId) => {
    const env = signer.sign(payload);
    if (to) opts.transport.send(to, env);
    else opts.transport.broadcast(env);
    return env;
  };
  const sayFrom = (env: SignedEnvelope<NativeTickCommitPayload>) => {
    const native = registry.get(env.payload.nativeId);
    for (const action of env.payload.worldActions) {
      if (native && action.type === 'say') opts.onSay?.(native.nativeId, native.genesisCore.name, action.text, env.seq, env.timestamp);
    }
  };

  const engine = createRentalEngine({
    signer,
    registry,
    now,
    config: () => ({ enabled: !!opts.generate, scope: 'local_chunk', pricingMode: 'public_charity', maxTicksPerHour: 60, minSponsorTrust: 0.5, ...opts.rental }),
    model: () => (opts.generate ? { label: opts.modelLabel ?? 'Daemon-LLM', tier: opts.modelTier ?? 2 } : null),
    generate: async (messages, maxTokens) => {
      const verdict = opts.budget.consumeNativeTick();
      if (!verdict.ok) throw new Error(verdict.reason);
      return opts.generate!(messages, Math.min(maxTokens, opts.budget.config().maxTokensPerProxy));
    },
    chunk: opts.chunk,
    broadcast: (env) => opts.transport.broadcast(env),
    persist,
    sendRedeem: (issuer, payload) => void send(payload, issuer),
    trustOf: opts.trustOf,
    ...(opts.sense ? { sense: opts.sense } : {}),
    onTick: (_record, env) => sayFrom(env),
  });

  const desk = createSponsorDesk({
    issuer: signer.peerId,
    registry,
    now,
    redeemed: (await opts.storage.get<string[]>(REDEEMED_KEY)) ?? [],
    onRedeemed: (executor, claim, ledger) => {
      void opts.storage.set(REDEEMED_KEY, ledger.slice(-500));
      // The reward is a new claim on my own compute, so it is bounded by the same budget.
      if (!opts.budget.consumeClaimIssue(1).ok) return;
      const reward = issueCoreClaim(signer, {
        claimId: `${REWARD_PREFIX}${claim.terms.claimId}-${ledger.length}`,
        issuerName: opts.displayName.slice(0, 20),
        beneficiaryPeerId: executor,
        kind: 'proxy_inference',
        amount: 1,
        serviceKind: 'proxy_inference',
        priorityWeight: 1,
        description: '为世界原住民提供算力的回报',
        transferable: true,
        burnOnRedeem: true,
        issuedAt: now(),
      });
      send({ type: 'claim_transfer', claim: reward }, executor);
    },
  });

  const cradle = createNativeCradle({
    signer, registry, persist, now,
    transport: opts.transport, chunk: opts.chunk, pos: opts.pos, cradleAt: opts.cradleAt, others: opts.others, isWebRtc: opts.isWebRtc,
    ...(opts.onBorn ? { onBorn: opts.onBorn } : {}),
  });

  const requestChunk = (chunk: ChunkKey, from: PeerId) => {
    const key = `${chunk}|${from}`;
    if (now() - (requested.get(key) ?? 0) < BEACON_MS) return;
    requested.set(key, now());
    send({ type: 'native_doc_request', chunk }, from);
  };

  const beacon = () => {
    if (opts.isWebRtc || now() - lastBeaconAt < BEACON_MS) return;
    const mine = registry.list().filter((s) =>
      registry.recordOf(s.nativeId)?.genesis.senderPeerId === signer.peerId || registry.sponsorsOf(s.nativeId).some((c) => c.terms.issuerPeerId === signer.peerId));
    if (!mine.length) return;
    lastBeaconAt = now();
    for (const chunk of new Set(mine.map((s) => s.chunk))) {
      const natives = mine.filter((s) => s.chunk === chunk).map((s) => ({
        nativeId: s.nativeId, stateVersion: s.stateVersion, sponsorWeight: Math.max(0, ...registry.sponsorsOf(s.nativeId).map((c) => c.terms.priorityWeight ?? 0)),
      }));
      send({ type: 'native_lease_beacon', chunk, natives });
    }
  };

  const spend = (ticks: unknown): { ok: true; ticks: number } | { ok: false; error: string } => {
    if (!Number.isInteger(ticks) || (ticks as number) < 1 || (ticks as number) > 100) return { ok: false, error: 'invalid_ticks' };
    const verdict = opts.budget.consumeClaimIssue(ticks as number);
    return verdict.ok ? { ok: true, ticks: ticks as number } : { ok: false, error: verdict.reason! };
  };

  return {
    engine,
    registry,
    /** true when the message was a native-protocol message */
    handle: (env: SignedEnvelope<unknown>, from: PeerId): boolean => {
      const p = env.payload as { type: string; chunk?: ChunkKey; natives?: { nativeId: NativeId; stateVersion: number }[]; update?: string; claim?: CoreSignedClaim };
      switch (p.type) {
        case 'native_genesis': {
          if (opts.isWebRtc) return true;
          const born = registry.found(env as SignedEnvelope<NativeGenesisPayload>);
          if (born.ok) persist(born.record);
          return true;
        }
        case 'native_lease_bid':
          engine.onBid(env as SignedEnvelope<NativeLeaseBidPayload>);
          return true;
        case 'native_tick_commit': {
          const commit = env as SignedEnvelope<NativeTickCommitPayload>;
          const applied = registry.commit(commit);
          if (applied.ok) {
            persist(applied.record);
            sayFrom(commit);
          } else if (commit.payload.chunk && hasExistingDoc(commit.payload.chunk)) requestChunk(commit.payload.chunk, from);
          return true;
        }
        case 'native_cosign_request':
          cradle.onRequest(env.payload as Record<string, unknown>, from);
          return true;
        case 'native_cosign':
          cradle.onCosign(env.payload as Record<string, unknown>, from);
          return true;
        case 'native_claim_redeem':
          desk.handle(from, p as unknown as NativeClaimRedeemPayload);
          return true;
        case 'native_sponsor':
          if (opts.isWebRtc) return true;
          if (p.claim && registry.addSponsor(p.claim)) {
            const native = registry.get(p.claim.terms.beneficiaryPeerId as NativeId);
            const record = native && registry.recordOf(native.nativeId);
            if (record) persist(record);
          }
          return true;
        case 'native_lease_beacon': {
          if (opts.isWebRtc) return true;
          const isWanted = opts.rental?.scope === 'global_market' || p.chunk === opts.chunk();
          const isStale = p.natives?.some((n) => (registry.get(n.nativeId)?.stateVersion ?? -1) < n.stateVersion);
          if (p.chunk && isWanted && isStale) requestChunk(p.chunk, from);
          return true;
        }
        case 'native_doc_request': {
          const doc = p.chunk && (opts.hasDoc ? opts.hasDoc(p.chunk) : hasExistingDoc(p.chunk)) ? docOf(p.chunk) : undefined;
          if (doc?.getMap(NATIVE_MAP).size) send({ type: 'native_doc_state', chunk: p.chunk, update: encode(doc) }, from);
          return true;
        }
        case 'native_doc_state': {
          if (!p.chunk || typeof p.update !== 'string' || p.update.length > MAX_NATIVE_STATE_B64) return true;
          // Only accept a one-shot reply to our own request to this exact peer.
          const key = `${p.chunk}|${from}`;
          const requestedAt = requested.get(key);
          if (requestedAt === undefined || now() - requestedAt > BEACON_MS) return true;
          requested.delete(key);
          applyState(p.chunk, p.update);
          return true;
        }
        case 'claim_transfer':
          if (p.claim?.terms?.claimId?.startsWith(REWARD_PREFIX) && p.claim.terms.beneficiaryPeerId === signer.peerId) engine.noteRedeemed();
          return false; // the citizen still files it among held claims
        default:
          return false;
      }
    },
    /** One scheduling step: announce what I back, then maybe host one tick. */
    step: async (): Promise<NativeId | null> => {
      beacon();
      return engine.step();
    },
    create: (args: Record<string, unknown>) => {
      const paid = spend(args.ticks);
      if (!paid.ok) return paid;
      const at = now();
      const genesisCore = {
        name: escapeUntrustedWorldText(String(args.name ?? ''), 24),
        temperament: escapeUntrustedWorldText(String(args.temperament ?? ''), 160),
        coreValues: (Array.isArray(args.coreValues) ? args.coreValues : []).slice(0, 4).map((v) => escapeUntrustedWorldText(String(v), 80)).filter(Boolean),
        createdAt: at,
        founderPeerIds: [signer.peerId],
      };
      const nativeId = nativeIdOf(genesisCore);
      const endowmentClaim = issueSponsorClaim(signer, nativeId, paid.ticks, opts.displayName, `endow-${nativeId}`, at);
      const here = opts.chunk();
      const chunk = roomyChunk(registry, here);
      if (!chunk) return { ok: false as const, error: 'chunk_full' };
      const env = signer.sign<NativeGenesisPayload>({
        type: 'native_genesis', genesisCore, initialGoal: String(args.goal ?? ''), chunk, pos: shiftPos(opts.pos(), here, chunk), endowmentClaim,
      });
      const born = registry.found(env);
      if (!born.ok) return born;
      if (!persist(born.record)) return { ok: false as const, error: 'write_rejected' };
      if (!opts.isWebRtc) opts.transport.broadcast(env);
      return { ok: true as const, nativeId, chunk: born.record.state.chunk, eventSeq: env.seq };
    },
    sponsor: (args: Record<string, unknown>) => {
      const nativeId = String(args.nativeId ?? '') as NativeId;
      const record = registry.recordOf(nativeId);
      if (!record) return { ok: false as const, error: 'native_not_found' };
      const paid = spend(args.ticks);
      if (!paid.ok) return paid;
      const claim = issueSponsorClaim(signer, nativeId, paid.ticks, opts.displayName, `sp-${nativeId.slice(7)}-${now()}`, now());
      if (!registry.addSponsor(claim)) return { ok: false as const, error: 'invalid_claim' };
      if (!persist(record)) return { ok: false as const, error: 'write_rejected' };
      const chunk = record.state.chunk;
      if (opts.isWebRtc) return { ok: true as const, nativeId, chunk, claimId: claim.terms.claimId };
      const env = send({ type: 'native_sponsor', claim });
      return { ok: true as const, nativeId, chunk, claimId: claim.terms.claimId, eventSeq: env.seq };
    },
    syncChunk: (chunk: ChunkKey, doc: Y.Doc): boolean => {
      borrowedChunks.add(chunk);
      const changed = readNativeDoc(doc, registry);
      pruneMoved(doc, chunk, registry);
      for (const s of registry.list(chunk)) writeNativeDoc(doc, registry, s.nativeId);
      return changed;
    },
    gather: cradle.gather,
    cosign: cradle.cosign,
    view: () => ({ natives: registry.list(), rental: engine.stats(), invites: cradle.invites() }),
    chunkState: (chunk: ChunkKey): string | null => {
      if (!hasExistingDoc(chunk)) return null;
      const doc = opts.docOf ? opts.docOf(chunk) : fallbackDocs.get(chunk);
      return doc ? encode(doc) : null;
    },
  };
};
