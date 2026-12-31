import type { ChunkKey, PeerId, SignedEnvelope } from '../adapters/index.js';
import { verifyEnvelope, type EnvelopeSigner } from '../crypto/signing.js';
import type { CoreSignedClaim } from '../protocol/claims.js';
import {
  BID_REFRESH_MS, BID_SETTLE_MS, CONSOLIDATE_AT, MIN_TICK_GAP_MS, TICK_INTERVAL_MS,
  type ComputeRentalConfig, type NativeClaimRedeemPayload, type NativeId, type NativeLeaseBidPayload, type NativeSwarmHarness,
  type NativeTickCommitPayload, type NativeTickReceipt,
} from '../protocol/v2_2.js';
import { buildTickCommit } from './commit.js';
import { isCrowdedOut, roomyChunk } from './crowding.js';
import { electLeaseHost, leaseBucketOf, redemptionKey, verifyRedemption, type SeenBid } from './market.js';
import { buildActPrompt, buildConsolidatePrompt, planTick, type NativeSensoryContext, type NativeStimulus, type PromptMessage, type TickPlan } from './prompt.js';
import type { NativeRecord, NativeRegistry } from './registry.js';

/** The same rental engine runs in the browser (WebGPU / bridge) and in the Node daemon. */
const HOUR_MS = 3_600_000;
const MAX_STIMULI = 6;
const RETRY_AFTER_FAILURE_MS = 30_000;
const TICK_TOKENS = 320;

export interface RentalEngineDeps {
  signer: EnvelopeSigner;
  registry: NativeRegistry;
  config: () => ComputeRentalConfig;
  /** null while no real model is loaded: the host then takes no work */
  model: () => { label: string; tier: number } | null;
  generate: (messages: PromptMessage[], maxTokens: number) => Promise<string>;
  /** chunk this host stands in, for local_chunk scope */
  chunk: () => ChunkKey;
  broadcast: (env: SignedEnvelope<NativeLeaseBidPayload | NativeTickCommitPayload>) => void;
  persist: (record: NativeRecord) => void;
  sendRedeem?: (issuer: PeerId, payload: NativeClaimRedeemPayload) => void;
  trustOf?: (peer: PeerId) => number;
  /** Resident-centered sensory snapshot strictly derived from `native.pos`. */
  sense?: (native: NativeSwarmHarness) => NativeSensoryContext;
  /** faded things of this host that a bartering native may tend in return */
  hostRuins?: () => { kind: 'prop' | 'note'; id: string }[];
  isLowQuality?: (peer: PeerId) => boolean;
  now?: () => number;
  onTick?: (record: NativeRecord, env: SignedEnvelope<NativeTickCommitPayload>) => void;
}

export interface RentalStats {
  hosted: NativeId[];
  ticks: number;
  ticksThisHour: number;
  redeemed: number;
  lastError?: string;
}

