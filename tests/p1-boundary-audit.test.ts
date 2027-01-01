import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import {
  COLLECTION_LIMITS,
  MAX_ARTIFACT_DELTA_EVENTS,
  applyArtifactAction,
  applyArtifactDamage,
  applyArtifactRepair,
  claimableOutputOf,
  composeArtifacts,
  countItemInInventory,
  createOutputClaim,
  createOutputClaimCoordinator,
  createSigner,
  emptyInventory,
  generateSecretKeyHex,
  inventoryFromPackSlots,
  isArtifactStateRecord,
  toClaimReceiptRecord,
  toStateRecord,
  validateAndCreateArtifact,
  type ActorInventory,
  type ArtifactRecord,
  type ArtifactStateRecord,
  type PeerId,
  type SemanticArtifact,
  type SignedEnvelope,
} from '../packages/core/src/index';
import { useTownStore } from '../src/state/useTownStore';
import type { ActorRuntime } from '../src/state/actors';
import { findNearby } from '../src/app/proximity';
import { resolveCrosshairTarget } from '../src/world/crosshairTarget';
import { resolveNearestArtifactTarget } from '../src/world/directActions';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { verifyChunkUpdateOnce } from './helpers';

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
const sA = createSigner(generateSecretKeyHex());
const sB = createSigner(generateSecretKeyHex());
const sC = createSigner(generateSecretKeyHex());
const sD = createSigner(generateSecretKeyHex());

const makeWall = (creator: PeerId, artifactId = 'wall_1'): SemanticArtifact => {
  const created = validateAndCreateArtifact({
    artifactId, name: 'Stone Wall', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
    creatorPeerId: creator, stateText: 'standing', accessRule: 'public', portable: false, now: 1,
  }, []);
  if (!created.ok) throw new Error(created.error);
  return { ...created.artifact, physics: { massKg: 100, durability: 1000, maxDurability: 1000, hardness: 1, footprintRadiusM: 1 } };
};
const base = makeWall(sA.peerId);
const originalRecord: ArtifactRecord = { ...base, id: base.artifactId };

afterEach(() => {
  useTownStore.setState({
    artifacts: [], props: [], portals: [], groundItems: [], containers: [], crops: [], animals: [], activeHauls: [],
  });
  vi.restoreAllMocks();
});

