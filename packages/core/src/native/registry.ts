import type * as Y from 'yjs';
import type { ChunkKey, SignedEnvelope } from '../adapters/index.js';
import { verifyEnvelope } from '../crypto/signing.js';
import { isCoreClaimAuthentic, type CoreSignedClaim } from '../protocol/claims.js';
import { isGenesisCore } from '../protocol/genesisCore.js';
import {
  DORMANT_AFTER_MS, MAX_NATIVE_BYTES, MAX_NATIVES_PER_CHUNK, MAX_SPONSOR_CLAIMS, NATIVE_SERVICE_KIND,
  type NativeGenesisPayload, type NativeId, type NativeSwarmHarness, type NativeTickCommitPayload,
} from '../protocol/v2_2.js';
import { applyTickCommit, isReceiptAuthentic } from './commit.js';
import { hasAllCosigns } from './crowding.js';
import { byteSize, createNativeHarness, nativeIdOf, stateHashOf } from './harness.js';

/**
 * The Y.Doc stores, per native, its signed genesis, the latest workspace and the last few signed commits.
 * A node never adopts a workspace it can replay-check and finds wrong. A newcomer that is more than
 * RECENT_COMMITS behind can only check signatures and hashes (trust on first sight).
 */
export const NATIVE_MAP = 'nativeAgents';
export const SPONSOR_MAP = 'nativeSponsors';
export const RECENT_COMMITS = 6;
const HISTORY_LIMIT = 64;
const CLOCK_SKEW_MS = 10 * 60_000;

export interface NativeRecord {
  genesis: SignedEnvelope<NativeGenesisPayload>;
  state: NativeSwarmHarness;
  commits: SignedEnvelope<NativeTickCommitPayload>[];
}

export const isSponsorClaimFor = (claim: CoreSignedClaim, nativeId: NativeId, now: number): boolean => {
  const t = claim?.terms;
  return !!t && t.beneficiaryPeerId === nativeId && t.serviceKind === NATIVE_SERVICE_KIND && claim.endorsements.length === 0 &&
    t.priorityWeight !== undefined && t.priorityWeight > 0 && (t.expiresAt === undefined || now < t.expiresAt) && isCoreClaimAuthentic(claim);
};

/** Spec 5: three resonating founders, or one founder who endows real compute. */
export const verifyGenesis = (env: SignedEnvelope<NativeGenesisPayload>, now: number): NativeSwarmHarness | null => {
  const p = env?.payload;
  if (p?.type !== 'native_genesis' || !verifyEnvelope(env) || !isGenesisCore(p.genesisCore) || !/^-?\d+_-?\d+$/.test(p.chunk)) return null;
  const core = p.genesisCore;
  if (!core.founderPeerIds.includes(env.senderPeerId) || core.createdAt > now + CLOCK_SKEW_MS) return null;
  if (![p.pos?.x, p.pos?.y, p.pos?.z].every(Number.isFinite)) return null;
  const isEndowed = !!p.endowmentClaim && p.endowmentClaim.terms.issuerPeerId === env.senderPeerId &&
    isSponsorClaimFor(p.endowmentClaim, nativeIdOf(core), core.createdAt);
  if (core.founderPeerIds.length < 3 && !isEndowed) return null;
  if (!hasAllCosigns(env.senderPeerId, p)) return null;
  return createNativeHarness(core, p.initialGoal, p.chunk, p.pos);
};

interface Entry {
  record: NativeRecord;
  parent: NativeSwarmHarness | null;
  /** version -> accepted state hash, used to check redemption receipts */
  history: Map<number, string>;
}

