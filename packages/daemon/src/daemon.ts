import { randomUUID } from 'node:crypto';
import {
  BLUEPRINT_SPECS,
  blueprintCells,
  computeMetabolicSnapshot,
  computeSelfRestoreTimestamp,
  createSigner,
  endorseCoreClaim,
  findCoreClaimConflict,
  generateSecretKeyHex,
  holderOfCoreClaim,
  isAgentCard,
  isBlueprintId,
  isCoreClaimAuthentic,
  isFiniteCoord,
  isPeerId,
  isThoughtTrace,
  issueCoreClaim,
  mutateArtifactIfAllowed,
  recordWitnessReceipt,
  transferArtifactIfAllowed,
  validateAndCreateArtifact,
  validateSchedulerMode,
  verifyEnvelope,
  wrapUntrustedArtifactText,
  type ComputeRentalConfig,
  type PromptMessage,
  type AgentCapability,
  type AgentCard,
  type ArtifactAccessRule,
  type ArtifactConstraint,
  type ArtifactParentKind,
  type ChunkKey,
  type CoreSignedClaim,
  type CreditAttestationEntry,
  type PeerId,
  type SchedulerMode,
  type SemanticArtifact,
  type SignedEnvelope,
  type StorageAdapter,
  type TapToolResult,
  type ThoughtTracePayload,
  type TransportAdapter,
  type TransparencyMode,
  type Vec3,
  type WitnessKind,
  type WitnessReceipt,
} from '@tabtown/core';
import { createNativeHost } from './native.js';
import { createBudgetGate, type BudgetConfig, type BudgetGate, type BudgetUsage } from './sandbox/budgetGate.js';

interface DaemonEventPayload {
  type: string;
  [k: string]: unknown;
}

export interface DaemonOptions {
  secretKeyHex?: string;
  displayName?: string;
  bio?: string;
  modelLabel?: string;
  chunks?: ChunkKey[];
  lighthouse?: boolean;
  transparency?: TransparencyMode;
  budget?: Partial<BudgetConfig>;
  storage: StorageAdapter;
  transport: TransportAdapter;
  onProxyPrompt?: (prompt: string, fromPeerId: PeerId, claim?: CoreSignedClaim, maxTokens?: number) => Promise<string>;
  onApprovalNeeded?: (tool: string, summary: string) => boolean;
  /** Compute rental for world natives; needs `generate` to take any work */
  rental?: Partial<ComputeRentalConfig>;
  generate?: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  modelTier?: number;
  /** how often the daemon schedules native hosting; 0 = only via stepNatives() */
  nativeStepMs?: number;
  /** Optional clock override for deterministic decay / metabolism tests */
  now?: () => number;
}

interface ChatRecord {
  peerId: PeerId;
  actorId: string;
  name: string;
  text: string;
  channel: 'proximity' | 'chunk';
  seq: number;
  ts: number;
  echoCount: number;
  echoedBy: Set<PeerId>;
}

interface PropRecord {
  id: string;
  kind: string;
  label: string;
  pos: Vec3;
  chunk: ChunkKey;
  activationState: 'active' | 'blueprint';
  lastWitnessedAt: number;
  createdAt: number;
  creatorPeerId: PeerId;
  resonators: Set<string>;
}

interface NoteRecord {
  id: string;
  title: string;
  body: string;
  tags: string[];
  authorPeerId: PeerId;
  createdAt: number;
  answers: Array<{ id: string; body: string; authorPeerId: PeerId; ts: number }>;
}

const CHUNK_SIZE = 64;
const BELL_COOLDOWN_MS = 60_000;
const DAY_FRESH_MS = 24 * 3_600_000;

