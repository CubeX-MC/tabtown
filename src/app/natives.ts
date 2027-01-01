import * as Y from 'yjs';
import { createRentalEngine, createSponsorDesk } from '../../packages/core/src/native/engine';
import { pruneMoved } from '../../packages/core/src/native/crowding';
import { createNativeBirth, MAX_ENDOWMENT, type BirthDeps, type NativeDraft } from './nativeBirth';
import { issueSponsorClaim } from '../../packages/core/src/native/market';
import type { NativeSensoryContext, PromptMessage } from '../../packages/core/src/native/prompt';
import { createNativeRegistry, readNativeDoc, writeNativeDoc, NATIVE_MAP, SPONSOR_MAP, type NativeRecord } from '../../packages/core/src/native/registry';
import type {
  ComputeRentalConfig, NativeId, NativeSwarmHarness, NativeTickCommitPayload,
} from '../../packages/core/src/protocol/v2_2';
import type { EnvelopeSigner } from '../crypto/signing';
import type { AuthedLink, Transport } from '../net/transport';
import type { ChunkKey, LinkPayload, PeerId, SignedEnvelope } from '../types/protocol';
import { t } from '../i18n';

/** 浏览器里的世界原住民：工作区存在区块文档里，远区块只取数据、不渲染。 */

export interface NativeDeps extends Pick<BirthDeps, 'cradle' | 'onInvite' | 'onBorn' | 'displayName' | 'position' | 'isVital'> {
  signer: EnvelopeSigner;
  transport: () => Transport;
  /** 已打开的区块文档；未打开返回 undefined */
  docOf: (chunk: ChunkKey) => Y.Doc | undefined;
  chunk: () => ChunkKey;
  window: () => readonly ChunkKey[];
  config: () => ComputeRentalConfig;
  model: () => { label: string; tier: number } | null;
  generate: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  trustOf: (peer: PeerId) => number;
  isLowQuality: (peer: PeerId) => boolean;
  sense?: (native: NativeSwarmHarness) => NativeSensoryContext;
  hostRuins: () => { kind: 'prop' | 'note'; id: string }[];
  /** 给出过算力的宿主回一张推理券 */
  reward: (executor: PeerId) => void;
  onTick: (native: NativeSwarmHarness, env: SignedEnvelope<NativeTickCommitPayload>) => void;
  onChange: () => void;
  redeemed?: readonly string[];
  saveRedeemed?: (ledger: string[]) => void;
  now?: () => number;
}

export type { NativeDraft };

type NativePayload = Extract<LinkPayload, { type: `native_${string}` }>;

