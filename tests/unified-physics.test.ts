import { describe, expect, test } from 'vitest';
import {
  applyArtifactDamage,
  applyArtifactRepair,
  computeActorForce,
  computeArtifactDamage,
  computeEffectiveMass,
  computeRepairAmount,
  evaluateHaulPhysics,
  resolveArtifactPhysics,
  slottedRelicsOf,
} from '../packages/core/src/protocol/physics';
import { generateSeedTownArtifacts } from '../packages/core/src/protocol/townWorldSeeds';
import { defaultVitals } from '../packages/core/src/protocol/vitals';
import { filterHiddenArtifacts, hideArtifactLocally, unhideAllArtifacts } from '../src/state/hiddenArtifacts';
import { migrateLegacyProp } from '../src/world/worldSeeds';
import type { SemanticArtifact } from '../src/types/protocol';

const healthy = () => defaultVitals(1);
const crew = (n: number) => Array.from({ length: n }, () => ({ vitals: healthy() }));

const shelf = (): SemanticArtifact => ({
  artifactId: 'shelf',
  name: 'Bookshelf',
  catalogId: 'bookshelf',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: 'a'.repeat(64),
  holderPeerId: 'a'.repeat(64),
  stateText: 'books',
  accessRule: 'public',
  portable: false,
  createdAt: 1,
  lastMutatedAt: 1,
  lastWitnessedAt: 1,
  recentWitnesses: [],
  historyTail: [],
  station: {
    kind: 'bookshelf',
    bookshelf: {
      slots: [{
        id: 'book1', chunkKey: '0_0', x: 0, z: 0, title: 'Handbook', kind: 'text', form: 'book', ext: '.md',
        cid: 'a'.repeat(64), byteLength: 12, authorId: 'a'.repeat(64), authorName: 'A', createdAt: 1, lastTouchedAt: 1,
      }, null, null, null, null, null],
    },
  },
});

describe('unified continuous physics', () => {
  test('actor force decays with hp and hunger and is zero when downed', () => {
    const full = computeActorForce(healthy());
    expect(full).toBeCloseTo(120, 5);
    const hurt = computeActorForce({ ...healthy(), hp: 40, hunger: 50 });
    expect(hurt).toBeLessThan(full);
    expect(hurt).toBeGreaterThan(0);
    expect(computeActorForce({ ...healthy(), state: 'downed', hp: 0 })).toBe(0);
    expect(computeActorForce(healthy(), { posture: 'crouch' })).toBeCloseTo(90, 5);
  });

  test('one healthy actor moves a 15 kg chair smoothly', () => {
    const haul = evaluateHaulPhysics({ massKg: 15, participants: crew(1), surface: 'plaza', slopeTan: 0 });
    expect(haul.canMove).toBe(true);
    expect(haul.speedMultiplier).toBeGreaterThan(0.85);
  });

  test('piano is slow alone and faster with three helpers', () => {
    const alone = evaluateHaulPhysics({ massKg: 260, participants: crew(1), surface: 'plaza', slopeTan: 0 });
    const team = evaluateHaulPhysics({ massKg: 260, participants: crew(3), surface: 'plaza', slopeTan: 0 });
    expect(alone.canMove).toBe(true);
    expect(alone.speedMultiplier).toBeLessThan(0.55);
    expect(team.speedMultiplier).toBeGreaterThan(alone.speedMultiplier);
    expect(team.hungerDrainPerMin).toBeLessThan(alone.hungerDrainPerMin);
  });

  test('slope and surface change a borderline haul', () => {
    const mass = 200;
    const flat = evaluateHaulPhysics({ massKg: mass, participants: crew(1), surface: 'plaza', slopeTan: 0 });
    const uphill = evaluateHaulPhysics({ massKg: mass, participants: crew(1), surface: 'grass', slopeTan: 0.8 });
    const downhill = evaluateHaulPhysics({ massKg: mass, participants: crew(1), surface: 'road', slopeTan: -0.4 });
    expect(computeEffectiveMass(mass, 'rough', 0)).toBeGreaterThan(computeEffectiveMass(mass, 'plaza', 0));
    expect(uphill.speedMultiplier).toBeLessThan(flat.speedMultiplier);
    expect(downhill.canMove).toBe(true);
    expect(uphill.loadRatio).toBeGreaterThan(flat.loadRatio);
  });

  test('one actor cannot move a cottage, thirty-five can', () => {
    const alone = evaluateHaulPhysics({ massKg: 12_000, participants: crew(1), surface: 'plaza', slopeTan: 0 });
    expect(alone.canMove).toBe(false);
    expect(alone.speedMultiplier).toBe(0);
    expect(alone.strain01).toBe(1);
    const crowd = evaluateHaulPhysics({ massKg: 12_000, participants: crew(35), surface: 'plaza', slopeTan: 0 });
    expect(crowd.totalForce).toBeGreaterThan(crowd.effectiveMass / 3);
    expect(crowd.canMove).toBe(true);
    expect(crowd.speedMultiplier).toBeGreaterThan(0);
  });

  test('damage scales with hardness and repair restores durability', () => {
    const soft = computeArtifactDamage({ attackerVitals: healthy(), hardness: 1 });
    const hard = computeArtifactDamage({ attackerVitals: healthy(), hardness: 3.8 });
    expect(soft).toBeGreaterThan(hard);
    expect(computeArtifactDamage({ attackerVitals: { ...healthy(), state: 'downed' }, hardness: 1 })).toBe(0);
    expect(computeRepairAmount('timber', 80)).toBe(45);
    const damaged = applyArtifactDamage(shelf(), 20, 10);
    expect(damaged.artifact.physics!.durability).toBeLessThan(resolveArtifactPhysics(shelf()).maxDurability);
    const repaired = applyArtifactRepair(damaged.artifact, 'timber', 20);
    expect(repaired.ok).toBe(true);
    if (repaired.ok) expect(repaired.artifact.lastMutatedAt).toBe(20);
  });

  test('destroying a bookshelf ejects slotted relics', () => {
    const broken = applyArtifactDamage(shelf(), 10_000, 30);
    expect(broken.destroyed).toBe(true);
    expect(broken.ejected[0]?.cid).toBe('a'.repeat(64));
    expect(slottedRelicsOf(shelf())).toHaveLength(1);
  });

  test('legacy props migrate and hidden artifacts stay local', () => {
    const migrated = migrateLegacyProp({
      id: 'bench9', prefabId: 'bench', pos: { x: 1, y: 0, z: 2 }, rotY: 0, colorHex: '#fff',
      creatorPeerId: 'b'.repeat(64), createdAt: 5,
    }, '0_0');
    expect(migrated.artifactId).toBe('prop_bench9');
    expect(migrated.physics?.massKg).toBeGreaterThan(5);
    unhideAllArtifacts();
    hideArtifactLocally('secret');
    expect(filterHiddenArtifacts([{ artifactId: 'secret' }, { artifactId: 'seen' }]).map((a) => a.artifactId)).toEqual(['seen']);
    unhideAllArtifacts();
  });

  test('starter town seeds include buildings and benches with continuous mass', () => {
    const seeds = generateSeedTownArtifacts('0_0');
    const hall = seeds.find((a) => a.buildingKind === 'town_hall');
    const bench = seeds.find((a) => a.artifactId === 'world_0_0_bench_1');
    const pianoSeed = seeds.find((a) => a.catalogId === 'bookshelf');
    expect(hall?.physics?.massKg).toBeGreaterThan(10_000);
    expect(bench?.physics?.durability).toBeGreaterThan(0);
    expect(pianoSeed?.station?.kind).toBe('bookshelf');
  });
});