export const createRentalEngine = (deps: RentalEngineDeps) => {
  const now = deps.now ?? Date.now;
  const { signer, registry } = deps;
  const bids: SeenBid[] = [];
  const myBids = new Map<NativeId, { sentAt: number; since: number }>();
  const stimuli = new Map<NativeId, NativeStimulus[]>();
  const retryAt = new Map<NativeId, number>();
  const hosted = new Set<NativeId>();
  let tickTimes: number[] = [];
  let ticks = 0;
  let redeemedCount = 0;
  let isBusy = false;
  let lastError: string | undefined;

  const ticksThisHour = () => {
    tickTimes = tickTimes.filter((t) => now() - t < HOUR_MS);
    return tickTimes.length;
  };

  const trustedSponsor = (s: NativeSwarmHarness): boolean =>
    registry.sponsorsOf(s.nativeId).some((c) => (deps.trustOf?.(c.terms.issuerPeerId) ?? 0) >= deps.config().minSponsorTrust);

  /** Which natives this host is willing to serve, best first. */
  const candidates = (): NativeSwarmHarness[] => {
    const config = deps.config();
    const model = deps.model();
    if (!config.enabled || !model || model.tier < (config.minModelTier ?? 1)) return [];
    const eligible = registry.list(config.scope === 'local_chunk' ? deps.chunk() : undefined).filter((s) => {
      // A fourth active native is only worth a tick if it can move out; otherwise it waits and goes dormant.
      if (isCrowdedOut(registry, s) && !roomyChunk(registry, s.chunk)) return false;
      return config.pricingMode !== 'claim_backed' || trustedSponsor(s);
    });
    const preference = (s: NativeSwarmHarness): number => {
      if (config.pricingMode === 'witness_barter') return Number(s.workingWorkspace.openObligations.some((o) => !o.fulfilled && o.counterpartyPeerId === signer.peerId));
      if (config.pricingMode === 'claim_backed') return Math.max(0, ...registry.sponsorsOf(s.nativeId).map((c) => c.terms.priorityWeight ?? 0));
      return Number(config.preferredNativeIds?.includes(s.nativeId) ?? false);
    };
    return eligible.sort((a, b) => preference(b) - preference(a) || a.lastTickAt - b.lastTickAt);
  };

  const bid = (s: NativeSwarmHarness) => {
    const mine = myBids.get(s.nativeId);
    const t = now();
    if (mine && t - mine.sentAt < BID_REFRESH_MS) return;
    const model = deps.model()!;
    const config = deps.config();
    const env = signer.sign<NativeLeaseBidPayload>({
      type: 'native_lease_bid', nativeId: s.nativeId, leaseBucket: leaseBucketOf(t), hostPeerId: signer.peerId,
      modelLabel: model.label.slice(0, 64), modelTier: model.tier, pricingMode: config.pricingMode,
      sponsorMatch: config.pricingMode === 'claim_backed' && trustedSponsor(s),
    });
    myBids.set(s.nativeId, { sentAt: t, since: mine?.since ?? t });
    noteBid(env.payload);
    deps.broadcast(env);
  };

  const noteBid = (payload: NativeLeaseBidPayload) => {
    const i = bids.findIndex((b) => b.bid.nativeId === payload.nativeId && b.bid.hostPeerId === payload.hostPeerId);
    if (i >= 0) bids.splice(i, 1);
    bids.push({ bid: payload, seenAt: now() });
    if (bids.length > 256) bids.shift();
  };

  const redeem = (receipt: NativeTickReceipt) => {
    // One receipt pays out against one sponsor: the largest.
    const [claim] = registry.sponsorsOf(receipt.nativeId).filter((c) => c.terms.issuerPeerId !== signer.peerId);
    if (claim) deps.sendRedeem?.(claim.terms.issuerPeerId, { type: 'native_claim_redeem', claimId: claim.terms.claimId, receipt });
  };

  const tick = async (s: NativeSwarmHarness): Promise<boolean> => {
    const kind = s.episodicBuffer.length >= CONSOLIDATE_AT ? 'consolidate' : 'act';
    const heard = stimuli.get(s.nativeId) ?? [];
    const senses = kind === 'act' ? deps.sense?.(s) : undefined;
    tickTimes.push(now());
    const raw = await deps.generate(kind === 'act' ? buildActPrompt(s, heard, senses) : buildConsolidatePrompt(s), TICK_TOKENS);
    const current = registry.get(s.nativeId);
    if (!current || current.stateHash !== s.stateHash) return false; // someone else moved it while we were thinking
    const planned = planTick(current, raw, kind, heard, now(), senses);
    const repaid = planned && kind === 'act' && deps.config().pricingMode === 'witness_barter'
      ? repayHost(current, planned, signer.peerId, deps.hostRuins?.()[0], now())
      : planned;
    const plan = repaid && kind === 'act' ? moveIfCrowded(registry, current, repaid) : repaid;
    if (!plan) {
      lastError = 'unparseable_output';
      return false;
    }
    const built = buildTickCommit(current, { ...plan, modelLabel: deps.model()?.label ?? 'unknown' }, signer, now());
    if (!built.ok) {
      lastError = built.error;
      return false;
    }
    const committed = registry.commit(built.env);
    if (!committed.ok) {
      lastError = committed.error;
      return false;
    }
    ticks += 1;
    lastError = undefined;
    stimuli.set(s.nativeId, (stimuli.get(s.nativeId) ?? []).filter((x) => !heard.includes(x)));
    deps.persist(committed.record);
    deps.broadcast(built.env);
    deps.onTick?.(committed.record, built.env);
    redeem(built.env.payload.receipt);
    return true;
  };

  return {
    onBid: (env: SignedEnvelope<NativeLeaseBidPayload>) => {
      if (env.payload.hostPeerId === env.senderPeerId && verifyEnvelope(env)) noteBid(env.payload);
    },
    /** Someone spoke to a native: it gets to answer ahead of its usual rhythm. */
    address: (nativeId: NativeId, stimulus: NativeStimulus) => {
      stimuli.set(nativeId, [...(stimuli.get(nativeId) ?? []), stimulus].slice(-MAX_STIMULI));
    },
    /** Call every second or two. Runs at most one inference at a time. */
    step: async (): Promise<NativeId | null> => {
      if (isBusy) return null;
      const list = candidates();
      const wanted = new Set(list.map((s) => s.nativeId));
      for (const id of myBids.keys()) if (!wanted.has(id)) myBids.delete(id);
      for (const id of hosted) if (!wanted.has(id)) hosted.delete(id);
      list.forEach(bid);
      for (const s of list) {
        const t = now();
        const isMine = electLeaseHost(s.nativeId, bids, t, deps.isLowQuality) === signer.peerId;
        if (!isMine) {
          hosted.delete(s.nativeId);
          continue;
        }
        if (t - myBids.get(s.nativeId)!.since < BID_SETTLE_MS) continue;
        hosted.add(s.nativeId);
        const gap = stimuli.get(s.nativeId)?.length || s.stateVersion === 0 ? MIN_TICK_GAP_MS : TICK_INTERVAL_MS;
        if (t - s.lastTickAt < gap || t < (retryAt.get(s.nativeId) ?? 0) || ticksThisHour() >= deps.config().maxTicksPerHour) continue;
        isBusy = true;
        try {
          if (await tick(s)) return s.nativeId;
          retryAt.set(s.nativeId, now() + RETRY_AFTER_FAILURE_MS);
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          retryAt.set(s.nativeId, now() + RETRY_AFTER_FAILURE_MS);
        } finally {
          isBusy = false;
        }
      }
      return null;
    },
    /** Called by the sponsor side once it has honoured a receipt. */
    noteRedeemed: () => void (redeemedCount += 1),
    stats: (): RentalStats => ({ hosted: [...hosted], ticks, ticksThisHour: ticksThisHour(), redeemed: redeemedCount, ...(lastError && { lastError }) }),
  };
};

