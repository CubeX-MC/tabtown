import { isPeerId } from '../protocol/agentCard.js';
import {
  CONSOLIDATE_AT, CONSOLIDATE_KEEP, CONSOLIDATE_MIN_KEEP, MAX_EPISODES, MAX_KNOWLEDGE, MAX_NATIVE_BYTES, MAX_SOCIAL, PARTITION_BYTES,
  type NativeEpisode, type NativeKnowledgeItem, type NativeObligation, type NativeSocialEntry, type NativeSwarmHarness,
  type NativeWorkingWorkspace, type NativeWorkspaceDiff,
} from '../protocol/v2_2.js';
import { isAdjacentChunk, shiftPos } from './crowding.js';
import { byteSize, cleanText, isNativeId, stateHashOf } from './harness.js';

/**
 * Bounded Diff Validator: a host may only nudge a native, never rewrite it.
 * Pure: every honest node derives the same next state from the same diff.
 */

const DIFF_KEYS = ['tickKind', 'appendEpisodes', 'pruneEpisodeIds', 'upsertKnowledge', 'patchWorkingWorkspace', 'upsertSocial', 'migrateTo'];
const WORKSPACE_KEYS = ['longTermGoal', 'dailyPlan', 'openHypotheses', 'openObligations'];
const CLOCK_SKEW_MS = 10 * 60_000;

export type DiffResult = { ok: true; next: NativeSwarmHarness } | { ok: false; error: string };

class DiffError extends Error {}
const fail = (code: string): never => { throw new DiffError(code); };

const listOf = <T>(v: unknown, max: number, code: string): T[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) return fail(code);
  return v as T[];
};
const isShortId = (v: unknown): v is string => typeof v === 'string' && /^[\w:.-]{1,40}$/.test(v);
const isTime = (v: unknown, now: number): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= now + CLOCK_SKEW_MS;

const cleanEpisode = (e: NativeEpisode, now: number): NativeEpisode => {
  if (!e || !isShortId(e.id) || !isTime(e.ts, now) || !/^-?\d+_-?\d+$/.test(e.chunk) || !Number.isInteger(e.importance) || e.importance < 1 || e.importance > 10) {
    return fail('invalid_episode');
  }
  const summary = cleanText(e.summary, 100);
  if (!summary || !Array.isArray(e.actors)) return fail('invalid_episode');
  return { id: e.id, ts: e.ts, chunk: e.chunk, actors: e.actors.slice(0, 2).map((a) => cleanText(a, 24)), importance: e.importance, summary };
};

const cleanKnowledge = (k: NativeKnowledgeItem, now: number): NativeKnowledgeItem => {
  if (!k || !isShortId(k.id) || !isTime(k.updatedAt, now)) return fail('invalid_knowledge');
  const topic = cleanText(k.topic, 32);
  const belief = cleanText(k.belief, 120);
  return topic && belief ? { id: k.id, topic, belief, updatedAt: k.updatedAt } : fail('invalid_knowledge');
};

const cleanSocial = (s: NativeSocialEntry, now: number): NativeSocialEntry => {
  if (!s || !(isPeerId(s.targetId) || isNativeId(s.targetId)) || !Number.isFinite(s.trustScore) || !isTime(s.lastInteractedAt, now)) return fail('invalid_social');
  return { targetId: s.targetId, impression: cleanText(s.impression, 80), trustScore: Math.max(-100, Math.min(100, Math.round(s.trustScore))), lastInteractedAt: s.lastInteractedAt };
};

const cleanObligation = (o: NativeObligation, now: number): NativeObligation => {
  if (!o || !isShortId(o.id) || !isPeerId(o.counterpartyPeerId) || !isTime(o.createdAt, now)) return fail('invalid_obligation');
  const promiseText = cleanText(o.promiseText, 100);
  return promiseText ? { id: o.id, counterpartyPeerId: o.counterpartyPeerId, promiseText, createdAt: o.createdAt, fulfilled: o.fulfilled === true } : fail('invalid_obligation');
};