export const createNativeRegistry = (now: () => number = Date.now) => {
  const entries = new Map<NativeId, Entry>();
  const claims = new Map<string, CoreSignedClaim>();

  const remember = (entry: Entry, state: NativeSwarmHarness) => {
    entry.history.set(state.stateVersion, state.stateHash);
    for (const v of entry.history.keys()) if (entry.history.size > HISTORY_LIMIT) entry.history.delete(v);
  };

  /** Replays signed commits on top of `from`; null if any link fails or the chain does not reach the claimed hash. */
  const replay = (from: NativeSwarmHarness, record: NativeRecord, entry?: Entry): { state: NativeSwarmHarness; parent: NativeSwarmHarness } | null => {
    let state = from;
    let parent = from;
    for (const env of record.commits) {
      if (env.payload.receipt.prevVersion < state.stateVersion) continue;
      const applied = applyTickCommit(state, env, now());
      if (!applied.ok) return null;
      [parent, state] = [state, applied.next];
      if (entry) remember(entry, state);
    }
    return state.stateHash === record.state.stateHash ? { state, parent } : null;
  };

  const adopt = (nativeId: NativeId, record: NativeRecord, parent: NativeSwarmHarness | null) => {
    const entry = entries.get(nativeId) ?? { record, parent, history: new Map<number, string>() };
    Object.assign(entry, { record, parent });
    remember(entry, record.state);
    entries.set(nativeId, entry);
    return entry;
  };

  /** A record read from the shared document. Returns false when it is rejected or adds nothing. */
  const ingest = (record: NativeRecord): boolean => {
    if (!record?.state || !Array.isArray(record.commits) || record.commits.length > RECENT_COMMITS) return false;
    const born = verifyGenesis(record.genesis, now());
    if (!born || born.nativeId !== record.state.nativeId || byteSize(record.state) > MAX_NATIVE_BYTES) return false;
    const { nativeId } = born;
    const known = entries.get(nativeId);
    const have = known?.record.state;
    if (have?.stateHash === record.state.stateHash) return false;
    if (have) {
      const gap = record.state.stateVersion - have.stateVersion;
      if (gap < 0) return false;
      if (gap === 0) {
        // Two hosts extended the same parent: the smaller hash wins everywhere.
        const forked = known.parent && record.state.stateHash < have.stateHash ? replay(known.parent, record) : null;
        if (forked) adopt(nativeId, { ...record, state: forked.state }, forked.parent);
        return !!forked;
      }
      const oldest = record.commits[0]?.payload.receipt.prevVersion ?? Infinity;
      if (oldest <= have.stateVersion) {
        const next = replay(have, record, known);
        if (next) adopt(nativeId, { ...record, state: next.state }, next.parent);
        return !!next;
      }
    } else if ((record.commits[0]?.payload.receipt.prevVersion ?? 0) === 0) {
      const next = replay(born, record);
      if (!next) return false;
      const entry = adopt(nativeId, { ...record, state: next.state }, next.parent);
      replay(born, record, entry);
      return true;
    }
    // Too far behind to replay: check what can be checked without history.
    const last = record.commits.at(-1);
    const r = last?.payload.receipt;
    const state: NativeSwarmHarness = { ...record.state, genesisCore: born.genesisCore };
    if (!last || !r || !verifyEnvelope(last) || !isReceiptAuthentic(r) || r.nativeId !== nativeId) return false;
    if (r.nextStateHash !== record.state.stateHash || r.nextVersion !== record.state.stateVersion || stateHashOf(state) !== state.stateHash) return false;
    adopt(nativeId, { ...record, state: { ...state, lastTickAt: r.ts, lastExecutorPeerId: r.executorPeerId, lastModelLabel: r.modelLabel, lastWitnessedAt: r.ts } }, null);
    return true;
  };

  const sponsorsOf = (nativeId: NativeId): CoreSignedClaim[] =>
    [...claims.values()].filter((c) => isSponsorClaimFor(c, nativeId, now()))
      .sort((a, b) => (b.terms.priorityWeight ?? 0) - (a.terms.priorityWeight ?? 0) || (a.signature < b.signature ? -1 : 1))
      .slice(0, MAX_SPONSOR_CLAIMS);

  const view = (entry: Entry): NativeSwarmHarness => {
    const s = entry.record.state;
    return {
      ...s,
      sponsorClaimIds: sponsorsOf(s.nativeId).map((c) => c.terms.claimId),
      status: now() - s.lastTickAt >= DORMANT_AFTER_MS ? 'dormant' : 'active',
    };
  };

  return {
    now,
    ingest,
    addSponsor: (claim: CoreSignedClaim): boolean => {
      const id = claim?.terms?.beneficiaryPeerId;
      if (typeof id !== 'string' || !id.startsWith('native:') || claims.has(claim.signature) || !isSponsorClaimFor(claim, id as NativeId, now())) return false;
      claims.set(claim.signature, claim);
      return true;
    },
    sponsorsOf,
    /** Genesis authored or received live. Enforces the per-chunk and per-founder caps. */
    found: (env: SignedEnvelope<NativeGenesisPayload>): { ok: true; record: NativeRecord } | { ok: false; error: string } => {
      const state = verifyGenesis(env, now());
      if (!state) return { ok: false, error: 'invalid_genesis' };
      if (entries.has(state.nativeId)) return { ok: false, error: 'already_born' };
      const here = [...entries.values()].map(view).filter((s) => s.chunk === state.chunk);
      if (here.filter((s) => s.status === 'active').length >= MAX_NATIVES_PER_CHUNK) return { ok: false, error: 'chunk_full' };
      if ([...entries.values()].some((e) => e.record.state.chunk === state.chunk && e.record.genesis.senderPeerId === env.senderPeerId)) {
        return { ok: false, error: 'founder_already_has_native_here' };
      }
      const record: NativeRecord = { genesis: env, state, commits: [] };
      adopt(state.nativeId, record, null);
      if (env.payload.endowmentClaim) claims.set(env.payload.endowmentClaim.signature, env.payload.endowmentClaim);
      return { ok: true, record };
    },
    /** A commit received live or produced locally. */
    commit: (env: SignedEnvelope<NativeTickCommitPayload>): { ok: true; record: NativeRecord } | { ok: false; error: string } => {
      const entry = entries.get(env?.payload?.nativeId);
      if (!entry) return { ok: false, error: 'unknown_native' };
      const applied = applyTickCommit(entry.record.state, env, now());
      if (!applied.ok) return applied;
      const record: NativeRecord = { genesis: entry.record.genesis, state: applied.next, commits: [...entry.record.commits, env].slice(-RECENT_COMMITS) };
      adopt(applied.next.nativeId, record, entry.record.state);
      return { ok: true, record };
    },
    get: (nativeId: NativeId): NativeSwarmHarness | null => {
      const entry = entries.get(nativeId);
      return entry ? view(entry) : null;
    },
    recordOf: (nativeId: NativeId): NativeRecord | null => entries.get(nativeId)?.record ?? null,
    list: (chunk?: ChunkKey): NativeSwarmHarness[] =>
      [...entries.values()].map(view).filter((s) => !chunk || s.chunk === chunk)
        .sort((a, b) => a.genesisCore.createdAt - b.genesisCore.createdAt || (a.nativeId < b.nativeId ? -1 : 1)),
    hasAccepted: (nativeId: NativeId, version: number, hash: string): boolean => entries.get(nativeId)?.history.get(version) === hash,
  };
};