export type RentalEngine = ReturnType<typeof createRentalEngine>;

/** Over the block's cap: the tick also carries the native next door. */
const moveIfCrowded = (registry: NativeRegistry, s: NativeSwarmHarness, plan: TickPlan): TickPlan => {
  const to = isCrowdedOut(registry, s) ? roomyChunk(registry, s.chunk) : null;
  return to && to !== s.chunk ? { ...plan, diff: { ...plan.diff, migrateTo: to } } : plan;
};

/** Barter: the native tends one faded thing of its host and records the promise as kept. */
const repayHost = (s: NativeSwarmHarness, plan: TickPlan, host: PeerId, ruin: { kind: 'prop' | 'note'; id: string } | undefined, now: number): TickPlan => {
  if (!ruin) return plan;
  const prev = s.workingWorkspace.openObligations;
  const owed = prev.find((o) => !o.fulfilled && o.counterpartyPeerId === host);
  const kept = owed
    ? prev.map((o) => (o.id === owed.id ? { ...o, fulfilled: true } : o))
    : [...prev, { id: `barter:${s.stateVersion}`, counterpartyPeerId: host, promiseText: '照看过房东的旧物', createdAt: now, fulfilled: true }];
  const overflow = kept.length > 4 ? kept.find((o) => o.fulfilled) : undefined;
  if (kept.length > 4 && !overflow) return plan;
  return {
    ...plan,
    diff: { ...plan.diff, patchWorkingWorkspace: { ...plan.diff.patchWorkingWorkspace, openObligations: kept.filter((o) => o !== overflow) } },
    worldActions: [...plan.worldActions, { type: 'restore_memory' as const, targetKind: ruin.kind, targetId: ruin.id }].slice(0, 2),
  };
};

/** Sponsor side: check the proof, remember it, hand back the claim to reward. */
export const createSponsorDesk = (deps: {
  issuer: PeerId;
  registry: NativeRegistry;
  redeemed?: readonly string[];
  onRedeemed: (executor: PeerId, claim: CoreSignedClaim, ledger: string[]) => void;
  now?: () => number;
}) => {
  const ledger = new Set(deps.redeemed ?? []);
  return {
    handle: (presenter: PeerId, payload: NativeClaimRedeemPayload): { ok: true } | { ok: false; error: string } => {
      const claim = deps.registry.sponsorsOf(payload.receipt?.nativeId).find((c) => c.terms.claimId === payload.claimId && c.terms.issuerPeerId === deps.issuer);
      if (!claim) return { ok: false, error: 'unknown_claim' };
      const verdict = verifyRedemption({
        claim, receipt: payload.receipt, presenter, issuer: deps.issuer, registry: deps.registry, redeemed: ledger, now: (deps.now ?? Date.now)(),
      });
      if (!verdict.ok) return verdict;
      ledger.add(redemptionKey(claim, payload.receipt));
      deps.onRedeemed(presenter, claim, [...ledger]);
      return { ok: true };
    },
  };
};