import { fromBase64, toBase64 } from '../state/base64';
const DISCOVER_MS = 60_000;
export const createNatives = (deps: NativeDeps) => {
  const now = deps.now ?? Date.now;
  const { signer } = deps;
  const registry = createNativeRegistry(now);
  const remote = new Map<ChunkKey, Y.Doc>();
  const asked = new Map<string, number>();
  const watched = new Set<ChunkKey>();
  let witnessed = 0;
  let discoveredAt = 0;

  const docFor = (chunk: ChunkKey): Y.Doc => {
    const local = deps.docOf(chunk);
    if (local) return local;
    const doc = remote.get(chunk) ?? new Y.Doc();
    remote.set(chunk, doc);
    return doc;
  };
  const persist = (record: NativeRecord) => {
    writeNativeDoc(docFor(record.state.chunk), registry, record.state.nativeId);
    // 搬了家的原住民，从旧街区的文档里除名
    for (const chunk of new Set([...deps.window(), ...remote.keys()])) {
      const doc = deps.docOf(chunk) ?? remote.get(chunk);
      if (doc) pruneMoved(doc, chunk, registry);
    }
    deps.onChange();
  };
  const toAll = <T>(env: SignedEnvelope<T>) => {
    for (const link of deps.transport().links()) deps.transport().send(link, env as unknown as SignedEnvelope<LinkPayload>);
  };

  const engine = createRentalEngine({
    signer,
    registry,
    now,
    config: deps.config,
    model: deps.model,
    generate: deps.generate,
    chunk: deps.chunk,
    broadcast: toAll,
    persist,
    sendRedeem: (issuer, payload) => {
      for (const link of deps.transport().links()) if (link.peerId === issuer) deps.transport().send(link, payload);
    },
    trustOf: deps.trustOf,
    isLowQuality: deps.isLowQuality,
    ...(deps.sense ? { sense: deps.sense } : {}),
    hostRuins: deps.hostRuins,
    onTick: (record, env) => {
      witnessed += env.payload.worldActions.filter((a) => a.type === 'restore_memory').length;
      const native = registry.get(record.state.nativeId);
      if (native) deps.onTick(native, env);
    },
  });

  const desk = createSponsorDesk({
    issuer: signer.peerId,
    registry,
    now,
    redeemed: deps.redeemed,
    onRedeemed: (executor, _claim, ledger) => {
      deps.saveRedeemed?.(ledger.slice(-500));
      deps.reward(executor);
    },
  });

  /** 区块文档有变化：收进可信的部分，再把被篡改或落后的记录写回去 */
  const sync = () => {
    let changed = false;
    for (const chunk of deps.window()) {
      const doc = deps.docOf(chunk);
      if (!doc) continue;
      remote.delete(chunk);
      changed = readNativeDoc(doc, registry) || changed;
      pruneMoved(doc, chunk, registry);
      for (const s of registry.list(chunk)) writeNativeDoc(doc, registry, s.nativeId);
    }
    if (changed) deps.onChange();
  };

  const ask = (link: AuthedLink, chunk: ChunkKey) => {
    const key = `${link.peerId}|${chunk}`;
    if (now() - (asked.get(key) ?? -Infinity) < DISCOVER_MS) return;
    asked.set(key, now());
    deps.transport().send(link, { type: 'native_doc_request', chunk });
  };
  /** 全图出租时，向远处邻居打听他们身边的原住民 */
  const discover = (links: readonly AuthedLink[] = deps.transport().links()) => {
    const { enabled, scope } = deps.config();
    if (!enabled || scope !== 'global_market') {
      if (watched.size) {
        watched.clear();
        deps.transport().setWatch([]);
      }
      return;
    }
    for (const link of links) if (!deps.window().includes(link.chunk)) ask(link, link.chunk);
  };

  const answerDocRequest = (chunk: ChunkKey, link: AuthedLink) => {
    const natives = registry.list(chunk);
    if (!natives.length) return;
    const doc = new Y.Doc();
    for (const s of natives) writeNativeDoc(doc, registry, s.nativeId);
    deps.transport().send(link, { type: 'native_doc_state', chunk, update: toBase64(Y.encodeStateAsUpdate(doc)) });
    doc.destroy();
  };
  const takeDocState = (chunk: ChunkKey, update: string) => {
    const temp = new Y.Doc();
    try {
      Y.applyUpdate(temp, fromBase64(update));
      // Validate the untrusted reply in a temporary document first. Only known native
      // maps are considered; any unknown root collection is ignored, never copied/merged.
      const changed = readNativeDoc(temp, registry);
      const validIds = new Set<string>();
      for (const [key, record] of temp.getMap<NativeRecord>(NATIVE_MAP).entries()) {
        if (registry.recordOf(key as never) && record?.state?.nativeId === key) validIds.add(key);
      }
      for (const claim of temp.getMap<{ terms?: { beneficiaryPeerId?: string }; signature?: string }>(SPONSOR_MAP).values()) {
        const beneficiary = claim?.terms?.beneficiaryPeerId;
        if (typeof beneficiary !== 'string' || typeof claim.signature !== 'string') continue;
        if (registry.sponsorsOf(beneficiary as never).some((c) => c.signature === claim.signature)) validIds.add(beneficiary);
      }
      if (!validIds.size) return;
      const doc = docFor(chunk);
      let wrote = false;
      for (const nativeId of validIds) wrote = writeNativeDoc(doc, registry, nativeId as never) || wrote;
      if (!changed && !wrote) return;
      if (!deps.window().includes(chunk) && doc.getMap(NATIVE_MAP).size) {
        watched.add(chunk);
        deps.transport().setWatch([...watched]);
      }
      deps.onChange();
    } catch (err) {
      console.warn('[natives] 丢弃无法解析的原住民数据', err);
    } finally {
      temp.destroy();
    }
  };

  const birth = createNativeBirth({ ...deps, registry, persist, now, isLoaded: (chunk) => !!deps.docOf(chunk) });
  const spendable = (ticks: number) => Number.isInteger(ticks) && ticks >= 1 && ticks <= MAX_ENDOWMENT;

  return {
    sync,
    discover,
    receive: (env: SignedEnvelope<NativePayload>, link: AuthedLink) => {
      const { payload } = env;
      switch (payload.type) {
        case 'native_lease_bid': return engine.onBid(env as never);
        case 'native_tick_commit': {
          const applied = registry.commit(env as unknown as SignedEnvelope<NativeTickCommitPayload>);
          if (!applied.ok) return void (applied.error === 'stale_state' && ask(link, payload.chunk));
          persist(applied.record);
          const native = registry.get(applied.record.state.nativeId);
          if (native) deps.onTick(native, env as unknown as SignedEnvelope<NativeTickCommitPayload>);
          return;
        }
        case 'native_claim_redeem': return void desk.handle(link.peerId, payload);
        case 'native_doc_request': return answerDocRequest(payload.chunk, link);
        case 'native_doc_state': {
          // Only accept a one-shot reply to a request this node actually sent to that peer.
          const key = `${link.peerId}|${payload.chunk}`;
          const requestedAt = asked.get(key);
          if (requestedAt === undefined || now() - requestedAt > DISCOVER_MS) return;
          asked.delete(key);
          return takeDocState(payload.chunk, payload.update);
        }
        case 'native_cosign_request': return birth.onRequest(payload, link);
        case 'native_cosign': return birth.onCosign(payload.nativeId, payload.signature, link);
      }
    },
    step: async (): Promise<void> => {
      if (now() - discoveredAt >= DISCOVER_MS) {
        discoveredAt = now();
        discover();
      }
      if (await engine.step()) deps.onChange();
    },
    found: birth.found,
    gather: birth.gather,
    acceptInvite: birth.accept,
    declineInvite: birth.decline,
    sponsor: (nativeId: NativeId, ticks: number): string | null => {
      const record = registry.recordOf(nativeId);
      if (!record || !spendable(ticks)) return t('赞助失败');
      const at = now();
      const claim = issueSponsorClaim(signer, nativeId, ticks, deps.displayName(), `sp-${nativeId.slice(7)}-${at}`, at);
      if (!registry.addSponsor(claim)) return t('赞助失败');
      persist(record);
      return null;
    },
    /** 有人对它说话；只有当值的宿主会因此提前回应 */
    address: (nativeId: NativeId, actorId: string, name: string, text: string) => engine.address(nativeId, { actorId, name, text, ts: now() }),
    has: (id: string): boolean => id.startsWith('native:') && !!registry.get(id as NativeId),
    /** 画面里应当出现的原住民 */
    visible: (): NativeSwarmHarness[] => deps.window().flatMap((chunk) => registry.list(chunk)),
    all: (): NativeSwarmHarness[] => registry.list(),
    stats: () => ({ ...engine.stats(), witnessed }),
  };
};