export type NativeRegistry = ReturnType<typeof createNativeRegistry>;

/** Pulls everything in a chunk document into the registry; returns true if anything changed. */
export const readNativeDoc = (doc: Y.Doc, registry: NativeRegistry): boolean => {
  let changed = false;
  for (const record of doc.getMap<NativeRecord>(NATIVE_MAP).values()) changed = registry.ingest(record) || changed;
  for (const claim of doc.getMap<CoreSignedClaim>(SPONSOR_MAP).values()) changed = registry.addSponsor(claim) || changed;
  return changed;
};

/** Pre-write structural/signature validation for local native doc persistence. */
export const isValidNativeRecordForWrite = (
  record: unknown,
  nativeId: NativeId,
  now: number,
): record is NativeRecord => {
  const rec = record as Partial<NativeRecord> | null;
  if (!rec || typeof rec !== 'object' || rec.state?.nativeId !== nativeId) return false;
  if (byteSize(rec.state as NativeSwarmHarness) > MAX_NATIVE_BYTES) return false;
  if (!rec.genesis || !verifyEnvelope(rec.genesis)) return false;
  const born = verifyGenesis(rec.genesis, now);
  if (!born || born.nativeId !== nativeId) return false;
  if (!Array.isArray(rec.commits) || rec.commits.length > RECENT_COMMITS) return false;
  return rec.commits.every((env) =>
    !!env && verifyEnvelope(env) && env.payload.type === 'native_tick_commit' && env.payload.nativeId === nativeId,
  );
};

/** Writes the accepted record, overwriting whatever a dishonest peer may have put there. */
export const writeNativeDoc = (doc: Y.Doc, registry: NativeRegistry, nativeId: NativeId): boolean => {
  const record = registry.recordOf(nativeId);
  const nowMs = registry.now();
  if (!record || !isValidNativeRecordForWrite(record, nativeId, nowMs)) return false;
  const map = doc.getMap<NativeRecord>(NATIVE_MAP);
  let changed = false;
  if (map.get(nativeId)?.state?.stateHash !== record.state.stateHash) {
    map.set(nativeId, record);
    changed = true;
  }
  const sponsors = doc.getMap<CoreSignedClaim>(SPONSOR_MAP);
  for (const claim of registry.sponsorsOf(nativeId)) {
    if (!isSponsorClaimFor(claim, nativeId, nowMs)) continue;
    if (!sponsors.has(claim.signature)) {
      sponsors.set(claim.signature, claim);
      changed = true;
    }
  }
  return changed;
};
