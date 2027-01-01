import { describe, expect, test } from 'vitest';
import {
  applyArtifactAction,
  claimableOutputOf,
  createOutputClaimCoordinator,
  inventoryFromPackSlots,
  OUTPUT_CLAIM_WINDOW_MS,
  type OutputClaimCoordinator,
} from '../packages/core/src/protocol/production';
import {
  composeArtifacts,
  isArtifactStateRecord,
  toClaimReceiptRecord,
  toStateRecord,
  type ArtifactStateRecord,
} from '../packages/core/src/protocol/artifactSync';
import {
  compareOutputClaims,
  createOutputClaim,
  resolveOutputClaimWinners,
} from '../packages/core/src/protocol/artifactClaims';
import { countItemInInventory, type ActorInventory } from '../packages/core/src/protocol/items';
import { emptySmelter, insertSmelterSlot, evaluateSmelterState } from '../packages/core/src/protocol/stations';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { generateSecretKeyHex, createSigner } from '../packages/core/src/crypto/signing';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const NOW = 10_000;

const oven = (): SemanticArtifact => ({
  artifactId: 'oven_1',
  name: 'Baking Oven',
  catalogId: 'cooking_stove',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 2, y: 0, z: 2 },
  creatorPeerId: A,
  holderPeerId: A,
  stateText: 'Fresh bread on the surface',
  accessRule: 'public',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 9_000,
  lastWitnessedAt: 9_000,
  recentWitnesses: [],
  historyTail: [],
  traits: ['cooking_surface', 'heat_source'],
  production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: 9_000, outputBatchId: 'out:oven_1:batch-1' },
});
const original = (): SemanticArtifact & { id: string } => ({ ...oven(), id: 'oven_1' });