describe('Audit 1: P0 firewall × P1 delta/claim records', () => {
  test('signed damage/repair state records and claim receipts pass ChunkFirewall, count toward quota, and compose correctly after the firewall', () => {
    // Actor A deals 20, actor B deals 30, actor C repairs 20 (timber on the 20-damaged state):
    // expected final durability = 1000 - 20 - 30 + 20 = 970.
    const hitA = applyArtifactDamage(base, 20, 1_000, { actorId: sA.peerId, eventId: 'dmg-a' });
    const hitB = applyArtifactDamage(base, 30, 1_000, { actorId: sB.peerId, eventId: 'dmg-b' });
    const repaired = applyArtifactRepair(hitA.artifact, 'timber', 2_000, { actorId: sC.peerId, eventId: 'rep-c' });
    expect(repaired.ok).toBe(true);
    if (!repaired.ok) return;
    expect(repaired.restored).toBe(20);

    const recA = sA.sign(toStateRecord(hitA.artifact, sA.peerId));
    const recB = sB.sign(toStateRecord(hitB.artifact, sB.peerId));
    const recC = sC.sign(toStateRecord(repaired.artifact, sC.peerId));
    // Claim receipts: C claims earlier (ts 400) than B (ts 500) → C must win regardless of wire order.
    const claimB = sB.sign(toClaimReceiptRecord(base, createOutputClaim(sB.peerId, 'out:wall_1:batch-1', 500, 'claim-b')));
    const claimC = sC.sign(toClaimReceiptRecord(base, createOutputClaim(sC.peerId, 'out:wall_1:batch-1', 400, 'claim-c')));
    for (const env of [recA, recB, recC, claimB, claimC]) {
      expect(isArtifactStateRecord(env.payload)).toBe(true);
    }

    const incoming = new Y.Doc();
    incoming.getMap('artifacts').set(base.artifactId, sA.sign(originalRecord));
    for (const env of [recB, claimB, recC, recA, claimC]) incoming.getMap('artifactStates').set(env.payload.id, env);
    const live = new Y.Doc();
    const verdict = verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(incoming));
    expect(verdict).toMatchObject({ ok: true, changed: 6 });
    // Firewall accounted every record under its envelope author: artifactStates = 5 entries (3 state + 2 claim).
    expect(live.getMap('artifactStates').size).toBe(5);

    // Compose strictly from what survived the firewall.
    const originals = [...live.getMap<SignedEnvelope<ArtifactRecord>>('artifacts').values()].map((e) => e.payload);
    const states = [...live.getMap<SignedEnvelope<ArtifactStateRecord>>('artifactStates').values()].map((e) => e.payload);
    const merged = composeArtifacts(originals, states, []);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.physics!.durability).toBe(970);
    expect(merged[0]!.stateText).toBe('standing'); // claim-only receipts never overwrite snapshots
    expect(merged[0]!.damageDeltas?.map((e) => e.eventId).sort()).toEqual(['dmg-a', 'dmg-b']);
    expect(merged[0]!.repairDeltas?.map((e) => e.eventId)).toEqual(['rep-c']);
    expect(merged[0]!.claimWinners).toEqual([
      { batchId: 'out:wall_1:batch-1', claimedBy: sC.peerId, claimId: 'claim-c', actorId: sC.peerId, ts: 400 },
    ]);
    incoming.destroy();
    live.destroy();
  });

  test('forged / malformed delta or claim records are rejected by the firewall and never reach the live doc', () => {
    const live = new Y.Doc();
    // 1) Claim receipt whose claim.actorId differs from the signing sender → author/schema rejection.
    const forgedClaim = sB.sign(toClaimReceiptRecord(base, createOutputClaim(sC.peerId, 'out:wall_1:batch-1', 400, 'claim-forged')));
    const doc1 = new Y.Doc();
    doc1.getMap('artifactStates').set(forgedClaim.payload.id, forgedClaim);
    const v1 = verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(doc1));
    expect(v1.ok).toBe(false);
    expect(['author', 'shape']).toContain(v1.reason);
    expect(live.getMap('artifactStates').size).toBe(0);

    // 2) Negative / non-numeric damage delta signed by an honest-looking author → shape rejection.
    for (const badDelta of [-1, '5' as never]) {
      const bad = sA.sign({
        ...toStateRecord(base, sA.peerId),
        damageDeltas: [{ eventId: 'e', damageDelta: badDelta, actorId: sA.peerId, ts: 1 }],
      });
      const doc = new Y.Doc();
      doc.getMap('artifactStates').set(bad.payload.id, bad);
      expect(verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(doc))).toMatchObject({ ok: false, reason: 'shape' });
      expect(live.getMap('artifactStates').size).toBe(0);
      doc.destroy();
    }
    // 3) Oversized ledger beyond the validator bound is rejected as shape.
    const tooManyDeltas = Array.from({ length: 65 }, (_, i) => ({ eventId: `e${i}`, damageDelta: 1, actorId: sA.peerId, ts: i }));
    const boom = sA.sign({ ...toStateRecord(base, sA.peerId), damageDeltas: tooManyDeltas });
    const doc3 = new Y.Doc();
    doc3.getMap('artifactStates').set(boom.payload.id, boom);
    expect(verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(doc3))).toMatchObject({ ok: false, reason: 'shape' });
    expect(live.getMap('artifactStates').size).toBe(0);
    doc1.destroy();
    doc3.destroy();
    live.destroy();
  });

  test('valid artifactStates over the soft author cap merge verbatim; read-side deterministic caps isolate authors', () => {
    expect(COLLECTION_LIMITS.artifactStates.maxPerAuthor).toBe(64);
    const live = new Y.Doc();
    const fill = new Y.Doc();
    const record = (author: PeerId, i: number): ArtifactStateRecord => ({
      id: `wall_${i}:${author.slice(0, 12)}`, artifactId: `wall_${i}`, actorPeerId: author, createdAt: 100 + i,
      stateText: 'idle', holderPeerId: author, parentKind: 'chunk_ground', parentId: '0_0', historyTail: [],
    });
    for (let i = 0; i < COLLECTION_LIMITS.artifactStates.maxPerAuthor; i += 1) {
      const rec = record(sA.peerId, i);
      fill.getMap('artifactStates').set(rec.id, sA.sign(rec));
    }
    expect(verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(fill))).toMatchObject({ ok: true, changed: 64 });

    // The 65th artifactStates entry by the same author is a claim receipt: inbound valid,
    // because soft caps are enforced at read time rather than by rejecting the partition merge.
    const claimOver = sA.sign(toClaimReceiptRecord(base, createOutputClaim(sA.peerId, 'out:wall_0:batch-1', 500, 'claim-over')));
    const overDoc = new Y.Doc();
    overDoc.getMap('artifactStates').set(claimOver.payload.id, claimOver);
    const over = verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(overDoc));
    expect(over).toMatchObject({ ok: true, changed: 1 });
    expect(live.getMap('artifactStates').size).toBe(65);

    // A different author still has headroom (quota is per author, not global starvation).
    const claimOther = sD.sign(toClaimReceiptRecord(base, createOutputClaim(sD.peerId, 'out:wall_0:batch-1', 600, 'claim-other')));
    const otherDoc = new Y.Doc();
    otherDoc.getMap('artifactStates').set(claimOther.payload.id, claimOther);
    expect(verifyChunkUpdateOnce(live, Y.encodeStateAsUpdate(otherDoc))).toMatchObject({ ok: true, changed: 1 });
    expect(live.getMap('artifactStates').size).toBe(66);
    fill.destroy();
    overDoc.destroy();
    otherDoc.destroy();
    live.destroy();
  });
});

