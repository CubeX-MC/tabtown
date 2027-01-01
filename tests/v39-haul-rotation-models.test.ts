import * as THREE from 'three';
import { afterEach, describe, expect, test } from 'vitest';
import {
  resolveArtifactCollider,
  resolveCircleCollisions,
  type PlacedCollider,
} from '../packages/core/src/protocol/collision';
import { defaultVitals } from '../packages/core/src/protocol/vitals';
import {
  angleDegrees,
  applyHaulRotation,
  checkHaulPlacementBlocked,
  clampHaulOffset,
  evaluateSession,
  HAUL_OFFSET_STEP_M,
  HAUL_ROT_FINE_RAD,
  HAUL_ROT_STEP_RAD,
  haulOffsetRange,
  lerpAngle,
  normalizeAngleRad,
  nudgeHaulOffset,
  resolveRotatedAgainstBuildings,
  snapHaulCardinal,
  stepHaulRotation,
  type HaulSession,
} from '../src/app/haulRuntime';
import { seatNear, seatSpotsForArtifact, standUpPositionForSeat } from '../src/app/seats';
import { createActor } from '../src/state/actors';
import { patchTown } from '../src/state/useTownStore';
import type { SemanticArtifact } from '../src/types/protocol';
import { createAnimalModelLibrary, totalAnimalTriangles } from '../src/world/animalModels';
import {
  buildArchiveDeskModel,
  buildBookModel,
  buildBookshelfModel,
  buildCatalogHeroModel,
  buildCookingStoveModel,
  buildDiscModel,
  buildEaselModel,
  buildEspressoMachineModel,
  buildFloppyModel,
  buildGramophoneModel,
  buildLecternModel,
  buildPianoModel,
  buildStorageChestModel,
  buildTableModel,
  buildVinylPlatterGeo,
  buildWorkbenchModel,
  buildBallotBoxModel,
  buildCampfireModel,
  buildChairModel,
  buildStoolModel,
  hasCatalogHeroModel,
} from '../src/world/artifactModels';
import { createCropBedLibrary } from '../src/world/cropModels';
import { buildFrontChevronGeo, buildHaulPreviewGeos, disposeHaulPreviewGeos } from '../src/world/haulPreviewGeometry';
import {
  bellTowerParts,
  boardParts,
  fountainParts,
  mergeLandmarkGlow,
  mergeLandmarkSolid,
  noteBoxParts,
  portalParts,
  stallParts,
} from '../src/world/landmarkGeometry';
import { buildPrefab } from '../src/world/prefabs';
import { buildBronzeBellGeo } from '../src/world/ResonanceBell';

const PEER = 'a'.repeat(64);
const baseArtifact = (overrides: Partial<SemanticArtifact>): SemanticArtifact => ({
  artifactId: 'art_1',
  name: 'Art',
  parentKind: 'chunk_ground',
  parentId: '0_0',
  pos: { x: 0, y: 0, z: 0 },
  creatorPeerId: PEER,
  holderPeerId: PEER,
  stateText: 'idle',
  accessRule: 'public',
  portable: false,
  createdAt: 0,
  lastMutatedAt: 0,
  lastWitnessedAt: 0,
  recentWitnesses: [],
  historyTail: [],
  ...overrides,
});

const baseSession = (overrides: Partial<HaulSession> = {}): HaulSession => ({
  artifactId: 'bench_1',
  leaderId: PEER,
  helperIds: [],
  x: 0,
  z: 0,
  rot: 0,
  strain01: 0.2,
  speedMultiplier: 0.85,
  canMove: true,
  totalForce: 120,
  loadRatio: 0.3,
  massKg: 38,
  hungerDrainPerMin: 3,
  haulLease: { sessionId: 'test-haul', leaderId: PEER, expiresAt: Number.MAX_SAFE_INTEGER },
  ...overrides,
});

const triCount = (geo: THREE.BufferGeometry): number => {
  const pos = geo.getAttribute('position');
  if (!pos) return 0;
  return geo.index ? geo.index.count / 3 : pos.count / 3;
};