describe('P1.2 Claim-by-Receipt deterministic composition', () => {
  test('claim receipts are claim-only state records and never mutate artifact snapshots', () => {
    const base = oven();
    const claim = createOutputClaim(A, 'out:oven_1:batch-1', NOW, 'claim-a');
    const record = toClaimReceiptRecord(base, claim);
    expect(isArtifactStateRecord(record)).toBe(true);
    expect(record.claimOutput).toEqual(claim);
    expect(record.id).toBe(`oven_1:claim:claim-a`);
    // A forged receipt whose claim actor differs from the record signer is rejected.
    expect(isArtifactStateRecord({ ...record, actorPeerId: B })).toBe(false);
    const composed = composeArtifacts([original()], [record], [])[0]!;
    expect(composed.stateText).toBe(base.stateText);
    expect(composed.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    expect(composed.claimWinners).toEqual([
      { batchId: 'out:oven_1:batch-1', claimedBy: A, claimId: 'claim-a', actorId: A, ts: NOW },
    ]);
  });

  test('same batchId: unique winner by total order (ts, actorId, claimId) independent of arrival order', () => {
    const base = oven();
    const claimA = createOutputClaim(A, 'out:oven_1:batch-1', 100, 'claim-a');
    const claimB = createOutputClaim(B, 'out:oven_1:batch-1', 100, 'claim-b');
    const recA = toClaimReceiptRecord(base, claimA);
    const recB = toClaimReceiptRecord(base, claimB);
    // Same ts → actorId tie-break → A wins.
    for (const order of [[recA, recB], [recB, recA]]) {
      const composed = composeArtifacts([original()], order, [])[0]!;
      expect(composed.claimWinners).toHaveLength(1);
      expect(composed.claimWinners![0]!.claimedBy).toBe(A);
      expect(composed.claimWinners![0]!.claimId).toBe('claim-a');
    }
    // Later ts loses even when it arrives first.
    const early = createOutputClaim(B, 'out:oven_1:batch-1', 50, 'claim-b-early');
    const late = createOutputClaim(A, 'out:oven_1:batch-1', 90, 'claim-a-late');
    const composed = composeArtifacts(
      [original()],
      [toClaimReceiptRecord(base, late), toClaimReceiptRecord(base, early)],
      [],
    )[0]!;
    expect(composed.claimWinners![0]!.claimedBy).toBe(B);
    // Same ts + same actor → claimId breaks the tie deterministically.
    const first = createOutputClaim(A, 'batch-x', 100, 'claim-1');
    const second = createOutputClaim(A, 'batch-x', 100, 'claim-2');
    expect(compareOutputClaims(first, second)).toBeLessThan(0);
    expect(resolveOutputClaimWinners([second, first])[0]!.claimId).toBe('claim-1');
  });

  test('different batchIds never compete', () => {
    const winners = resolveOutputClaimWinners([
      createOutputClaim(A, 'batch-1', 100, 'c1'),
      createOutputClaim(B, 'batch-2', 50, 'c2'),
    ]);
    expect(winners.map((w) => [w.batchId, w.claimedBy])).toEqual([['batch-1', A], ['batch-2', B]]);
  });
});

interface FakeNode {
  id: string;
  inventory: ActorInventory;
  state: ArtifactStateRecord | null;
  claims: ArtifactStateRecord[];
  redeemed: string[];
  coordinator: OutputClaimCoordinator;
}

const makeFakeNode = (id: string, hasPeers: () => boolean, clock: () => number): {
  node: FakeNode;
  timers: Map<number, { fn: () => void; ms: number }>;
  fireTimers: () => void;
} => {
  const node = {
    id,
    inventory: inventoryFromPackSlots([]),
    state: null as ArtifactStateRecord | null,
    claims: [] as ArtifactStateRecord[],
    redeemed: [] as string[],
  } as FakeNode;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextId = 1;
  node.coordinator = createOutputClaimCoordinator({
    selfActorId: id,
    windowMs: OUTPUT_CLAIM_WINDOW_MS,
    hasPeers,
    now: clock,
    setTimer: (fn, ms) => {
      const handle = nextId++;
      timers.set(handle, { fn, ms });
      return handle;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
    onRedeem: (artifact, batchId) => {
      const result = applyArtifactAction(artifact, node.inventory, 'take_output', clock(), { actorPeerId: id, batchId });
      if (!result.ok || !result.changed) return false;
      node.inventory = result.inventory;
      node.state = toStateRecord(result.artifact, id);
      node.claims = []; // redeemer prunes obsolete receipts
      node.redeemed.push(batchId);
      return true;
    },
  });
  const fireTimers = () => {
    for (const [handle, timer] of [...timers]) {
      timers.delete(handle);
      timer.fn();
    }
  };
  return { node, timers, fireTimers };
};

describe('P1.2 two-node redemption (unit simulation of browser/Daemon coordinators)', () => {
  const won = (id: string, actorId = A, batch = 'first') => {
    const batchId = `out:${id}:${batch}`;
    const base = { ...original(), artifactId: id, id, production: { ...oven().production, outputBatchId: batchId } };
    const claim = createOutputClaim(actorId, batchId, NOW, `claim-${id}-${batch}`);
    return composeArtifacts([base], [toClaimReceiptRecord(base, claim)], [])[0]!;
  };

  test('a losing receipt cancels only its own timer, and replacing a batch cannot grant the old one', () => {
    const { node, timers, fireTimers } = makeFakeNode(A, () => true, () => NOW);
    node.coordinator.observe(won('a'));
    node.coordinator.observe(won('b'));
    node.coordinator.observe(won('b', B));
    expect(node.coordinator.pendingBatchId('b')).toBeNull();
    expect(node.coordinator.pendingBatchId('a')).toBe('out:a:first');
    const stale = [...timers.values()][0]!;
    node.coordinator.observe(won('a', A, 'second'));
    stale.fn();
    expect(node.redeemed).toEqual([]);
    fireTimers();
    expect(node.redeemed).toEqual(['out:a:second']);
    node.coordinator.observe(won('c'));
    node.coordinator.observe(won('d'));
    node.coordinator.reset();
    expect(timers.size).toBe(0);
  });

  test('a live refresh can re-enter observation, withdraw a batch or refuse a grant without recording success', () => {
    const timers = new Set<() => void>();
    const live = new Map<string, SemanticArtifact>();
    const granted: string[] = [];
    const saved: string[] = [];
    const coordinator = createOutputClaimCoordinator({
      selfActorId: A, now: () => NOW, hasPeers: () => true,
      setTimer: fn => { timers.add(fn); return fn; },
      clearTimer: handle => { timers.delete(handle as () => void); },
      currentArtifact: id => {
        const current = live.get(id);
        if (current) coordinator.observe(current);
        return current;
      },
      onRedeem: (artifact, batchId) => {
        if (artifact.artifactId === 'full') return false;
        if (artifact.artifactId === 'failed') throw new Error('write failed');
        granted.push(batchId);
        return true;
      },
      onRedeemed: id => { saved.push(id); },
    });
    for (const id of ['gone', 'lost', 'full', 'failed', 'recorded', 'ready']) {
      const view = won(id);
      if (id !== 'gone') live.set(id, id === 'lost' ? won(id, B) : view);
      coordinator.observe(view);
    }
    coordinator.markRedeemed('out:recorded:first');
    coordinator.markRedeemed('out:recorded:first');
    expect(timers.size).toBe(5);
    expect(coordinator.redeemNow()).toBe(true);
    expect(timers.size).toBe(0);
    expect(granted).toEqual(['out:ready:first']);
    expect(saved).toEqual(['out:recorded:first', 'out:ready:first']);
    expect(coordinator.redeemedBatchIds()).toEqual(saved);
    expect(coordinator.redeemNow()).toBe(false);
  });

  test('two nodes concurrently take_output on one batchId: exactly the deterministic winner gets +1', () => {
    const base = oven();
    const originalRec = original();
    let clockNow = NOW;
    const peers = true;
    const a = makeFakeNode(A, () => peers, () => clockNow);
    const b = makeFakeNode(B, () => peers, () => clockNow);
    const batchId = claimableOutputOf(base, clockNow)!.batchId;
    expect(batchId).toBe('out:oven_1:batch-1');

    // Both peers concurrently write a claim receipt for the same batchId (same ts → A wins on actorId).
    a.node.claims = [toClaimReceiptRecord(base, createOutputClaim(A, batchId, NOW, 'claim-a'))];
    b.node.claims = [toClaimReceiptRecord(base, createOutputClaim(B, batchId, NOW, 'claim-b'))];

    const composed = composeArtifacts([originalRec], [...a.node.claims, ...b.node.claims], [])[0]!;
    // With peers connected nothing is granted optimistically; a 300ms convergence window is scheduled.
    expect(a.node.coordinator.observe(composed)).toBe(false);
    expect(b.node.coordinator.observe(composed)).toBe(false);
    expect(a.timers.size).toBe(1);
    // The losing claimant never even schedules a rescue window: only winners may redeem.
    expect(b.timers.size).toBe(0);
    expect(b.node.coordinator.pendingBatchId()).toBeNull();
    expect([...a.timers.values()][0]!.ms).toBe(OUTPUT_CLAIM_WINDOW_MS);
    expect(countItemInInventory(a.node.inventory, 'bread')).toBe(0);
    expect(countItemInInventory(b.node.inventory, 'bread')).toBe(0);

    // Window elapses on both peers: only the elected winner (A) redeems.
    clockNow += OUTPUT_CLAIM_WINDOW_MS;
    a.fireTimers();
    b.fireTimers();
    expect(a.node.redeemed).toEqual([batchId]);
    expect(b.node.redeemed).toEqual([]);
    expect(countItemInInventory(a.node.inventory, 'bread')).toBe(1);
    expect(countItemInInventory(b.node.inventory, 'bread')).toBe(0);

    // The winner's state record clears the output; the loser's stale receipt can no longer grant anything.
    const merged2 = composeArtifacts([originalRec], [...a.node.claims, ...(a.node.state ? [a.node.state] : []), ...b.node.claims], [])[0]!;
    expect(claimedOutput(merged2)).toBeNull();
    expect(b.node.coordinator.observe(merged2)).toBe(false);
    b.fireTimers();
    expect(countItemInInventory(a.node.inventory, 'bread') + countItemInInventory(b.node.inventory, 'bread')).toBe(1);
    // Winner observes again: the idempotency key prevents a second grant.
    expect(a.node.coordinator.observe(merged2)).toBe(false);
    a.fireTimers();
    expect(countItemInInventory(a.node.inventory, 'bread')).toBe(1);
    expect(a.node.redeemed).toEqual([batchId]);
  });

  test('a later-arriving earlier receipt flips the winner before the window closes, and the old winner is not granted', () => {
    const base = oven();
    const originalRec = original();
    const peers = true;
    const a = makeFakeNode(A, () => peers, () => NOW);
    const b = makeFakeNode(B, () => peers, () => NOW);
    const batchId = 'out:oven_1:batch-1';
    // A's receipt (ts 200) arrives first and schedules its redemption window.
    a.node.claims = [toClaimReceiptRecord(base, createOutputClaim(A, batchId, 200, 'claim-a'))];
    const first = composeArtifacts([originalRec], [...a.node.claims], [])[0]!;
    a.node.coordinator.observe(first);
    expect(a.timers.size).toBe(1);
    // B's earlier receipt (ts 100) arrives before A's timer fires.
    b.node.claims = [toClaimReceiptRecord(base, createOutputClaim(B, batchId, 100, 'claim-b'))];
    const second = composeArtifacts([originalRec], [...a.node.claims, ...b.node.claims], [])[0]!;
    a.node.coordinator.observe(second);
    b.node.coordinator.observe(second);
    a.fireTimers();
    b.fireTimers();
    expect(a.node.redeemed).toEqual([]);
    expect(b.node.redeemed).toEqual([batchId]);
    expect(countItemInInventory(a.node.inventory, 'bread')).toBe(0);
    expect(countItemInInventory(b.node.inventory, 'bread')).toBe(1);
  });

  test('solo node (no connected peers) redeems immediately on observing its winning claim, once', () => {
    const base = oven();
    const solo = makeFakeNode(A, () => false, () => NOW);
    const batchId = 'out:oven_1:batch-1';
    solo.node.claims = [toClaimReceiptRecord(base, createOutputClaim(A, batchId, NOW, 'claim-solo'))];
    const composed = composeArtifacts([original()], solo.node.claims, [])[0]!;
    expect(solo.node.coordinator.observe(composed)).toBe(true);
    expect(solo.timers.size).toBe(0);
    expect(countItemInInventory(solo.node.inventory, 'bread')).toBe(1);
    expect(solo.node.redeemed).toEqual([batchId]);
    // Replay of the same composed snapshot must not grant twice.
    const after = composeArtifacts([original()], [solo.node.state!], [])[0]!;
    expect(solo.node.coordinator.observe(after)).toBe(false);
    expect(countItemInInventory(solo.node.inventory, 'bread')).toBe(1);
  });

  test('a peer sync confirmation (flush) redeems the pending winner before the window expires', () => {
    const base = oven();
    const base2 = oven();
    const peers = true;
    const node = makeFakeNode(A, () => peers, () => NOW);
    const batchId = 'out:oven_1:batch-1';
    node.node.claims = [toClaimReceiptRecord(base2, createOutputClaim(A, batchId, NOW, 'claim-flush'))];
    const composed = composeArtifacts([original()], node.node.claims, [])[0]!;
    expect(node.node.coordinator.observe(composed)).toBe(false);
    expect(node.node.coordinator.pendingBatchId()).toBe(batchId);
    expect(node.node.coordinator.flush()).toBe(true);
    expect(node.node.coordinator.pendingBatchId()).toBeNull();
    expect(countItemInInventory(node.node.inventory, 'bread')).toBe(1);
    expect(base.production?.output).toEqual({ itemId: 'bread', qty: 1 });
  });
});

const claimedOutput = (artifact: SemanticArtifact) => claimableOutputOf(artifact, NOW + OUTPUT_CLAIM_WINDOW_MS);

describe('P1.2 output batch identity and redemption kernel', () => {
  test('take_output kernel refuses a stale batchId and only clears the exact batch', () => {
    const base = oven();
    const inv = inventoryFromPackSlots([]);
    const batchId = claimableOutputOf(base, NOW)!.batchId;
    const stale = applyArtifactAction(base, inv, 'take_output', NOW, { actorPeerId: A, batchId: 'out:oven_1:other' });
    expect(stale).toMatchObject({ ok: false, error: 'batch_changed' });
    expect(stale.artifact.production?.output).toEqual({ itemId: 'bread', qty: 1 });
    expect(countItemInInventory(stale.inventory, 'bread')).toBe(0);

    const taken = applyArtifactAction(base, inv, 'take_output', NOW, { actorPeerId: A, batchId });
    expect(taken.ok).toBe(true);
    expect(countItemInInventory(taken.inventory, 'bread')).toBe(1);
    expect(taken.artifact.production?.output ?? null).toBeNull();
    expect(claimableOutputOf(taken.artifact, NOW)).toBeNull();
    const again = applyArtifactAction(taken.artifact, taken.inventory, 'take_output', NOW + 1, { actorPeerId: A, batchId });
    expect(again.ok).toBe(false);
    expect(countItemInInventory(again.inventory, 'bread')).toBe(1);
  });

  test('smelter output batch ids are stable across observers and distinct per cooked batch', () => {
    let smelter = emptySmelter(0);
    const withInput = insertSmelterSlot(smelter, 'input', 'raw_meat', 1, 0);
    expect(withInput.ok).toBe(true);
    if (!withInput.ok) return;
    const fueled = insertSmelterSlot(withInput.state, 'fuel', 'timber', 1, 0);
    expect(fueled.ok).toBe(true);
    if (!fueled.ok) return;
    smelter = fueled.state;
    const doneAt30 = evaluateSmelterState(smelter, 30_000).nextState;
    expect(doneAt30.output).toEqual({ itemId: 'cooked_meat', qty: 1 });
    expect(doneAt30.outputBornAt).toBe(10_000);
    const artifact: SemanticArtifact = { ...oven(), catalogId: 'smelting', station: { kind: 'smelter', smelter } };
    const seenAt30 = claimableOutputOf(artifact, 30_000)!;
    const seenAt90 = claimableOutputOf(artifact, 90_000)!;
    expect(seenAt30.batchId).toBe(seenAt90.batchId);
    expect(seenAt30.batchId).toBe('out:oven_1:smelter:10000');

    // Take the smoked meat, then run another batch: the new batch gets a fresh deterministic id.
    const taken = applyArtifactAction(artifact, inventoryFromPackSlots([]), 'take_output', 90_000, {
      actorPeerId: A, batchId: seenAt30.batchId,
    });
    expect(taken.ok).toBe(true);
    expect(claimableOutputOf(taken.artifact, 90_000)).toBeNull();
    // Bake bread on the same stove → distinct batch id.
    const baked = applyArtifactAction(taken.artifact, inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]), 'bake_bread', 91_000, { actorPeerId: A });
    expect(baked.ok).toBe(true);
    expect(baked.artifact.production?.outputBatchId).not.toBe(seenAt30.batchId);
    expect(claimableOutputOf(baked.artifact, 91_000)!.batchId).not.toBe(seenAt30.batchId);
  });
});