/** Steps added or removed, whichever is larger: finishing one step is one change, not five shifts. */
export const planChanges = (prev: readonly string[], next: readonly string[]): number =>
  Math.max(next.filter((s) => !prev.includes(s)).length, prev.filter((s) => !next.includes(s)).length);

const patchObligations = (prev: readonly NativeObligation[], next: NativeObligation[]): NativeObligation[] => {
  if (next.length > 4) return fail('too_many_obligations');
  for (const old of prev) {
    const kept = next.find((o) => o.id === old.id);
    if (!kept) {
      if (!old.fulfilled) return fail('obligation_erased');
    } else if (kept.counterpartyPeerId !== old.counterpartyPeerId || kept.promiseText !== old.promiseText || (old.fulfilled && !kept.fulfilled)) {
      return fail('obligation_rewritten');
    }
  }
  if (next.filter((o) => !prev.some((p) => p.id === o.id)).length > 1) return fail('too_many_new_obligations');
  return next;
};

const patchWorkspace = (
  prev: NativeWorkingWorkspace,
  patch: Partial<NativeWorkingWorkspace> | undefined,
  isConsolidating: boolean,
  now: number,
): NativeWorkingWorkspace => {
  if (!patch) return prev;
  if (Object.keys(patch).some((k) => !WORKSPACE_KEYS.includes(k))) return fail('unknown_workspace_key');
  const next = { ...prev };
  if (patch.longTermGoal !== undefined) {
    const goal = cleanText(patch.longTermGoal, 120);
    if (goal !== prev.longTermGoal && !isConsolidating && prev.longTermGoal) return fail('goal_locked');
    next.longTermGoal = goal;
  }
  if (patch.dailyPlan !== undefined) {
    const plan = listOf<string>(patch.dailyPlan, 5, 'plan_too_long').map((s) => cleanText(s, 80)).filter(Boolean);
    if (!isConsolidating && prev.dailyPlan.length && planChanges(prev.dailyPlan, plan) > 2) return fail('plan_rewrite');
    next.dailyPlan = plan;
  }
  if (patch.openHypotheses !== undefined) {
    next.openHypotheses = listOf<string>(patch.openHypotheses, 3, 'too_many_hypotheses').map((s) => cleanText(s, 80)).filter(Boolean);
  }
  if (patch.openObligations !== undefined) {
    next.openObligations = patchObligations(prev.openObligations, listOf<NativeObligation>(patch.openObligations, 4, 'too_many_obligations').map((o) => cleanObligation(o, now)));
  }
  return next;
};

/** Drops from the front of `ranked` (least valuable first) until count and size fit. */
const bounded = <T>(items: readonly T[], maxCount: number, maxBytes: number, ranked: (a: T, b: T) => number): T[] => {
  const kept = [...items].sort(ranked);
  while (kept.length > maxCount || (kept.length && byteSize(kept) > maxBytes)) kept.shift();
  return kept;
};
const oldestEpisode = (a: NativeEpisode, b: NativeEpisode) => a.ts - b.ts || (a.id < b.id ? -1 : 1);
const oldestKnowledge = (a: NativeKnowledgeItem, b: NativeKnowledgeItem) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1);
const weakestSocial = (a: NativeSocialEntry, b: NativeSocialEntry) =>
  a.lastInteractedAt - b.lastInteractedAt || Math.abs(a.trustScore) - Math.abs(b.trustScore) || (a.targetId < b.targetId ? -1 : 1);

const upsert = <T>(prev: readonly T[], next: readonly T[], key: (item: T) => string): T[] =>
  [...new Map([...prev, ...next].map((item) => [key(item), item])).values()];

