/**
 * Operation receipts for mutable shared records (containers, crops, animals).
 *
 * Every writer copies the previous `recentOps` and appends its own id. Because the
 * list travels with the record, "my write is part of the current value" stays true
 * after another peer writes on top of it, and becomes false only when a concurrent
 * write replaced mine. This module MUST stay import-free (used by record validators).
 */
export const MAX_RECENT_OPS = 16;
const OP_ID = /^[0-9a-zA-Z_-]{6,36}$/;

export const isSharedOpId = (v: unknown): v is string => typeof v === 'string' && OP_ID.test(v);

export const isRecentOps = (v: unknown): v is string[] | undefined =>
  v === undefined || (Array.isArray(v) && v.length <= MAX_RECENT_OPS && v.every(isSharedOpId));

/** Valid receipts carried by a record payload (never throws on malformed input). */
export const recentOpsOf = (record: unknown): string[] => {
  const ops = (record as { recentOps?: unknown } | null | undefined)?.recentOps;
  return Array.isArray(ops) ? ops.filter(isSharedOpId) : [];
};

/** Immutable: same record plus this operation's receipt (oldest receipts fall off). */
export const withSharedOp = <T extends object>(record: T, opId: string): T & { recentOps: string[] } => ({
  ...record,
  recentOps: [...recentOpsOf(record).filter((id) => id !== opId), opId].slice(-MAX_RECENT_OPS),
});