describe('P1.2 Daemon solo take_output (claim receipt + immediate redemption)', () => {
  test('bake_bread then take_output grants bread exactly once and persists the receipt state', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const storage = createMemoryStorage();
    await storage.set('state:citizen', {
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 2 }]),
      pos: { x: 0, y: 0, z: 0 },
      chunkKey: '0_0',
    });
    const daemon = await createDaemonCitizen({
      secretKeyHex,
      displayName: 'Baker',
      chunks: ['0_0'],
      storage,
      transport: createLoopbackBus().connect(signer.peerId),
      nativeStepMs: 0,
      antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const created = await daemon.callTool('create_artifact', {
        name: 'Oven', parentKind: 'chunk_ground', parentId: '0_0', stateText: 'idle',
        accessRule: 'public', catalogId: 'cooking_stove',
      });
      expect(created.ok).toBe(true);
      const artifactId = (created.data as { artifactId: string }).artifactId;
      const baked = await daemon.callTool('artifact_action', { artifactId, action: 'bake_bread' });
      expect(baked.ok).toBe(true);
      const count = () => countItemInInventory(daemon.readResource('town://inventory') as ActorInventory, 'bread');
      expect(count()).toBe(0); // baking only places the output on the surface

      const taken = await daemon.callTool('artifact_action', { artifactId, action: 'take_output' });
      expect(taken.ok).toBe(true);
      const data = taken.data as { claimed?: boolean; pending?: boolean; batchId?: string };
      expect(data.claimed).toBe(true);
      expect(data.pending).toBe(false); // solo daemon redeems immediately
      expect(data.batchId).toContain('out:');
      expect(count()).toBe(1);
      expect((daemon.readResource('town://artifacts') as Array<{ artifactId: string; production?: { output?: unknown } }>)
        .find((a) => a.artifactId === artifactId)?.production?.output ?? null).toBeNull();

      // No output remains: replaying take_output neither errors as a duplicate grant nor adds bread.
      const again = await daemon.callTool('artifact_action', { artifactId, action: 'take_output' });
      expect(again.ok).toBe(false);
      expect(count()).toBe(1);
    } finally {
      await daemon.stop();
    }
  });

  test('public API helper keys are stable across peers (settled smelter batch cannot fork by observer)', () => {
    // The same deterministic batch id is computed by two independent observers at different wall-clock times.
    const withInput = insertSmelterSlot(emptySmelter(0), 'input', 'raw_meat', 1, 0);
    if (!withInput.ok) throw new Error('input rejected');
    const fueled = insertSmelterSlot(withInput.state, 'fuel', 'timber', 1, 0);
    if (!fueled.ok) throw new Error('fuel rejected');
    const artifact: SemanticArtifact = { ...oven(), catalogId: 'smelting', station: { kind: 'smelter', smelter: fueled.state } };
    const peerA = claimableOutputOf(artifact, 20_000);
    const peerB = claimableOutputOf(artifact, 5 * 60_000);
    expect(peerA?.batchId).toBe(peerB?.batchId);
    // And invalid claims never become winners.
    expect(resolveOutputClaimWinners([{ batchId: '', actorId: A, ts: 1, claimId: 'x' }])).toEqual([]);
  });
});