describe('Audit 2: bounded damage aggregation stays monotonic', () => {
  test('folding old receipts into an aggregate preserves their full sum; durability never rebounds across truncation', () => {
    let current = base;
    for (let i = 0; i < 40; i += 1) {
      current = applyArtifactDamage(current, 1, 1_000 + i, { actorId: sA.peerId, eventId: `e${i}` }).artifact;
      expect(current.physics!.durability).toBe(1000 - (i + 1));
    }
    expect(current.damageDeltas!.length).toBeLessThanOrEqual(MAX_ARTIFACT_DELTA_EVENTS);
    const aggregate = current.damageDeltas!.find((e) => e.eventId.startsWith('agg:dmg:'));
    expect(aggregate).toBeTruthy();
    // The aggregate carries the folded sum, not just the surviving recent events.
    const ownSum = [...new Map(current.damageDeltas!.map((e) => [e.eventId, e])).values()]
      .reduce((sum, e) => sum + e.damageDelta, 0);
    expect(ownSum).toBe(40);
    expect(ownSum).toBeGreaterThan(MAX_ARTIFACT_DELTA_EVENTS - 1);

    // Persist through the state-record shape and compose from the original: still exactly 40 lost.
    const recAfter40 = toStateRecord(current, sA.peerId);
    expect(isArtifactStateRecord(recAfter40)).toBe(true);
    let merged = composeArtifacts([originalRecord], [recAfter40], []);
    expect(merged[0]!.physics!.durability).toBe(960);

    // Five more hits after compaction keep decreasing monotonically.
    for (let i = 40; i < 45; i += 1) {
      current = applyArtifactDamage(current, 1, 1_000 + i, { actorId: sA.peerId, eventId: `e${i}` }).artifact;
    }
    expect(current.physics!.durability).toBe(955);
    const recAfter45 = toStateRecord(current, sA.peerId);
    merged = composeArtifacts([originalRecord], [recAfter45], []);
    expect(merged[0]!.physics!.durability).toBe(955);

    // Concurrent damage from another author after compaction is unioned, never replacing the aggregate.
    const otherHit = applyArtifactDamage(base, 10, 3_000, { actorId: sB.peerId, eventId: 'dmg-b-10' });
    const recB = toStateRecord(otherHit.artifact, sB.peerId);
    merged = composeArtifacts([originalRecord], [recB, recAfter45], []);
    expect(merged[0]!.physics!.durability).toBe(945);
    // Reverse record arrival order gives the identical deterministic result.
    const mergedReverse = composeArtifacts([originalRecord], [recAfter45, recB], []);
    expect(mergedReverse[0]!.physics!.durability).toBe(945);
    expect(merged[0]!.damageDeltas!.length).toBeLessThanOrEqual(MAX_ARTIFACT_DELTA_EVENTS + 1);
  });
});