const assertValidVertexColoredGeo = (geo: THREE.BufferGeometry, label: string, maxTris: number) => {
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  expect(pos, `${label} missing position`).toBeTruthy();
  expect(col, `${label} missing color`).toBeTruthy();
  expect(pos.count, `${label} empty geometry`).toBeGreaterThan(0);
  expect(col.count, `${label} color count mismatch`).toBe(pos.count);
  for (let i = 0; i < pos.array.length; i += 1) {
    expect(Number.isFinite(pos.array[i] as number), `${label} non-finite vertex`).toBe(true);
  }
  const tris = triCount(geo);
  expect(tris, `${label} tris=${tris} > ${maxTris}`).toBeLessThanOrEqual(maxTris);
};

afterEach(() => {
  patchTown({ artifacts: [], props: [] });
});

describe('v3.9 haul rotation, orientation & precision offset math', () => {
  test('supports Q/R ±45°, Shift+Q/R ±15°, F 90° cardinal snap, and angle wrapping/lerp', () => {
    expect(stepHaulRotation(0, HAUL_ROT_STEP_RAD)).toBeCloseTo(Math.PI / 4, 6);
    expect(stepHaulRotation(0, -HAUL_ROT_STEP_RAD)).toBeCloseTo(-Math.PI / 4, 6);
    expect(stepHaulRotation(0, HAUL_ROT_FINE_RAD)).toBeCloseTo(Math.PI / 12, 6);
    expect(stepHaulRotation(0, -HAUL_ROT_FINE_RAD)).toBeCloseTo(-Math.PI / 12, 6);
    expect(angleDegrees(Math.PI / 2)).toBe(90);
    expect(angleDegrees(-Math.PI / 2)).toBe(270);
    expect(angleDegrees(Math.PI * 2)).toBe(0);
    expect(normalizeAngleRad(Math.PI * 3)).toBeCloseTo(Math.PI, 6);
    expect(snapHaulCardinal(0.35)).toBeCloseTo(0, 6);
    expect(snapHaulCardinal(1.3)).toBeCloseTo(Math.PI / 2, 6);
    expect(snapHaulCardinal(2.9)).toBeCloseTo(Math.PI, 6);
    expect(snapHaulCardinal(-1.2)).toBeCloseTo(-Math.PI / 2, 6);
    // Shortest-arc lerp crosses +-PI without spinning the long way around
    const mid = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(0.05);
  });

  test('clamps ArrowUp/ArrowDown hold offset within safe footprint range', () => {
    const [min, max] = haulOffsetRange(0.9);
    expect(min).toBeCloseTo(1.45, 5);
    expect(max).toBeCloseTo(2.75, 5);
    expect(clampHaulOffset(0.1, 0.9)).toBeCloseTo(min, 5);
    expect(clampHaulOffset(10, 0.9)).toBeCloseTo(max, 5);
    expect(nudgeHaulOffset(min, HAUL_OFFSET_STEP_M, 0.9)).toBeCloseTo(min + 0.6, 5);
    expect(nudgeHaulOffset(min, -HAUL_OFFSET_STEP_M, 0.9)).toBeCloseTo(min, 5);
    expect(nudgeHaulOffset(max, HAUL_OFFSET_STEP_M, 0.9)).toBeCloseTo(max, 5);
  });

  test('blocks rotation when canMove === false and records strain wobble cue', () => {
    const hall = baseArtifact({
      artifactId: 'bldg_hall',
      buildingKind: 'town_hall',
      physics: { massKg: 35_000, durability: 8000, maxDurability: 8000, hardness: 3.8, footprintRadiusM: 6 },
    });
    const evaluated = evaluateSession(hall, baseSession({ artifactId: hall.artifactId, rot: 0.25 }), [
      { peerId: PEER, vitals: defaultVitals(1), x: 1, z: 0 },
    ], 0, 0);
    expect(evaluated.canMove).toBe(false);

    const blocked = applyHaulRotation(evaluated, Math.PI / 2, 1000);
    expect(blocked.blocked).toBe(true);
    expect(blocked.session.rot).toBeCloseTo(0.25, 6);
    expect(blocked.session.strainWobbleUntil).toBeGreaterThan(1000);

    const movable = applyHaulRotation(baseSession({ canMove: true, rot: 0 }), Math.PI / 2, 1000);
    expect(movable.blocked).toBe(false);
    expect(movable.session.rot).toBeCloseTo(Math.PI / 2, 6);
  });

  test('detects and pushes out rotated OBB corners against solid building walls', () => {
    const building = baseArtifact({
      artifactId: 'bldg_1',
      buildingKind: 'house',
      pos: { x: 0, y: 0, z: -4 },
      rot: 0,
      physics: { massKg: 9000, durability: 3000, maxDurability: 3000, hardness: 3.8, footprintRadiusM: 3.0 },
    });
    const bench = baseArtifact({ artifactId: 'bench_1', propKind: 'bench', pos: { x: 0, y: 0, z: -0.9 } });
    // P1-22: houses collide via wall panels, and the front doorway (|x| < 1) stays open so furniture can go inside.
    // At x=1.8 the bench faces a solid front wall panel (centred z = -4 + 2.33 = -1.67, thickness 0.26).
    expect(checkHaulPlacementBlocked(bench, 1.8, -0.55, 0, [building, bench])).toBe(false);
    // Rotated 90° the bench's halfD=0.95 becomes its Z extent, so it now reaches the wall.
    expect(checkHaulPlacementBlocked(bench, 1.8, -0.55, Math.PI / 2, [building, bench])).toBe(true);
    const pushed = resolveRotatedAgainstBuildings(bench, 1.8, -0.55, Math.PI / 2, [building, bench]);
    expect(pushed.hit).toBe(true);
    expect(pushed.z).toBeGreaterThan(-0.55);
    // In front of the doorway (x=0) the same rotated bench is not blocked by the wall panels.
    expect(checkHaulPlacementBlocked(bench, 0, -0.55, Math.PI / 2, [building, bench])).toBe(false);
  });

  test('swaps blocked collision axis cleanly when bench or piano rotates 90°', () => {
    const piano0 = baseArtifact({ artifactId: 'p0', catalogId: 'upright_piano', rot: 0 });
    const piano90 = baseArtifact({ artifactId: 'p90', catalogId: 'upright_piano', rot: Math.PI / 2 });
    const list0: PlacedCollider[] = [{ artifactId: 'p0', x: 0, z: 0, rot: 0, collider: resolveArtifactCollider(piano0) }];
    const list90: PlacedCollider[] = [{ artifactId: 'p90', x: 0, z: 0, rot: Math.PI / 2, collider: resolveArtifactCollider(piano90) }];

    // Point (1.0, 0) hits piano along X when rot=0 (halfW=0.82 + r=0.45), but clears X when rot=90 (halfD=0.4 + 0.45 = 0.85)
    expect(resolveCircleCollisions(1.0, 0, 0.45, list0).hitIds).toEqual(['p0']);
    expect(resolveCircleCollisions(1.0, 0, 0.45, list90).hitIds).toEqual([]);
    // Point (0, 1.0) clears Z when rot=0, but hits Z when rot=90!
    expect(resolveCircleCollisions(0, 1.0, 0.45, list0).hitIds).toEqual([]);
    expect(resolveCircleCollisions(0, 1.0, 0.45, list90).hitIds).toEqual(['p90']);
  });
});

