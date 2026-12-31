import type { SignedEnvelope } from '../adapters/index.js';
import { verifyDetached, verifyEnvelope, type EnvelopeSigner } from '../crypto/signing.js';
import {
  MIN_TICK_GAP_MS,
  type NativeSwarmHarness, type NativeTickCommitPayload, type NativeTickReceipt, type NativeWorkspaceDiff, type NativeWorldAction,
} from '../protocol/v2_2.js';
import { applyNativeDiff, type DiffResult } from './diff.js';
import { cleanText } from './harness.js';

export const TICK_DOMAIN = 'tabtown-tick-v1';
const CLOCK_SKEW_MS = 10 * 60_000;

const receiptBody = ({ executorSignature: _sig, ...body }: NativeTickReceipt) => body;

export const isReceiptAuthentic = (r: NativeTickReceipt): boolean =>
  !!r && r.nextVersion === r.prevVersion + 1 && verifyDetached(TICK_DOMAIN, receiptBody(r), r.executorSignature, r.executorPeerId);

const isWorldAction = (a: NativeWorldAction): boolean => {
  const fits = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
  if (!a || typeof a !== 'object') return false;
  if (a.type === 'say') return fits(a.text, 95);
  if (a.type === 'artifact_mutate') return fits(a.artifactId, 64) && fits(a.actionVerb, 24) && typeof a.newStateText === 'string' && a.newStateText.length <= 120;
  if (a.type === 'restore_memory') {
    return (a.targetKind === 'prop' || a.targetKind === 'note' || a.targetKind === 'relic' || a.targetKind === 'artifact') && fits(a.targetId, 64);
  }
  if (a.type === 'move_toward') {
    return typeof a.x === 'number' && typeof a.z === 'number' && Number.isFinite(a.x) && Number.isFinite(a.z) && Math.abs(a.x) <= 850 && Math.abs(a.z) <= 850;
  }
  if (a.type === 'sit') return a.artifactId === undefined || fits(a.artifactId, 64);
  return false;
};

export interface TickDraft {
  diff: NativeWorkspaceDiff;
  worldActions?: NativeWorldAction[];
  modelLabel: string;
  actionSummary: string;
}

/** Built by the executing host; fails locally on anything peers would reject. */
export const buildTickCommit = (
  state: NativeSwarmHarness,
  draft: TickDraft,
  signer: EnvelopeSigner,
  now: number,
): { ok: true; env: SignedEnvelope<NativeTickCommitPayload> } | { ok: false; error: string } => {
  const applied = applyNativeDiff(state, draft.diff, now);
  if (!applied.ok) return applied;
  const body: Omit<NativeTickReceipt, 'executorSignature'> = {
    nativeId: state.nativeId,
    prevVersion: state.stateVersion,
    nextVersion: applied.next.stateVersion,
    prevStateHash: state.stateHash,
    nextStateHash: applied.next.stateHash,
    tickKind: draft.diff.tickKind,
    executorPeerId: signer.peerId,
    modelLabel: cleanText(draft.modelLabel, 64),
    actionSummary: cleanText(draft.actionSummary, 120),
    ts: now,
  };
  const payload: NativeTickCommitPayload = {
    type: 'native_tick_commit',
    nativeId: state.nativeId,
    receipt: { ...body, executorSignature: signer.signDetached(TICK_DOMAIN, body) },
    worldActions: (draft.worldActions ?? []).slice(0, 2),
    workspaceDiff: draft.diff,
    chunk: state.chunk,
  };
  return { ok: true, env: signer.sign(payload) };
};

/** The four rules of spec 4.2, applied to a commit received from anyone. */
export const applyTickCommit = (state: NativeSwarmHarness, env: SignedEnvelope<NativeTickCommitPayload>, now: number): DiffResult => {
  const p = env?.payload;
  const r = p?.receipt;
  if (p?.type !== 'native_tick_commit' || !r || !verifyEnvelope(env)) return { ok: false, error: 'invalid_signature' };
  if (env.senderPeerId !== r.executorPeerId || !isReceiptAuthentic(r)) return { ok: false, error: 'invalid_receipt' };
  if (p.nativeId !== state.nativeId || r.nativeId !== state.nativeId) return { ok: false, error: 'wrong_native' };
  if (r.prevVersion !== state.stateVersion || r.prevStateHash !== state.stateHash) return { ok: false, error: 'stale_state' };
  if (r.ts > now + CLOCK_SKEW_MS || r.ts - state.lastTickAt < MIN_TICK_GAP_MS) return { ok: false, error: 'tick_too_soon' };
  if (!Array.isArray(p.worldActions) || p.worldActions.length > 2 || !p.worldActions.every(isWorldAction)) return { ok: false, error: 'invalid_world_action' };
  if (p.workspaceDiff?.tickKind !== r.tickKind) return { ok: false, error: 'tick_kind_mismatch' };
  const applied = applyNativeDiff(state, p.workspaceDiff, r.ts);
  if (!applied.ok) return applied;
  if (applied.next.stateHash !== r.nextStateHash) return { ok: false, error: 'hash_mismatch' };
  return { ok: true, next: { ...applied.next, lastTickAt: r.ts, lastExecutorPeerId: r.executorPeerId, lastModelLabel: r.modelLabel, lastWitnessedAt: r.ts } };
};