const episodesAfter = (state: NativeSwarmHarness, diff: NativeWorkspaceDiff, now: number): NativeEpisode[] => {
  const prev = state.episodicBuffer;
  if (diff.tickKind === 'act') {
    if (diff.pruneEpisodeIds?.length || diff.upsertKnowledge?.length) return fail('consolidate_only');
    if (prev.length >= CONSOLIDATE_AT) return fail('consolidation_required');
    const added = listOf<NativeEpisode>(diff.appendEpisodes, 2, 'too_many_episodes').map((e) => cleanEpisode(e, now));
    if (added.some((e) => prev.some((p) => p.id === e.id))) return fail('episode_overwrite');
    return [...prev, ...added];
  }
  if (prev.length < CONSOLIDATE_AT) return fail('consolidate_too_early');
  if (diff.appendEpisodes?.length) return fail('append_during_consolidate');
  if (!diff.upsertKnowledge?.length) return fail('nothing_distilled');
  const pruned = new Set(listOf<string>(diff.pruneEpisodeIds, MAX_EPISODES, 'invalid_prune'));
  const newest = [...prev].sort(oldestEpisode).slice(-CONSOLIDATE_MIN_KEEP);
  if (newest.some((e) => pruned.has(e.id))) return fail('recent_memory_erased');
  const kept = prev.filter((e) => !pruned.has(e.id));
  return kept.length > CONSOLIDATE_KEEP ? fail('not_enough_pruned') : kept;
};

export const applyNativeDiff = (state: NativeSwarmHarness, diff: NativeWorkspaceDiff, now: number): DiffResult => {
  try {
    if (!diff || (diff.tickKind !== 'act' && diff.tickKind !== 'consolidate')) return fail('invalid_tick_kind');
    if (Object.keys(diff).some((k) => !DIFF_KEYS.includes(k))) return fail('unknown_diff_key');
    const isConsolidating = diff.tickKind === 'consolidate';
    const { migrateTo } = diff;
    if (migrateTo !== undefined && (isConsolidating || !isAdjacentChunk(state.chunk, migrateTo))) return fail('invalid_migration');
    const episodicBuffer = bounded(episodesAfter(state, diff, now), MAX_EPISODES, PARTITION_BYTES.episodic, oldestEpisode);
    const knowledge = listOf<NativeKnowledgeItem>(diff.upsertKnowledge, 3, 'too_much_knowledge').map((k) => cleanKnowledge(k, now));
    const social = listOf<NativeSocialEntry>(diff.upsertSocial, 2, 'too_many_social').map((s) => cleanSocial(s, now));
    const workingWorkspace = patchWorkspace(state.workingWorkspace, diff.patchWorkingWorkspace, isConsolidating, now);
    if (byteSize(workingWorkspace) > PARTITION_BYTES.working) return fail('workspace_too_large');
    const next: NativeSwarmHarness = {
      ...state,
      stateVersion: state.stateVersion + 1,
      ...(migrateTo && { chunk: migrateTo, pos: shiftPos(state.pos, state.chunk, migrateTo) }),
      workingWorkspace,
      episodicBuffer,
      consolidatedKnowledge: bounded(upsert(state.consolidatedKnowledge, knowledge, (k) => k.id), MAX_KNOWLEDGE, PARTITION_BYTES.knowledge, oldestKnowledge),
      socialLedger: bounded(upsert(state.socialLedger, social, (s) => s.targetId), MAX_SOCIAL, PARTITION_BYTES.social, weakestSocial),
    };
    // Leave room for the metadata a full record carries (claim ids, executor, position).
    while (next.episodicBuffer.length > CONSOLIDATE_MIN_KEEP && byteSize(next) > MAX_NATIVE_BYTES - 1024) next.episodicBuffer = next.episodicBuffer.slice(1);
    return { ok: true, next: { ...next, stateHash: stateHashOf(next) } };
  } catch (err) {
    if (err instanceof DiffError) return { ok: false, error: err.message };
    throw err;
  }
};