describe('v3.9 seat facing sync & haul preview geometry', () => {
  test('rotates bench/chair seat positions, sit yaw, and front stand-up coordinates dynamically', () => {
    const bench90 = baseArtifact({ artifactId: 'b90', propKind: 'bench', pos: { x: 5, y: 0, z: 5 }, rot: Math.PI / 2 });
    const seats90 = seatSpotsForArtifact(bench90);
    expect(seats90).toHaveLength(2);
    expect(seats90[0]!.rotY).toBeCloseTo(Math.PI / 2, 6);
    expect(seats90[0]!.x).toBeCloseTo(5, 5);
    expect(seats90[0]!.z).toBeCloseTo(5.42, 5);
    const front90 = standUpPositionForSeat(seats90[0]!);
    expect(front90.x).toBeCloseTo(5.7, 5);
    expect(front90.z).toBeCloseTo(5.42, 5);

    const bench180 = baseArtifact({ artifactId: 'b180', propKind: 'bench', pos: { x: 2, y: 0, z: 2 }, rot: Math.PI });
    const seats180 = seatSpotsForArtifact(bench180);
    expect(seats180[0]!.rotY).toBeCloseTo(Math.PI, 6);
    const front180 = standUpPositionForSeat(seats180[0]!);
    expect(front180.x).toBeCloseTo(seats180[0]!.x, 5);
    expect(front180.z).toBeCloseTo(1.3, 5);

    const chair = baseArtifact({ artifactId: 'c1', propKind: 'chair', pos: { x: 0, y: 0, z: 0 }, rot: Math.PI / 2 });
    expect(seatSpotsForArtifact(chair)).toHaveLength(1);
    expect(seatSpotsForArtifact({ ...chair, dismantled: true })).toHaveLength(0);

    patchTown({ artifacts: [bench90], props: [] });
    const actor = createActor({ id: 'u1', ownerPeerId: PEER, kind: 'human', name: 'U', avatarSeed: 1, pos: { x: 5.2, y: 0, z: 5.4 } }, true);
    const found = seatNear(actor);
    expect(found?.artifactId).toBe('b90');
    expect(found?.rotY).toBeCloseTo(Math.PI / 2, 6);
  });

  test('builds haul preview geometries for OBB, circle, multi, and non-solid +Z arrow', () => {
    const samples = [
      baseArtifact({ artifactId: 'b', propKind: 'bench' }),
      baseArtifact({ artifactId: 'f', propKind: 'fountain' }),
      baseArtifact({ artifactId: 'p', propKind: 'portal_arch' }),
      baseArtifact({ artifactId: 'r', portable: true, physics: { massKg: 1, durability: 10, maxDurability: 10, hardness: 1, footprintRadiusM: 0.4 } }),
    ];
    for (const art of samples) {
      const geos = buildHaulPreviewGeos(art);
      expect(geos.outline.getAttribute('position').count).toBeGreaterThan(0);
      expect(geos.fill.getAttribute('position').count).toBeGreaterThan(0);
      expect(geos.arrow.getAttribute('position').count).toBeGreaterThan(0);
      // Verify front chevron tip extends strictly toward +Z
      const arrPos = geos.arrow.getAttribute('position');
      let maxZ = -Infinity;
      for (let i = 0; i < arrPos.count; i += 1) maxZ = Math.max(maxZ, arrPos.getZ(i));
      expect(maxZ).toBeGreaterThan(geos.frontOffsetM);
      disposeHaulPreviewGeos(geos);
    }
    const chevron = buildFrontChevronGeo(0.5);
    expect(chevron.getAttribute('position').count).toBe(9);
    chevron.dispose();
  });
});