describe('Audit 3: redemption idempotency keys are durable', () => {
  const oven = (): SemanticArtifact => {
    const created = validateAndCreateArtifact({
      artifactId: 'oven_audit', name: 'Oven', catalogId: 'cooking_stove', parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 1, y: 0, z: 1 }, creatorPeerId: sA.peerId, stateText: 'fresh bread', accessRule: 'public', portable: false, now: 1,
    }, []);
    if (!created.ok) throw new Error(created.error);
    return { ...created.artifact, production: { output: { itemId: 'bread', qty: 1 }, lastBakedAt: 900, outputBatchId: 'out:oven_audit:b1' } };
  };
  const original = (a: SemanticArtifact): ArtifactRecord => ({ ...a, id: a.artifactId });

  test('a reloaded coordinator seeded with persisted keys refuses to repay a winning batch even if it sees the stale output again', () => {
    const artifact = oven();
    const batchId = claimableOutputOf(artifact, 1_000)!.batchId;
    const composed = composeArtifacts(
      [original(artifact)],
      [toClaimReceiptRecord(artifact, createOutputClaim(sA.peerId, batchId, 1_000, 'claim-a'))],
      [],
    )[0]!;
    const persisted: string[] = [];
    const makeNode = (initial: string[], ledger: string[], onRedeemed?: (id: string) => void) => {
      const node = { inventory: emptyInventory() as ActorInventory, redemptions: 0 };
      const coordinator = createOutputClaimCoordinator({
        selfActorId: sA.peerId,
        hasPeers: () => false,
        now: () => 1_100,
        setTimer: () => 0,
        clearTimer: () => {},
        initialRedeemed: initial,
        onRedeemed: (id) => { ledger.push(id); onRedeemed?.(id); },
        onRedeem: (snap, id) => {
          const result = applyArtifactAction(snap, node.inventory, 'take_output', 1_100, { actorPeerId: sA.peerId, batchId: id });
          if (!result.ok || !result.changed) return false;
          node.inventory = result.inventory;
          node.redemptions += 1;
          return true;
        },
      });
      return { node, coordinator };
    };

    const first = makeNode([], persisted);
    expect(first.coordinator.observe(composed)).toBe(true);
    expect(countItemInInventory(first.node.inventory, 'bread')).toBe(1);
    expect(first.node.redemptions).toBe(1);
    expect(persisted).toEqual([batchId]);
    // Repeated observation in the same session is also idempotent.
    expect(first.coordinator.observe(composed)).toBe(false);
    expect(first.node.redemptions).toBe(1);

    // Simulated page reload / Daemon restart: the stale snapshot STILL shows the output and A as winner,
    // but the restored idempotency key blocks the second grant.
    const second = makeNode(persisted, persisted);
    expect(second.coordinator.observe(composed)).toBe(false);
    expect(second.node.redemptions).toBe(0);
    expect(countItemInInventory(second.node.inventory, 'bread')).toBe(0);
    // Explicit markRedeemed persists as well (used by callers that redeemed before re-registering).
    second.coordinator.markRedeemed('manual-batch');
    expect(second.coordinator.isRedeemed('manual-batch')).toBe(true);
    expect(persisted).toEqual([batchId, 'manual-batch']);
  });

  test('browser and Daemon pass durable redemption keys into the coordinator', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain('tabtown-v2-output-redeemed:');
    expect(town).toContain('initialRedeemed: [...redeemedOutputBatches]');
    expect(town).toContain('onRedeemed: (batchId) => {');
    expect(town).toContain('saveRedeemedOutputs(redeemedOutputBatches)');
    expect(town).toContain('localStorage.getItem(OUTPUT_REDEEMED_KEY)');
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(daemon).toContain("opts.storage.get<string[]>('state:outputRedeemed')");
    expect(daemon).toContain("opts.storage.set('state:outputRedeemed'");
    expect(daemon).toContain('initialRedeemed: [...redeemedOutputBatches]');
    expect(daemon).toContain('onRedeemed: (batchId) => {');
  });

  test('Daemon writes the redeemed batch id to state:outputRedeemed after a real take_output', async () => {
    const secretKeyHex = generateSecretKeyHex();
    const signer = createSigner(secretKeyHex);
    const storage = createMemoryStorage();
    await storage.set('state:citizen', {
      inventory: inventoryFromPackSlots([{ slotIndex: 0, itemId: 'flour', qty: 1 }]),
      pos: { x: 0, y: 0, z: 0 }, chunkKey: '0_0',
    });
    const daemon = await createDaemonCitizen({
      secretKeyHex, displayName: 'AuditBaker', chunks: ['0_0'], storage,
      transport: createLoopbackBus().connect(signer.peerId), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await daemon.start();
    try {
      const created = await daemon.callTool('create_artifact', {
        name: 'Oven', parentKind: 'chunk_ground', parentId: '0_0', stateText: 'idle',
        accessRule: 'public', catalogId: 'cooking_stove',
      });
      const artifactId = (created.data as { artifactId: string }).artifactId;
      expect((await daemon.callTool('artifact_action', { artifactId, action: 'bake_bread' })).ok).toBe(true);
      const taken = await daemon.callTool('artifact_action', { artifactId, action: 'take_output' });
      expect(taken.ok).toBe(true);
      const batchId = (taken.data as { batchId: string }).batchId;
      await vi.waitFor(async () => {
        const stored = await storage.get<string[]>('state:outputRedeemed');
        expect(stored).toContain(batchId);
      });
      const stored = (await storage.get<string[]>('state:outputRedeemed'))!;
      expect(stored.filter((id) => id === batchId)).toHaveLength(1);
    } finally {
      await daemon.stop();
    }
  }, 20_000);
});