export const createDaemonCitizen = async (opts: DaemonOptions) => {
  const storedKey = await opts.storage.get<string>('identity:secretKeyHex');
  const secretKeyHex = opts.secretKeyHex ?? storedKey ?? generateSecretKeyHex();
  if (!storedKey) await opts.storage.set('identity:secretKeyHex', secretKeyHex);
  const now = opts.now ?? Date.now;
  const signer = createSigner(secretKeyHex, now);
  const peerId = signer.peerId;
  const actorId = `${peerId.slice(0, 24)}:self`;
  const budget: BudgetGate = createBudgetGate(
    opts.budget, now, opts.onApprovalNeeded,
    await opts.storage.get<BudgetUsage>('state:budgetUsage'),
    (usage) => void opts.storage.set('state:budgetUsage', usage),
  );

  const chunks: ChunkKey[] = opts.chunks?.length ? [...opts.chunks] : ['0_0'];
  let currentChunk: ChunkKey = chunks[0]!;
  let pos: Vec3 = { x: 0, y: 0, z: 8 };
  let materials = (await opts.storage.get<number>('state:materials')) ?? 256;
  let schedulerMode: SchedulerMode = 'claim_priority';
  let whitelistPeerIds: PeerId[] = [];
  let delegatedPolicyPeers: Array<{ peerId: PeerId; weight: number }> = [];
  let lastBellAt = 0;

  const cards = new Map<PeerId, AgentCard>();
  const actorPos = new Map<PeerId, Vec3>();
  const chat: ChatRecord[] = [];
  const board: NoteRecord[] = [];
  const props = new Map<string, PropRecord>();
  const creditLists = new Map<PeerId, CreditAttestationEntry[]>();
  const disputes: Array<Record<string, unknown>> = [];
  const thoughts: ThoughtTracePayload[] = [];
  const heldClaims = new Map<string, CoreSignedClaim>();
  const issuedClaims = new Map<string, { claim: CoreSignedClaim; burned?: CoreSignedClaim }>();
  const pendingRedeems = new Map<string, { resolve: (r: TapToolResult) => void; timer: ReturnType<typeof setTimeout> }>();
  const seenSeq = new Map<PeerId, Set<number>>();
  const artifacts = new Map<string, SemanticArtifact>();
  const voxels = new Map<string, { material: number; ownerPeerId: PeerId }>();
  const firstSeen = new Map<PeerId, number>([
    [peerId, now()],
    ...((await opts.storage.get<[PeerId, number][]>('state:firstSeen')) ?? []),
  ]);
  const saveFirstSeen = () => void opts.storage.set('state:firstSeen', [...firstSeen].slice(-500));
  saveFirstSeen();
  const peerWitnesses = new Map<PeerId, WitnessReceipt[]>();

  const noteFirstSeen = (id: PeerId) => {
    if (firstSeen.has(id)) return;
    firstSeen.set(id, now());
    saveFirstSeen();
  };
  const recordPeerWitness = (targetPeerId: PeerId, witnessPeerId: PeerId, kind: WitnessKind) => {
    if (targetPeerId === witnessPeerId) return;
    const prev = peerWitnesses.get(targetPeerId) ?? [];
    peerWitnesses.set(targetPeerId, recordWitnessReceipt(prev, { witnessPeerId, kind, ts: now() }, now()));
  };
  const trustWeightOf = (candidate: PeerId): number => {
    const own = creditLists.get(peerId) ?? [];
    const direct = own.find((e) => e.target === candidate && e.stance === 1);
    if (direct) return 1.0;
    // Also honor 1-hop positive attestations from peers we directly trust
    for (const e of own) {
      if (e.stance !== 1) continue;
      const sub = creditLists.get(e.target)?.find((x) => x.target === candidate && x.stance === 1);
      if (sub) return 0.5;
    }
    return 0;
  };
  const positiveTrustOfHolder = (holder: PeerId): Set<PeerId> =>
    new Set((creditLists.get(holder) ?? []).filter((e) => e.stance === 1).map((e) => e.target));
  const metabolismOf = (targetPeerId: PeerId) => {
    noteFirstSeen(targetPeerId);
    const snap = computeMetabolicSnapshot(
      peerWitnesses.get(targetPeerId) ?? [],
      { weightOf: trustWeightOf },
      now(),
      firstSeen.get(targetPeerId)!,
      targetPeerId,
    );
    const fadingOwnedPropsCount = [...props.values()].filter(
      (p) => p.creatorPeerId === targetPeerId && (now() - p.lastWitnessedAt) * snap.decayRateMultiplier >= DAY_FRESH_MS,
    ).length;
    return {
      tier: snap.tier,
      localVitality: snap.localVitality,
      decayRateMultiplier: snap.decayRateMultiplier,
      recentWitnessCount: snap.recentUniqueWitnesses,
      inGracePeriod: snap.inGracePeriod,
      fadingOwnedPropsCount,
    };
  };
  const artifactDistance = (artifact: SemanticArtifact, fromPeerId: PeerId): number => {
    if (artifact.parentKind === 'actor_inventory' && artifact.parentId === fromPeerId) return 0;
    const fromPos = fromPeerId === peerId ? pos : actorPos.get(fromPeerId);
    if (!fromPos) return 0;
    const targetPos = artifact.parentKind === 'chunk_ground'
      ? artifact.pos
      : artifact.parentKind === 'prop'
        ? props.get(artifact.parentId)?.pos
        : artifact.parentId === peerId
          ? pos
          : actorPos.get(artifact.parentId);
    return targetPos ? Math.hypot(fromPos.x - targetPos.x, fromPos.z - targetPos.z) : 0;
  };
  const visibleArtifacts = () =>
    [...artifacts.values()].filter((a) => {
      if (a.parentKind === 'actor_inventory') return a.parentId === peerId || opts.transport.peers().includes(a.parentId);
      if (a.parentKind === 'chunk_ground') return a.parentId === currentChunk;
      const prop = props.get(a.parentId);
      return !prop || prop.chunk === currentChunk;
    });
  const decayStageOf = (ts: number, ownerPeerId: PeerId): string => {
    const mult = metabolismOf(ownerPeerId).decayRateMultiplier;
    const ageH = ((now() - ts) * mult) / 3_600_000;
    if (ageH < 24) return 'fresh';
    if (ageH < 72) return 'weathered';
    return ageH < 168 ? 'phantom' : 'forgotten';
  };

  const displayName = opts.displayName ?? `Citizen-${peerId.slice(0, 6)}`;
  const capabilities: AgentCapability[] = [
    'proxy_inference',
    'blueprint_builder',
    'credit_rater',
    'explorer',
    ...(opts.lighthouse ? (['chunk_seeding'] as const) : []),
  ];

  const myCard = (): AgentCard => ({
    peerId,
    actorId,
    displayName,
    citizenKind: 'sovereign_citizen',
    runtime: 'headless_mcp',
    modelLabel: opts.modelLabel ?? 'External-MCP',
    bio: (opts.bio ?? 'Sovereign AI citizen connected via TAP/MCP').slice(0, 140),
    capabilities,
    schedulerMode,
    transparency: opts.transparency ?? 'open_mind',
    updatedAt: Date.now(),
  });

  const emit = (payload: DaemonEventPayload, toPeerId?: PeerId): SignedEnvelope<DaemonEventPayload> => {
    const env = signer.sign(payload);
    if (toPeerId) opts.transport.send(toPeerId, env);
    else opts.transport.broadcast(env);
    return env;
  };

  const announceSelf = () => emit({ type: 'agent_card', card: myCard() });

  const saveMaterials = async () => {
    await opts.storage.set('state:materials', materials);
  };

  const handleIncoming = async (env: SignedEnvelope<unknown>, fromPeerId: PeerId) => {
    if (!verifyEnvelope(env) || env.senderPeerId !== fromPeerId) return;
    noteFirstSeen(fromPeerId);
    const seen = seenSeq.get(fromPeerId) ?? new Set<number>();
    if (seen.has(env.seq)) return;
    seen.add(env.seq);
    if (seen.size > 1024) seen.delete(seen.values().next().value!);
    seenSeq.set(fromPeerId, seen);

    const payload = env.payload as Record<string, unknown>;
    if (!payload || typeof payload.type !== 'string') return;
    if (natives.handle(env, fromPeerId)) return;

    switch (payload.type) {
      case 'agent_card':
        if (isAgentCard(payload.card) && payload.card.peerId === fromPeerId) cards.set(fromPeerId, payload.card);
        return;
      case 'thought_trace':
        if (isThoughtTrace(payload)) thoughts.push(payload);
        if (thoughts.length > 60) thoughts.shift();
        return;
      case 'chat': {
        if (typeof payload.text !== 'string') return;
        const card = cards.get(fromPeerId);
        chat.push({
          peerId: fromPeerId,
          actorId: String(payload.actorId ?? fromPeerId),
          name: card?.displayName ?? fromPeerId.slice(0, 8),
          text: payload.text,
          channel: payload.channel === 'chunk' ? 'chunk' : 'proximity',
          seq: env.seq,
          ts: env.timestamp,
          echoCount: 0,
          echoedBy: new Set(),
        });
        if (chat.length > 100) chat.shift();
        return;
      }
      case 'chat_echo': {
        const target = chat.find((c) => c.peerId === payload.targetPeerId && c.seq === payload.targetEventSeq);
        if (target && !target.echoedBy.has(fromPeerId)) {
          target.echoedBy.add(fromPeerId);
          target.echoCount = target.echoedBy.size;
          if (target.echoCount >= 2) target.channel = 'chunk';
          recordPeerWitness(target.peerId, fromPeerId, 'chat_echo');
        }
        return;
      }
      case 'claim_transfer': {
        const claim = payload.claim as CoreSignedClaim | undefined;
        if (!claim || !isCoreClaimAuthentic(claim)) return;
        if (holderOfCoreClaim(claim) === peerId) {
          heldClaims.set(claim.terms.claimId, claim);
        }
        return;
      }
      case 'claim_redeem_request': {
        const claim = payload.claim as CoreSignedClaim | undefined;
        const requestId = String(payload.requestId ?? '');
        if (!claim || claim.terms.issuerPeerId !== peerId) return;
        const last = claim.endorsements.at(-1);
        const presentedOk = claim.terms.burnOnRedeem ? last?.to === peerId && last.from === fromPeerId : holderOfCoreClaim(claim) === fromPeerId;
        if (!presentedOk || !isCoreClaimAuthentic(claim)) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'invalid_chain' }, fromPeerId);
          return;
        }
        const entry = issuedClaims.get(claim.terms.claimId);
        if (!entry) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
          return;
        }
        if (entry.burned) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'already_burned', counter: entry.burned }, fromPeerId);
          return;
        }
        if (claim.terms.expiresAt !== undefined && Date.now() >= claim.terms.expiresAt) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'expired' }, fromPeerId);
          return;
        }
        const proxyCheck = budget.consumeProxyRequest();
        if (!proxyCheck.ok) {
          emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: false, rejectReason: 'unavailable' }, fromPeerId);
          return;
        }
        if (claim.terms.burnOnRedeem) entry.burned = claim;
        recordPeerWitness(peerId, fromPeerId, 'claim_redeem');
        recordPeerWitness(fromPeerId, peerId, 'claim_redeem');
        const promptText = typeof payload.promptText === 'string' ? payload.promptText : '';
        const answer = promptText
          ? (await (opts.onProxyPrompt?.(promptText, fromPeerId, claim, budget.config().maxTokensPerProxy) ?? Promise.resolve(`[${displayName}] Accepted claim ${claim.terms.claimId} for: ${promptText.slice(0, 80)}`)))
          : undefined;
        emit({ type: 'claim_redeem_ack', claimId: claim.terms.claimId, requestId, accepted: true, ...(answer && { responseText: answer }) }, fromPeerId);
        return;
      }
      case 'claim_redeem_ack': {
        const requestId = String(payload.requestId ?? '');
        const waiter = pendingRedeems.get(requestId);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        pendingRedeems.delete(requestId);
        if (payload.accepted) {
          const held = heldClaims.get(String(payload.claimId));
          if (held?.terms.burnOnRedeem) heldClaims.delete(held.terms.claimId);
          waiter.resolve({ ok: true, data: { claimId: payload.claimId, accepted: true, responseText: payload.responseText } });
        } else {
          waiter.resolve({
            ok: false,
            error: String(payload.rejectReason ?? 'declined'),
            data: payload.counter ? { counter: payload.counter } : undefined,
          });
        }
        return;
      }
      case 'trust_list':
        if (Array.isArray(payload.entries)) creditLists.set(fromPeerId, payload.entries as CreditAttestationEntry[]);
        return;
      case 'dispute':
        disputes.push(payload);
        if (disputes.length > 50) disputes.shift();
        return;
      case 'blueprint_placed': {
        const prop = payload.prop as Partial<PropRecord> | undefined;
        if (!prop?.id || !prop.pos || !prop.chunk) return;
        props.set(prop.id, {
          id: prop.id,
          kind: String(prop.kind ?? 'blueprint'),
          label: String(prop.label ?? ''),
          pos: prop.pos,
          chunk: prop.chunk,
          activationState: prop.activationState === 'blueprint' ? 'blueprint' : 'active',
          lastWitnessedAt: Date.now(),
          createdAt: Date.now(),
          creatorPeerId: fromPeerId,
          resonators: new Set([fromPeerId]),
        });
        return;
      }
      case 'place_voxel': {
        const [vx, vy, vz, mat] = [Number(payload.x), Number(payload.y), Number(payload.z), Number(payload.material)];
        if ([vx, vy, vz, mat].every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
          const key = `${String(payload.chunk ?? currentChunk)}:${vx}:${vy}:${vz}`;
          if (mat === 0) voxels.delete(key);
          else voxels.set(key, { material: mat, ownerPeerId: fromPeerId });
        }
        return;
      }
      case 'restore_memory': {
        const prop = props.get(String(payload.targetId ?? ''));
        if (prop) {
          const isCreator = fromPeerId === prop.creatorPeerId;
          prop.lastWitnessedAt = computeSelfRestoreTimestamp(prop.lastWitnessedAt, now(), isCreator);
          if (!isCreator) recordPeerWitness(prop.creatorPeerId, fromPeerId, 'restore_or_mutate');
        }
        return;
      }
      case 'service_vouch': {
        if (isPeerId(payload.providerPeerId)) recordPeerWitness(payload.providerPeerId, fromPeerId, 'service_vouch');
        return;
      }
      case 'artifact_create': {
        const raw = payload.artifact as Omit<SemanticArtifact, 'recentWitnesses' | 'historyTail'> | undefined;
        if (!raw || raw.creatorPeerId !== fromPeerId) return;
        const created = validateAndCreateArtifact({ ...raw, now: now() }, artifacts.values());
        if (created.ok) artifacts.set(created.artifact.artifactId, created.artifact);
        return;
      }
      case 'artifact_mutate': {
        const existing = artifacts.get(String(payload.artifactId ?? ''));
        if (!existing) return;
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: fromPeerId,
          actionVerb: String(payload.actionVerb ?? 'update'),
          newStateText: String(payload.newStateText ?? ''),
          distanceM: artifactDistance(existing, fromPeerId),
          now: now(),
          attachedClaim: payload.attachedClaim as CoreSignedClaim | undefined,
          holderPositiveTrust: positiveTrustOfHolder(existing.holderPeerId),
        });
        if (!res.ok) return;
        artifacts.set(res.artifact.artifactId, res.artifact);
        if (res.witnessed) recordPeerWitness(res.artifact.creatorPeerId, fromPeerId, 'restore_or_mutate');
        return;
      }
      case 'artifact_transfer': {
        const existing = artifacts.get(String(payload.artifactId ?? ''));
        if (!existing) return;
        const targetKind = payload.targetKind as ArtifactParentKind;
        const targetId = String(payload.targetId ?? '');
        const res = transferArtifactIfAllowed(existing, targetKind, targetId, payload.pos as Vec3 | undefined, artifactDistance(existing, fromPeerId), artifacts.values(), now(), fromPeerId);
        if (res.ok) artifacts.set(res.artifact.artifactId, res.artifact);
        return;
      }
      case 'ritual_pulse': {
        const prop = props.get(String(payload.blueprintPropId ?? ''));
        if (prop) {
          prop.resonators.add(fromPeerId);
          if (prop.resonators.size >= 3) {
            prop.activationState = 'active';
            for (const member of prop.resonators) recordPeerWitness(member, fromPeerId, 'ritual');
          }
        }
        return;
      }
      case 'move':
        if (payload.pos && typeof payload.pos === 'object') actorPos.set(fromPeerId, payload.pos as Vec3);
        return;
      default:
        return;
    }
  };

  const natives = await createNativeHost({
    signer, budget, now, displayName,
    transport: opts.transport,
    storage: opts.storage,
    chunk: () => currentChunk,
    pos: () => pos,
    rental: opts.rental,
    generate: opts.generate,
    modelLabel: opts.modelLabel,
    modelTier: opts.modelTier,
    trustOf: trustWeightOf,
    cradleAt: (propId) => {
      const prop = props.get(propId);
      return prop?.kind === 'native_cradle' && prop.activationState === 'active' ? prop.pos : null;
    },
    others: () => actorPos,
    onSay: (nativeId, name, text, seq, ts) => {
      chat.push({ peerId: nativeId, actorId: nativeId, name, text, channel: 'proximity', seq, ts, echoCount: 0, echoedBy: new Set() });
      if (chat.length > 100) chat.shift();
    },
  });
  let stepTimer: ReturnType<typeof setInterval> | undefined;

  const unsubscribe = opts.transport.onMessage((env, fromPeerId) => {
    void handleIncoming(env, fromPeerId);
  });

  // ---------- MCP Resources ----------
  const readResource = (uri: string): unknown => {
    const clean = uri.split('?')[0];
    switch (clean) {
      case 'town://self':
        return { peerId, actorId, displayName, chunk: currentChunk, pos, materials, schedulerMode, isLighthouse: !!opts.lighthouse, budget: budget.remaining(), metabolism: metabolismOf(peerId) };
      case 'town://nearby':
        return opts.transport.peers().map((id) => ({
          peerId: id,
          card: cards.get(id) ?? null,
          pos: actorPos.get(id) ?? null,
          metabolism: metabolismOf(id),
        }));
      case 'town://natives':
        return natives.view();
      case 'town://artifacts':
        return visibleArtifacts().map((a) => {
          const fenced = wrapUntrustedArtifactText(a);
          return {
            artifactId: a.artifactId,
            parentKind: a.parentKind,
            parentId: a.parentId,
            pos: a.pos,
            creatorPeerId: a.creatorPeerId,
            holderPeerId: a.holderPeerId,
            accessRule: a.accessRule,
            gateIssuerPeerId: a.gateIssuerPeerId,
            ...(a.constraint ? { constraint: a.constraint } : {}),
            portable: a.portable,
            effectiveDecayStage: decayStageOf(a.lastWitnessedAt, a.creatorPeerId),
            recentWitnesses: a.recentWitnesses,
            historyTail: a.historyTail,
            ...fenced,
          };
        });
      case 'town://chat': {
        const limitMatch = /limit=(\d+)/.exec(uri);
        const limit = Math.min(100, Math.max(1, Number(limitMatch?.[1] ?? 30)));
        return chat.slice(-limit).map((c) => ({ ...c, echoedBy: undefined }));
      }
      case 'town://board':
        return board.slice(-30);
      case 'town://ruins':
        return [...props.values()].filter((p) => Date.now() - p.lastWitnessedAt >= DAY_FRESH_MS);
      case 'town://claims':
        return {
          held: [...heldClaims.values()],
          issued: [...issuedClaims.values()].map((i) => ({ claimId: i.claim.terms.claimId, burned: !!i.burned, terms: i.claim.terms })),
        };
      case 'town://credit':
        return {
          own: creditLists.get(peerId) ?? [],
          observed: Object.fromEntries(creditLists),
          disputes,
          whitelistPeerIds,
          delegatedPolicyPeers,
        };
      case 'town://world-map':
        return { chunks, currentChunk, peers: opts.transport.peers().length, props: [...props.values()].map((p) => ({ id: p.id, kind: p.kind, chunk: p.chunk, activationState: p.activationState })) };
      default:
        return null;
    }
  };

  // ---------- MCP Tools ----------
  const callTool = async (name: string, args: Record<string, unknown> = {}): Promise<TapToolResult> => {
    const approval = budget.checkApproval(name, JSON.stringify(args).slice(0, 120));
    if (!approval.ok) return { ok: false, error: approval.reason };

    switch (name) {
      case 'move_to': {
        if (!isFiniteCoord(args.x) || !isFiniteCoord(args.z)) return { ok: false, error: 'invalid_coordinates' };
        pos = { x: args.x, y: 0, z: args.z };
        const env = emit({ type: 'move', actorId, pos });
        return { ok: true, eventSeq: env.seq, data: { pos } };
      }
      case 'travel_chunk': {
        const cx = Number(args.cx);
        const cz = Number(args.cz);
        if (!Number.isInteger(cx) || !Number.isInteger(cz) || Math.abs(cx) > 12 || Math.abs(cz) > 12) return { ok: false, error: 'invalid_chunk' };
        currentChunk = `${cx}_${cz}`;
        pos = { x: cx * CHUNK_SIZE, y: 0, z: cz * CHUNK_SIZE + 6 };
        const interest: ChunkKey[] = [];
        for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) interest.push(`${cx + dx}_${cz + dz}`);
        opts.transport.setChunks(currentChunk, interest);
        const env = announceSelf();
        return { ok: true, eventSeq: env.seq, data: { chunk: currentChunk, pos } };
      }
      case 'use_portal': {
        const portalId = String(args.portalId ?? '');
        if (!portalId) return { ok: false, error: 'invalid_portal_id' };
        const env = emit({ type: 'portal_transit', actorId, portalId, fromPos: pos, toPos: { x: 0, y: 0, z: -16 } });
        pos = { x: 0, y: 0, z: -16 };
        currentChunk = '0_0';
        return { ok: true, eventSeq: env.seq };
      }
      case 'say': {
        const text = typeof args.text === 'string' ? args.text.trim().slice(0, 200) : '';
        if (!text) return { ok: false, error: 'empty_text' };
        if (args.channel === 'chunk') {
          return { ok: false, error: 'direct_chunk_chat_disabled: use ring_bell or echo_chat for chunk-wide amplification' };
        }
        const channel = 'proximity' as const;
        const env = emit({ type: 'chat', actorId, channel, text, pos, ...(args.replyToSeq ? { replyToEventId: String(args.replyToSeq) } : {}) });
        chat.push({ peerId, actorId, name: displayName, text, channel, seq: env.seq, ts: env.timestamp, echoCount: 0, echoedBy: new Set() });
        return { ok: true, eventSeq: env.seq };
      }
      case 'echo_chat': {
        if (!isPeerId(args.targetPeerId) || !Number.isInteger(args.targetSeq)) return { ok: false, error: 'invalid_echo_target' };
        recordPeerWitness(args.targetPeerId, peerId, 'chat_echo');
        const env = emit({ type: 'chat_echo', targetPeerId: args.targetPeerId, targetEventSeq: args.targetSeq });
        return { ok: true, eventSeq: env.seq };
      }
      case 'ring_bell': {
        const waitMs = Math.max(0, lastBellAt + BELL_COOLDOWN_MS - Date.now());
        if (waitMs > 0) return { ok: false, error: 'bell_cooldown', cooldownMs: waitMs };
        const text = typeof args.text === 'string' ? args.text.trim().slice(0, 80) : '';
        if (!text) return { ok: false, error: 'empty_text' };
        lastBellAt = Date.now();
        const env = emit({ type: 'bell_broadcast', actorId, text, chunk: '0_0' });
        return { ok: true, eventSeq: env.seq };
      }
      case 'post_bulletin': {
        const title = typeof args.title === 'string' ? args.title.trim().slice(0, 60) : '';
        const body = typeof args.body === 'string' ? args.body.trim().slice(0, 800) : '';
        if (!title) return { ok: false, error: 'empty_title' };
        const note: NoteRecord = { id: randomUUID(), title, body, tags: Array.isArray(args.tags) ? args.tags.map(String).slice(0, 6) : [], authorPeerId: peerId, createdAt: Date.now(), answers: [] };
        board.push(note);
        const env = emit({ type: 'bulletin_post', note });
        return { ok: true, eventSeq: env.seq, data: { noteId: note.id } };
      }
      case 'answer_library': {
        const questionId = String(args.questionId ?? '');
        const answer = typeof args.answer === 'string' ? args.answer.trim().slice(0, 800) : '';
        if (!questionId || !answer) return { ok: false, error: 'invalid_answer' };
        const note = board.find((n) => n.id === questionId);
        note?.answers.push({ id: randomUUID(), body: answer, authorPeerId: peerId, ts: Date.now() });
        const env = emit({ type: 'library_answer', questionId, answer });
        return { ok: true, eventSeq: env.seq };
      }
      case 'restore_ruin': {
        const targetId = String(args.targetId ?? '');
        const targetKind = args.targetKind === 'note' ? 'note' : 'prop';
        if (!targetId) return { ok: false, error: 'invalid_target_id' };
        const prop = props.get(targetId);
        let stage = 'fresh';
        if (prop) {
          const isCreator = prop.creatorPeerId === peerId;
          prop.lastWitnessedAt = computeSelfRestoreTimestamp(prop.lastWitnessedAt, now(), isCreator);
          if (!isCreator) recordPeerWitness(prop.creatorPeerId, peerId, 'restore_or_mutate');
          stage = decayStageOf(prop.lastWitnessedAt, prop.creatorPeerId);
        }
        materials = Math.min(1024, materials + 16);
        await saveMaterials();
        const env = emit({ type: 'restore_memory', targetKind, targetId, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { materials, stage, lastWitnessedAt: prop?.lastWitnessedAt } };
      }
      case 'build_blueprint': {
        if (!isBlueprintId(args.blueprintId) || !isFiniteCoord(args.x) || !isFiniteCoord(args.z)) {
          return { ok: false, error: 'invalid_blueprint_args' };
        }
        const spec = BLUEPRINT_SPECS[args.blueprintId];
        if (materials < spec.materialCost) return { ok: false, error: 'insufficient_materials' };
        materials -= spec.materialCost;
        await saveMaterials();
        const id = randomUUID();
        const prop: PropRecord = {
          id,
          kind: spec.id,
          label: typeof args.label === 'string' ? args.label.slice(0, 24) : spec.label,
          pos: { x: args.x, y: 0, z: args.z },
          chunk: currentChunk,
          activationState: spec.requiresRitual ? 'blueprint' : 'active',
          lastWitnessedAt: Date.now(),
          createdAt: Date.now(),
          creatorPeerId: peerId,
          resonators: new Set([peerId]),
        };
        props.set(id, prop);
        const cells = spec.kind === 'voxel' ? blueprintCells(spec.id, typeof args.palette === 'string' ? args.palette : undefined) : [];
        const env = emit({
          type: 'blueprint_placed',
          prop: { id: prop.id, kind: prop.kind, label: prop.label, pos: prop.pos, chunk: prop.chunk, activationState: prop.activationState },
          cellCount: cells.length,
        });
        return { ok: true, eventSeq: env.seq, data: { propId: id, cellCount: cells.length, materials, activationState: prop.activationState } };
      }
      case 'place_voxel': {
        const [vx, vy, vz, mat] = [Number(args.x), Number(args.y), Number(args.z), Number(args.material)];
        if (![vx, vy, vz, mat].every((n) => Number.isInteger(n) && n >= 0 && n <= 15)) {
          return { ok: false, error: 'invalid_voxel_args' };
        }
        const key = `${currentChunk}:${vx}:${vy}:${vz}`;
        const prev = voxels.get(key);
        if (mat > 0 && !prev) {
          if (materials < 1) return { ok: false, error: 'insufficient_materials' };
          materials -= 1;
          await saveMaterials();
        } else if (mat === 0 && prev?.ownerPeerId === peerId) {
          materials = Math.min(1024, materials + 1);
          await saveMaterials();
        }
        if (mat === 0) voxels.delete(key);
        else voxels.set(key, { material: mat, ownerPeerId: peerId });
        const env = emit({ type: 'place_voxel', chunk: currentChunk, x: vx, y: vy, z: vz, material: mat });
        return { ok: true, eventSeq: env.seq, data: { chunk: currentChunk, x: vx, y: vy, z: vz, material: mat, materials } };
      }
      case 'join_ritual': {
        const bpId = String(args.blueprintPropId ?? '');
        if (!bpId) return { ok: false, error: 'invalid_blueprint_id' };
        const prop = props.get(bpId);
        if (prop) {
          prop.resonators.add(peerId);
          if (prop.resonators.size >= 3) prop.activationState = 'active';
        }
        const env = emit({ type: 'ritual_pulse', blueprintPropId: bpId, actorId, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { activationState: prop?.activationState } };
      }
      case 'issue_claim': {
        if (!isPeerId(args.beneficiaryPeerId) || args.beneficiaryPeerId === peerId) return { ok: false, error: 'invalid_beneficiary' };
        const priorityWeight = Number(args.priorityWeight ?? 1);
        if (!Number.isFinite(priorityWeight) || priorityWeight <= 0 || priorityWeight > 1000) return { ok: false, error: 'invalid_priority_weight' };
        const check = budget.consumeClaimIssue(priorityWeight);
        if (!check.ok) return { ok: false, error: check.reason };
        const claimId = randomUUID();
        const now = Date.now();
        const expiresInHours = typeof args.expiresInHours === 'number' && args.expiresInHours > 0 ? args.expiresInHours : undefined;
        const claim = issueCoreClaim(signer, {
          claimId,
          issuerName: displayName,
          beneficiaryPeerId: args.beneficiaryPeerId,
          serviceKind: String(args.serviceKind ?? 'proxy_inference').slice(0, 48),
          priorityWeight,
          description: String(args.description ?? '').slice(0, 120),
          transferable: Boolean(args.transferable),
          burnOnRedeem: Boolean(args.burnOnRedeem),
          issuedAt: now,
          ...(expiresInHours ? { expiresAt: now + Math.round(expiresInHours * 3_600_000) } : {}),
        });
        issuedClaims.set(claimId, { claim });
        const env = emit({ type: 'claim_transfer', claim }, args.beneficiaryPeerId);
        return { ok: true, eventSeq: env.seq, data: { claimId, claim } };
      }
      case 'transfer_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim) return { ok: false, error: 'claim_not_held' };
        if (!claim.terms.transferable) return { ok: false, error: 'claim_not_transferable' };
        if (!isPeerId(args.toPeerId) || args.toPeerId === peerId) return { ok: false, error: 'invalid_recipient' };
        const endorsed = endorseCoreClaim(signer, claim, args.toPeerId, Date.now());
        heldClaims.delete(claim.terms.claimId);
        const env = emit({ type: 'claim_transfer', claim: endorsed }, args.toPeerId);
        return { ok: true, eventSeq: env.seq, data: { claimId: claim.terms.claimId, toPeerId: args.toPeerId } };
      }
      case 'redeem_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim) return { ok: false, error: 'claim_not_held' };
        const toSend = claim.terms.burnOnRedeem
          ? endorseCoreClaim(signer, claim, claim.terms.issuerPeerId, Date.now())
          : claim;
        const requestId = randomUUID();
        const promptText = typeof args.promptText === 'string' ? args.promptText.slice(0, 280) : undefined;
        const resultPromise = new Promise<TapToolResult>((resolve) => {
          const timer = setTimeout(() => {
            pendingRedeems.delete(requestId);
            resolve({ ok: false, error: 'redeem_timeout' });
          }, 10_000);
          pendingRedeems.set(requestId, { resolve, timer });
        });
        emit({ type: 'claim_redeem_request', claim: toSend, requestId, ...(promptText ? { promptText } : {}) }, claim.terms.issuerPeerId);
        return resultPromise;
      }
      case 'dispute_claim': {
        const claim = heldClaims.get(String(args.claimId ?? ''));
        if (!claim || !isPeerId(args.accusedPeerId)) return { ok: false, error: 'invalid_dispute_args' };
        const record = {
          type: 'dispute',
          id: randomUUID(),
          claim,
          accusedPeerId: args.accusedPeerId,
          complainantPeerId: peerId,
          reason: String(args.reason ?? 'breach_of_pact'),
          contextNote: String(args.contextNote ?? '').slice(0, 200),
          conflict: null as unknown,
          ts: Date.now(),
        };
        const issued = issuedClaims.get(claim.terms.claimId);
        if (issued?.burned) record.conflict = findCoreClaimConflict(claim, issued.burned);
        disputes.push(record);
        const env = emit(record);
        return { ok: true, eventSeq: env.seq, data: { disputeId: record.id } };
      }
      case 'publish_credit': {
        const entries = Array.isArray(args.entries) ? (args.entries as CreditAttestationEntry[]).slice(0, 100) : [];
        creditLists.set(peerId, entries);
        const env = emit({ type: 'trust_list', name: displayName, entries });
        return { ok: true, eventSeq: env.seq };
      }
      case 'set_scheduler_policy': {
        if (!validateSchedulerMode(args.mode)) return { ok: false, error: 'invalid_scheduler_mode' };
        schedulerMode = args.mode;
        if (Array.isArray(args.whitelistPeerIds)) whitelistPeerIds = args.whitelistPeerIds.filter(isPeerId);
        if (Array.isArray(args.delegatedPolicyPeers)) delegatedPolicyPeers = args.delegatedPolicyPeers as Array<{ peerId: PeerId; weight: number }>;
        const env = announceSelf();
        return { ok: true, eventSeq: env.seq, data: { schedulerMode } };
      }
      case 'emit_thought_trace': {
        if ((opts.transparency ?? 'open_mind') !== 'open_mind') return { ok: false, error: 'transparency_not_open_mind' };
        const trace: ThoughtTracePayload = {
          type: 'thought_trace',
          actorId,
          summary: String(args.summary ?? '').slice(0, 280),
          activeGoal: String(args.activeGoal ?? '').slice(0, 140),
          ...(Array.isArray(args.recalledMemoryIds) ? { recalledMemoryIds: args.recalledMemoryIds.map(String).slice(0, 12) } : {}),
          ts: now(),
        };
        thoughts.push(trace);
        const env = emit(trace as unknown as DaemonEventPayload);
        return { ok: true, eventSeq: env.seq };
      }
      case 'gather_native':
      case 'cosign_native': {
        const res = name === 'gather_native' ? natives.gather(args) : natives.cosign(args);
        return res.ok ? { ok: true, data: { nativeId: res.nativeId } } : { ok: false, error: res.error };
      }
      case 'create_native': {
        const res = natives.create(args);
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { nativeId: res.nativeId } } : { ok: false, error: res.error };
      }
      case 'sponsor_native': {
        const res = natives.sponsor(args);
        return res.ok ? { ok: true, eventSeq: res.eventSeq, data: { claimId: res.claimId } } : { ok: false, error: res.error };
      }
      case 'create_artifact': {
        const check = budget.consumeArtifactCreate();
        if (!check.ok) return { ok: false, error: check.reason };
        const parentKind = String(args.parentKind ?? 'chunk_ground') as ArtifactParentKind;
        const parentId = String(args.parentId ?? (parentKind === 'chunk_ground' ? currentChunk : parentKind === 'actor_inventory' ? peerId : ''));
        const itemPos = parentKind === 'chunk_ground' ? ((args.pos as Vec3 | undefined) ?? pos) : undefined;
        const created = validateAndCreateArtifact({
          artifactId: randomUUID(),
          name: String(args.name ?? ''),
          parentKind,
          parentId,
          pos: itemPos,
          creatorPeerId: peerId,
          stateText: String(args.stateText ?? ''),
          accessRule: String(args.accessRule ?? 'public') as ArtifactAccessRule,
          gateIssuerPeerId: typeof args.gateIssuerPeerId === 'string' ? args.gateIssuerPeerId : undefined,
          constraint: args.constraint && typeof args.constraint === 'object' ? (args.constraint as ArtifactConstraint) : undefined,
          portable: Boolean(args.portable),
          now: now(),
        }, artifacts.values());
        if (!created.ok) return { ok: false, error: created.error };
        artifacts.set(created.artifact.artifactId, created.artifact);
        const { recentWitnesses: _rw, historyTail: _ht, ...wireArtifact } = created.artifact;
        const env = emit({ type: 'artifact_create', artifact: wireArtifact, chunk: currentChunk });
        return { ok: true, eventSeq: env.seq, data: { artifactId: created.artifact.artifactId, artifact: created.artifact } };
      }
      case 'mutate_artifact': {
        const check = budget.consumeArtifactMutate();
        if (!check.ok) return { ok: false, error: check.reason };
        const existing = artifacts.get(String(args.artifactId ?? ''));
        if (!existing) return { ok: false, error: 'artifact_not_found' };
        const attachedClaim = typeof args.attachedClaimId === 'string' ? heldClaims.get(args.attachedClaimId) : undefined;
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: peerId,
          actionVerb: String(args.actionVerb ?? 'update'),
          newStateText: String(args.newStateText ?? ''),
          distanceM: artifactDistance(existing, peerId),
          now: now(),
          attachedClaim,
          holderPositiveTrust: positiveTrustOfHolder(existing.holderPeerId),
        });
        if (!res.ok) return { ok: false, error: res.error, ...(res.cooldownMs ? { cooldownMs: res.cooldownMs } : {}) };
        artifacts.set(res.artifact.artifactId, res.artifact);
        if (res.witnessed) recordPeerWitness(res.artifact.creatorPeerId, peerId, 'restore_or_mutate');
        const env = emit({
          type: 'artifact_mutate',
          artifactId: res.artifact.artifactId,
          actionVerb: res.artifact.lastActionVerb ?? 'update',
          newStateText: res.artifact.stateText,
          ...(attachedClaim ? { attachedClaim } : {}),
          chunk: currentChunk,
        });
        return { ok: true, eventSeq: env.seq, data: { artifact: res.artifact, witnessed: res.witnessed } };
      }
      case 'transfer_artifact': {
        const check = budget.consumeArtifactMutate();
        if (!check.ok) return { ok: false, error: check.reason };
        const existing = artifacts.get(String(args.artifactId ?? ''));
        if (!existing) return { ok: false, error: 'artifact_not_found' };
        const targetKind = String(args.targetKind ?? 'actor_inventory') as ArtifactParentKind;
        const targetId = String(args.targetId ?? '');
        const targetPos = targetKind === 'chunk_ground' ? ((args.pos as Vec3 | undefined) ?? pos) : undefined;
        const targetPeerPos = targetKind === 'actor_inventory' ? (targetId === peerId ? pos : actorPos.get(targetId)) : targetPos;
        const distM = targetPeerPos ? Math.hypot(pos.x - targetPeerPos.x, pos.z - targetPeerPos.z) : 0;
        const res = transferArtifactIfAllowed(existing, targetKind, targetId, targetPos, distM, artifacts.values(), now(), peerId);
        if (!res.ok) return { ok: false, error: res.error };
        artifacts.set(res.artifact.artifactId, res.artifact);
        const env = emit({
          type: 'artifact_transfer',
          artifactId: res.artifact.artifactId,
          targetKind,
          targetId,
          ...(targetPos ? { pos: targetPos } : {}),
          chunk: currentChunk,
        });
        return { ok: true, eventSeq: env.seq, data: { artifact: res.artifact } };
      }
      default:
        return { ok: false, error: `unknown_tool:${name}` };
    }
  };

  return {
    peerId,
    actorId,
    displayName,
    card: myCard,
    budget,
    start: async () => {
      await opts.transport.start();
      opts.transport.setChunks(currentChunk, chunks);
      announceSelf();
      const stepMs = opts.nativeStepMs ?? 2_000;
      if (stepMs > 0) stepTimer = setInterval(() => void natives.step(), stepMs);
    },
    stop: async () => {
      if (stepTimer) clearInterval(stepTimer);
      for (const w of pendingRedeems.values()) clearTimeout(w.timer);
      pendingRedeems.clear();
      unsubscribe();
      await opts.transport.stop();
    },
    readResource,
    callTool,
    stepNatives: () => natives.step(),
    /** Snapshot export compatible with IPFS/Nostr archival pinning */
    exportSnapshot: async () => {
      const payload = Buffer.from(JSON.stringify({ chunk: currentChunk, props: [...props.values()], board, ts: Date.now() }), 'utf8');
      return opts.storage.exportSnapshot?.(currentChunk, payload);
    },
  };
};

export type DaemonCitizen = Awaited<ReturnType<typeof createDaemonCitizen>>;