describe('v3.9 handcrafted low-poly procedural models & triangle hygiene', () => {
  test('all articulated animal species build valid vertex-colored geometries and dispose cleanly', () => {
    const lib = createAnimalModelLibrary();
    const cases: Array<['chicken' | 'sheep' | 'rabbit' | 'boar', boolean]> = [
      ['chicken', true],
      ['sheep', true],
      ['sheep', false],
      ['rabbit', true],
      ['boar', true],
    ];
    for (const [species, wool] of cases) {
      const model = lib.get(species, wool);
      assertValidVertexColoredGeo(model.body, `${species}:body`, 380);
      assertValidVertexColoredGeo(model.head, `${species}:head`, 380);
      assertValidVertexColoredGeo(model.tail, `${species}:tail`, 120);
      model.legs.forEach((leg, i) => assertValidVertexColoredGeo(leg, `${species}:leg${i}`, 120));
      if (model.earL) assertValidVertexColoredGeo(model.earL, `${species}:earL`, 120);
      if (model.earR) assertValidVertexColoredGeo(model.earR, `${species}:earR`, 120);
      expect(totalAnimalTriangles(model), `${species} total tris`).toBeLessThanOrEqual(700);
    }
    // Sheared sheep should be visibly slimmer / fewer lobes than full wool sheep
    expect(triCount(lib.get('sheep', false).body)).toBeLessThan(triCount(lib.get('sheep', true).body));
    lib.dispose();
  });

  test('all 4 crop stages across 3 crop types and dry/wet garden beds are valid', () => {
    const lib = createCropBedLibrary();
    assertValidVertexColoredGeo(lib.dryBed, 'dryBed', 200);
    assertValidVertexColoredGeo(lib.wetBed, 'wetBed', 200);
    for (const cropType of ['wheat', 'herb', 'berry'] as const) {
      let prevTris = 0;
      for (const stage of [0, 1, 2, 3] as const) {
        const geo = lib.stageGeo(cropType, stage);
        assertValidVertexColoredGeo(geo, `${cropType}:s${stage}`, 600);
        if (stage > 0) expect(triCount(geo)).toBeGreaterThanOrEqual(prevTris);
        prevTris = triCount(geo);
      }
    }
    lib.dispose();
  });

  test('hero furniture, stations, relics, prefabs, and landmarks build valid meshes within budget', () => {
    const models = [
      ['gramophone', buildGramophoneModel()],
      ['piano', buildPianoModel()],
      ['bookshelf_0', buildBookshelfModel(0)],
      ['bookshelf_3', buildBookshelfModel(3)],
      ['bookshelf_6', buildBookshelfModel(6)],
      ['lectern_empty', buildLecternModel(null, '#f5edd9')],
      ['lectern_full', buildLecternModel('#9b4d3f', '#f5edd9')],
      ['archive_desk', buildArchiveDeskModel()],
      ['book', buildBookModel('#9b4d3f', '#f5edd9')],
      ['disc', buildDiscModel('#e0a43b')],
      ['floppy', buildFloppyModel('#456b8c')],
      ['cooking_stove', buildCookingStoveModel()],
      ['craft_workbench', buildWorkbenchModel()],
      ['espresso_machine', buildEspressoMachineModel()],
      ['painting_easel', buildEaselModel()],
      ['ballot_box', buildBallotBoxModel()],
      ['campfire_hearth', buildCampfireModel()],
      ['party_table', buildTableModel()],
      ['storage_chest', buildStorageChestModel()],
      ['chair', buildChairModel()],
      ['stool', buildStoolModel()],
    ] as const;

    for (const [label, m] of models) {
      assertValidVertexColoredGeo(m.solid, `${label}:solid`, 650);
      if (m.brass) assertValidVertexColoredGeo(m.brass, `${label}:brass`, 350);
      m.dispose();
    }

    const platter = buildVinylPlatterGeo('#d08b3a');
    assertValidVertexColoredGeo(platter, 'vinyl_platter', 300);
    platter.dispose();

    expect(hasCatalogHeroModel('upright_piano')).toBe(true);
    expect(hasCatalogHeroModel('unknown_custom')).toBe(false);
    expect(buildCatalogHeroModel('unknown_custom')).toBeNull();
    const heroLookup = buildCatalogHeroModel('upright_piano');
    expect(heroLookup).not.toBeNull();
    heroLookup?.dispose();

    // Prefabs
    for (const prefab of ['bench', 'lamp', 'stall'] as const) {
      const geo = buildPrefab(prefab, '#a8683f');
      assertValidVertexColoredGeo(geo, `prefab:${prefab}`, 650);
      geo.dispose();
    }

    // Landmarks + bronze bell
    const landmarks = [
      ['fountain', fountainParts()],
      ['board', boardParts()],
      ['bell_tower', bellTowerParts()],
      ['stall', stallParts()],
      ['notebox', noteBoxParts()],
      ['portal', portalParts()],
    ] as const;
    for (const [label, parts] of landmarks) {
      const solid = mergeLandmarkSolid(parts);
      assertValidVertexColoredGeo(solid, `landmark:${label}`, 950);
      solid.dispose();
      if (parts.glow.length) {
        const glow = mergeLandmarkGlow(parts);
        assertValidVertexColoredGeo(glow, `landmark_glow:${label}`, 500);
        glow.dispose();
      }
    }
    const bronzeBell = buildBronzeBellGeo();
    assertValidVertexColoredGeo(bronzeBell, 'bronze_bell', 500);
    bronzeBell.dispose();
  });
});