describe('Audit 5: interaction reach is unified at interactionRadius ?? 2.8m', () => {
  const peers = () => useTownStore.getState().props;
  const makeAt = (artifactId: string, z: number, over: Partial<SemanticArtifact> = {}): SemanticArtifact => {
    const created = validateAndCreateArtifact({
      artifactId, name: 'Audit Lamp', propKind: 'lamp', parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 20, y: 0, z: 20 + z }, creatorPeerId: sA.peerId, stateText: 'idle', accessRule: 'public', portable: false, now: Date.now(),
    }, []);
    if (!created.ok) throw new Error(created.error);
    return { ...created.artifact, ...over };
  };
  const self = {
    id: `${sA.peerId}:self`, ownerPeerId: sA.peerId, kind: 'human', pos: { x: 20, y: 0, z: 20 }, pose: 'stand', rotY: 0,
  } as unknown as ActorRuntime;
  const keeper = { decayingNear: () => null } as never;

  test('findNearby only advertises artifacts inside resolveInteractionRadius (default 2.8, custom honored)', () => {
    expect(peers()).toEqual([]);
    useTownStore.setState({ artifacts: [makeAt('lamp_default', 3.2)], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper).nearby).not.toBe('artifact');

    useTownStore.setState({ artifacts: [makeAt('lamp_default_ok', 2.7)], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper)).toMatchObject({ nearby: 'artifact', nearbyId: 'lamp_default_ok' });

    // Explicit interactionRadius widens the prompt exactly like the command validator.
    useTownStore.setState({ artifacts: [makeAt('lamp_wide', 4.5, { interactionRadius: 5 })], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper)).toMatchObject({ nearby: 'artifact', nearbyId: 'lamp_wide' });
    useTownStore.setState({ artifacts: [makeAt('lamp_wide_too_far', 5.4, { interactionRadius: 5 })], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper).nearby).not.toBe('artifact');

    // Media stations (gramophone) use the same per-artifact radius instead of the old hard-coded 4m.
    const gramophone = (id: string, z: number, extra: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
      ...makeAt(id, z, extra),
      propKind: 'gramophone', catalogId: 'gramophone',
      station: { kind: 'gramophone', gramophone: { disc: null, playing: false, startedAt: null, durationSec: 0, loop: true } },
    });
    useTownStore.setState({ artifacts: [gramophone('gram_default', 3.2)], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper).nearby).not.toBe('artifact');
    useTownStore.setState({ artifacts: [gramophone('gram_wide', 3.2, { interactionRadius: 4 })], inventory: emptyInventory() });
    expect(findNearby(self, '0_0', keeper)).toMatchObject({ nearby: 'artifact', nearbyId: 'gram_wide' });
  });

  test('2.5D target resolution and 3D crosshair targeting use resolveInteractionRadius too', () => {
    const far = makeAt('lamp_target_far', 3.2);
    expect(resolveNearestArtifactTarget({ playerPos: { x: 20, z: 20 }, artifacts: [far], activeHauls: [] })).toBeNull();
    expect(resolveNearestArtifactTarget({
      playerPos: { x: 20, z: 20 }, artifacts: [makeAt('lamp_target_wide', 3.2, { interactionRadius: 4 })], activeHauls: [],
    })?.artifactId).toBe('lamp_target_wide');
    expect(resolveNearestArtifactTarget({ playerPos: { x: 20, z: 20 }, artifacts: [makeAt('lamp_target_ok', 2.7)], activeHauls: [] })?.artifactId)
      .toBe('lamp_target_ok');

    const ray = { origin: { x: 20, y: 1.5, z: 20 }, direction: { x: 0, y: 0, z: 1 } };
    const crosshair = (artifacts: SemanticArtifact[]) => resolveCrosshairTarget({
      ray, playerPos: { x: 20, y: 1.5, z: 20 }, artifacts, actors: [], crops: [], animals: [],
    });
    expect(crosshair([makeAt('lamp_cross_far', 3.2)])).toBeNull();
    expect(crosshair([makeAt('lamp_cross_wide', 3.2, { interactionRadius: 4 })])).toMatchObject({ kind: 'artifact', id: 'lamp_cross_wide' });
    expect(crosshair([makeAt('lamp_cross_ok', 2.7)])).toMatchObject({ kind: 'artifact', id: 'lamp_cross_ok' });
  });

  test('source guards: no legacy 4m or 2.6m artifact reach remains in the prompt/execution path', () => {
    const proximity = read('src/app/proximity.ts');
    expect(proximity).not.toContain('ARTIFACT_REACH_M');
    expect(proximity).toContain('resolveInteractionRadius(a)');
    const crosshair = read('src/world/crosshairTarget.ts');
    expect(crosshair).toContain('resolveInteractionRadius(a)');
    expect(crosshair).not.toContain('maxReach + r * 0.5');
    const direct = read('src/world/directActions.ts');
    expect(direct).toContain('resolveInteractionRadius(artifact)');
    const town = read('src/app/townClient.ts');
    expect(town).toContain('resolveInteractionRadius(a)');
    expect(town.match(/> 2\.6\) return t\('再走近一点'\)/g) ?? []).toHaveLength(0);
    const daemon = read('packages/daemon/src/daemon.ts');
    expect(daemon).not.toContain('artifactDistance(found, peerId) > 2.6');
  });
});
