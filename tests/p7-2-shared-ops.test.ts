import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  MAX_RECENT_OPS,
  createSharedMutationCoordinator,
  createSigner,
  generateSecretKeyHex,
  isPhysicalContainer,
  isRecentOps,
  recentOpsOf,
  sharedRecordRevision,
  withSharedOp,
  writeCollectionEntry,
  type EnvelopeSigner,
  type PhysicalContainer,
  type SharedMutationStamp,
} from '../packages/core/src/index';

const A = createSigner(generateSecretKeyHex());
const B = createSigner(generateSecretKeyHex());
const EMPTY = Array.from({ length: 8 }, () => null);
const base: PhysicalContainer = {
  id: 'b1', kind: 'chest', chunk: '0_0', pos: { x: 0, y: 0, z: 0 }, rotY: 0, creatorPeerId: A.peerId,
  capacity: 8, durability: 10, maxDurability: 10, lockKind: 'unlocked',
  slots: [{ kind: 'item', itemId: 'bread', qty: 5 }, ...EMPTY.slice(1)], createdAt: 1_000, lastMutatedAt: 1_000,
};
const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};
const current = (doc: Y.Doc) => (doc.getMap<{ payload: PhysicalContainer }>('containers').get('b1')!).payload;
const write = (doc: Y.Doc, signer: EnvelopeSigner, record: PhysicalContainer) =>
  writeCollectionEntry(doc, 'containers', record.id, signer.sign(record), { author: signer.peerId });
const act = (doc: Y.Doc, signer: EnvelopeSigner, opId: string, at: number, over: Partial<PhysicalContainer> = {}): SharedMutationStamp => {
  const next = withSharedOp({ ...current(doc), ...over, lastMutatedAt: at }, opId);
  expect(write(doc, signer, next)).toBe(true);
  return { collection: 'containers', chunk: '0_0', id: 'b1', actorPeerId: signer.peerId, revision: sharedRecordRevision('containers', next), opId };
};
const guard = (doc: Y.Doc) => createSharedMutationCoordinator({
  hasPeers: () => true, setTimer: () => 1, clearTimer: () => {},
  currentRaw: (stamp) => doc.getMap(stamp.collection).get(stamp.id),
});
const pair = () => {
  const a = new Y.Doc();
  const b = new Y.Doc();
  expect(write(a, A, base)).toBe(true);
  sync(a, b);
  return { a, b };
};

describe('P7.2 operation receipts', () => {
  test('receipts are bounded, immutable, and validated', () => {
    let record: PhysicalContainer = base;
    for (let i = 0; i < MAX_RECENT_OPS + 5; i += 1) record = withSharedOp(record, `op-${String(i).padStart(4, '0')}`);
    expect(base.recentOps).toBeUndefined();
    expect(record.recentOps).toHaveLength(MAX_RECENT_OPS);
    expect(recentOpsOf(record).at(-1)).toBe(`op-${String(MAX_RECENT_OPS + 4).padStart(4, '0')}`);
    expect(isPhysicalContainer(record)).toBe(true);
    expect(isPhysicalContainer({ ...base, recentOps: 'nope' })).toBe(false);
    expect(isRecentOps(Array.from({ length: MAX_RECENT_OPS + 1 }, (_, i) => `op-${i}-pad`))).toBe(false);
    expect(recentOpsOf({ recentOps: [1, 'ok-op-id', null] })).toEqual(['ok-op-id']);
  });

  test('a later write by someone else on top of mine does not cancel my operation', () => {
    const { a, b } = pair();
    const stamp = act(a, A, 'op-take-1', 2_000, { slots: EMPTY });
    sync(a, b);
    act(b, B, 'op-put-2', 2_100);
    sync(a, b);
    const onWin = vi.fn();
    const onLose = vi.fn();
    const co = guard(a);
    co.schedule(stamp, onWin, onLose);
    co.settleAll();
    expect(onWin).toHaveBeenCalledOnce();
    expect(onLose).not.toHaveBeenCalled();
  });

  test('two truly concurrent writes still have exactly one winner', () => {
    const { a, b } = pair();
    const mine = act(a, A, 'op-take-a', 2_000, { slots: EMPTY });
    const theirs = act(b, B, 'op-take-b', 2_000, { slots: EMPTY });
    sync(a, b);
    const wins = vi.fn();
    const ga = guard(a);
    const gb = guard(b);
    ga.schedule(mine, wins);
    gb.schedule(theirs, wins);
    ga.settleAll();
    gb.settleAll();
    expect(wins).toHaveBeenCalledOnce();
  });

  test('quick consecutive operations on one chest are all redeemed', () => {
    const { a } = pair();
    const co = guard(a);
    const wins: string[] = [];
    for (const [i, op] of ['op-first', 'op-second', 'op-third'].entries()) co.schedule(act(a, A, op, 2_000 + i), () => wins.push(op));
    expect(co.pendingCount()).toBe(3);
    co.settleAll();
    expect(wins).toEqual(['op-first', 'op-second', 'op-third']);
  });
});
