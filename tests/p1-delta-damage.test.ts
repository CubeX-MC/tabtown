import { describe, expect, test } from 'vitest';
import {
  applyArtifactDamage,
  applyArtifactRepair,
  composeArtifactDurability,
  MAX_ARTIFACT_DELTA_EVENTS,
  resolveArtifactPhysics,
} from '../packages/core/src/protocol/physics';
import {
  composeArtifacts,
  isArtifactStateRecord,
  toStateRecord,
} from '../packages/core/src/protocol/artifactSync';
import type { SemanticArtifact } from '../packages/core/src/protocol/v2_1';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const building = (): SemanticArtifact => ({
  artifactId: 'stone_hall',
  name: 'Stone Hall',
  catalogId: 'hall',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: A,
  holderPeerId: A,
  stateText: 'standing',
  accessRule: 'public',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 1,
  lastWitnessedAt: 1,
  recentWitnesses: [],
  historyTail: [],
  physics: { massKg: 100, durability: 1000, maxDurability: 1000, hardness: 1, footprintRadiusM: 4 },
});
const base = building();
const original = { ...base, id: base.artifactId };

describe('P1.1 Delta-Record durability', () => {
  test('two peers concurrently deal 20 and 30 damage: merged durability loss is exactly 50', () => {
    const max = resolveArtifactPhysics(base).maxDurability;
    const hitA = applyArtifactDamage(base, 20, 1_000, { actorId: A, eventId: 'dmg-a' });
    const hitB = applyArtifactDamage(base, 30, 1_000, { actorId: B, eventId: 'dmg-b' });
    expect(hitA.artifact.damageDeltas).toHaveLength(1);
    expect(hitA.artifact.damageDeltas![0]).toMatchObject({ eventId: 'dmg-a', damageDelta: 20, actorId: A, ts: 1_000 });
    // Absolute durability is never written as the mutation: the record carries a delta.
    expect(hitA.artifact.physics!.durability).toBe(max - 20);

    const recordA = toStateRecord(hitA.artifact, A);
    const recordB = toStateRecord(hitB.artifact, B);
    expect(isArtifactStateRecord(recordA)).toBe(true);
    expect(isArtifactStateRecord(recordB)).toBe(true);
    // Only the author's own receipts travel in that author's state record.
    expect(recordA.damageDeltas?.map((e) => e.eventId)).toEqual(['dmg-a']);
    expect(recordB.damageDeltas?.map((e) => e.eventId)).toEqual(['dmg-b']);

    for (const order of [[recordA, recordB], [recordB, recordA]]) {
      const merged = composeArtifacts([original], order, []);
      expect(merged).toHaveLength(1);
      expect(merged[0]!.physics!.maxDurability).toBe(max);
      expect(merged[0]!.physics!.durability).toBe(max - 50);
      expect(merged[0]!.dismantled).toBeUndefined();
      expect(merged[0]!.damageDeltas?.map((e) => e.eventId).sort()).toEqual(['dmg-a', 'dmg-b']);
    }
  });

  test('the same eventId replayed by another record is counted once', () => {
    const hit = applyArtifactDamage(base, 25, 1_000, { actorId: A, eventId: 'same-event' });
    const record = toStateRecord(hit.artifact, A);
    // A malicious / duplicated record that copies the receipt from another author is deduped by eventId.
    const forgedCopy = { ...record, id: `${base.artifactId}:${B.slice(0, 12)}`, actorPeerId: B };
    const merged = composeArtifacts([original], [record, forgedCopy], []);
    expect(merged[0]!.physics!.durability).toBe(resolveArtifactPhysics(base).maxDurability - 25);
  });

  test('repair receipts are symmetric and offset damage without exceeding max durability', () => {
    const damaged = applyArtifactDamage(base, 60, 1_000, { actorId: A, eventId: 'dmg-1' });
    const repaired = applyArtifactRepair(damaged.artifact, 'timber', 2_000, { actorId: A, eventId: 'rep-1' });
    expect(repaired.ok).toBe(true);
    if (!repaired.ok) return;
    expect(repaired.restored).toBe(45);
    expect(repaired.artifact.repairDeltas?.[0]).toMatchObject({ eventId: 'rep-1', repairDelta: 45, actorId: A });
    const merged = composeArtifacts([original], [toStateRecord(repaired.artifact, A)], []);
    expect(merged[0]!.physics!.durability).toBe(1000 - 60 + 45);
    // Repair receipts are capped at creation time: an undamaged artifact cannot be repaired further.
    expect(applyArtifactRepair(base, 'stone', 1)).toEqual({ ok: false, error: 'already_repaired' });
    expect(composeArtifactDurability(1000, [{ eventId: 'd', damageDelta: 30, actorId: A, ts: 1 }], [{ eventId: 'r', repairDelta: 100, actorId: A, ts: 2 }])).toBe(1070);
  });

  test('cross-peer damage plus repair: receipts union deterministically', () => {
    const hitA = applyArtifactDamage(base, 20, 1_000, { actorId: A, eventId: 'dmg-a' });
    const hitB = applyArtifactDamage(base, 30, 1_000, { actorId: B, eventId: 'dmg-b' });
    const afterBoth = composeArtifacts([original], [toStateRecord(hitA.artifact, A), toStateRecord(hitB.artifact, B)], [])[0]!;
    const repaired = applyArtifactRepair(afterBoth, 'stone', 2_000, { actorId: A, eventId: 'rep-a' });
    expect(repaired.ok).toBe(true);
    if (!repaired.ok) return;
    // Only 50 durability is missing after both hits, so the 90-point stone repair is capped at 50.
    expect(repaired.restored).toBe(50);
    // A's new record contains A's own damage + repair; B's record still carries B's damage.
    const merged = composeArtifacts(
      [original],
      [toStateRecord(hitB.artifact, B), toStateRecord(repaired.artifact, A)],
      [],
    );
    expect(merged[0]!.physics!.durability).toBe(1000 - 50 + 50);
  });

  test('reaching zero durability marks the artifact dismantled and ejection hooks stay intact', () => {
    const hitA = applyArtifactDamage(base, 600, 1_000, { actorId: A, eventId: 'dmg-a' });
    const hitB = applyArtifactDamage(base, 600, 1_000, { actorId: B, eventId: 'dmg-b' });
    expect(hitA.destroyed).toBe(false);
    const merged = composeArtifacts([original], [toStateRecord(hitA.artifact, A), toStateRecord(hitB.artifact, B)], []);
    expect(merged[0]!.physics!.durability).toBe(0);
    expect(merged[0]!.dismantled).toBe(true);
  });

  test('the per-record ledger stays bounded and folds only its own oldest events', () => {
    let current = base;
    let ts = 1_000;
    for (let i = 0; i < 60; i += 1) {
      current = applyArtifactDamage(current, 1, ts, { actorId: A }).artifact;
      ts += 1;
    }
    expect(current.damageDeltas!.length).toBeLessThanOrEqual(MAX_ARTIFACT_DELTA_EVENTS);
    expect(current.damageDeltas!.some((e) => e.eventId.startsWith('agg:dmg:'))).toBe(true);
    expect(current.physics!.durability).toBe(1000 - 60);
    const record = toStateRecord(current, A);
    expect(isArtifactStateRecord(record)).toBe(true);
    const merged = composeArtifacts([original], [record], []);
    expect(merged[0]!.physics!.durability).toBe(1000 - 60);
  });

  test('ledger-only contract: pre-existing absolute durability snapshots never act as hidden damage', () => {
    const legacyDamaged: SemanticArtifact = { ...base, physics: { ...base.physics!, durability: 900 } };
    const hit = applyArtifactDamage(legacyDamaged, 20, 5_000, { actorId: A, eventId: 'dmg-new' });
    // Delta-Record durability = maxDurability - Σdamage + Σrepair; the 900 snapshot is not an anchor.
    expect(hit.artifact.damageDeltas?.map((e) => e.eventId)).toEqual(['dmg-new']);
    expect(hit.artifact.physics!.durability).toBe(980);
    // An absolute snapshot record with no ledger composes to maxDurability (no hidden legacy anchor).
    const legacyRecord = toStateRecord(base, B);
    legacyRecord.physics = { ...base.physics!, durability: 900 };
    const merged = composeArtifacts([original], [legacyRecord, toStateRecord(hit.artifact, A)], []);
    expect(merged[0]!.physics!.durability).toBe(980);
    expect(composeArtifacts([original], [legacyRecord], [])[0]!.physics!.durability).toBe(1000);
  });
});
