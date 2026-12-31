import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  COST_DOOR,
  COST_FOREIGN_OBSTACLE,
  COST_OPEN,
  COST_OWN_OBSTACLE,
  MIN_PASSAGE_CLEARANCE_M,
  checkActiveNavigationTarget,
  composeLandmarks,
  createBuiltLandmarkId,
  createChunkedNavGrid,
  createKnownLandmarkStore,
  createSigner,
  destroyLandmarkInDoc,
  generateSecretKeyHex,
  isLandmarkEligible,
  isLandmarkKindEligible,
  naturalLandmarkId,
  proposeLandmarkNameInDoc,
  readLandmarksFromDoc,
  resolveGotoTarget,
  syncLandmarkToDoc,
  validatePlacementClearance,
  type LandmarkCrdtEntry,
  type PeerId,
  type SemanticLandmark,
} from '../packages/core/src/index';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createLoopbackBus } from '../packages/daemon/src/adapters/transport';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { advance } from '../src/app/navigate';

const PEER_A = 'a'.repeat(64) as PeerId;
const PEER_B = 'b'.repeat(64) as PeerId;

const makeLandmark = (overrides: Partial<SemanticLandmark>): SemanticLandmark => ({
  id: 'lm_1',
  kind: 'pavilion',
  chunk: '0_0',
  pos: { x: 10, y: 0, z: 0 },
  source: 'built',
  canonical_name: 'Oak Pavilion',
  aliases: {},
  named_by: PEER_A,
  named_at: 100,
  status: 'active',
  updated_at: 100,
  ...overrides,
});

describe('SemanticLandmark CRDT merge, deterministic natural IDs & salience gate', () => {
  test('generates deterministic natural landmark IDs from worldSeed + quantized coords', () => {
    const id1 = naturalLandmarkId(20260101, 12.12, -8.24, 'elder_tree');
    const id2 = naturalLandmarkId(20260101, 11.98, -8.1, 'elder_tree');
    const idOther = naturalLandmarkId(20260101, 20.0, -8.1, 'elder_tree');
    const idOtherSeed = naturalLandmarkId(999, 12.0, -8.0, 'elder_tree');
    expect(id1).toMatch(/^nat_[0-9a-f]{16}$/);
    expect(id1).toBe(id2);
    expect(id1).not.toBe(idOther);
    expect(id1).not.toBe(idOtherSeed);
    expect(createBuiltLandmarkId()).toMatch(/^lm_/);
  });

  test('enforces salience gate: buildings/stations enter, fences/lamps/cube_blocks stay out', () => {
    expect(isLandmarkKindEligible('library')).toBe(true);
    expect(isLandmarkKindEligible('gramophone')).toBe(true);
    expect(isLandmarkKindEligible('elder_tree')).toBe(true);
    expect(isLandmarkKindEligible('fence')).toBe(false);
    expect(isLandmarkKindEligible('cube_block')).toBe(false);
    expect(isLandmarkKindEligible('lamp')).toBe(false);
    expect(isLandmarkKindEligible('bench')).toBe(false);
    expect(isLandmarkEligible({
      parentKind: 'chunk_ground',
      buildingKind: 'cafe',
      portable: false,
    })).toBe(true);
    expect(isLandmarkEligible({
      parentKind: 'chunk_ground',
      propKind: 'fence',
      portable: false,
    })).toBe(false);
  });

  test('merges concurrent naming across two Y.Docs deterministically and preserves aliases', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const id = naturalLandmarkId(20260101, 18.0, 22.0, 'elder_tree');
    const base: LandmarkCrdtEntry = {
      entryKind: 'base',
      id,
      landmarkId: id,
      kind: 'elder_tree',
      chunk: '0_0',
      pos: { x: 18, y: 0, z: 22 },
      source: 'natural',
      createdAt: 1000,
    };

    // Both docs discover the same natural landmark independently and propose different names concurrently.
    syncLandmarkToDoc(docA, base);
    syncLandmarkToDoc(docB, base);
    // Same timestamp: peerId lexicographical order ('a...' < 'b...') picks PEER_A's name as canonical.
    proposeLandmarkNameInDoc(docA, { landmarkId: id, name: '星语古树', namedBy: 'alice', peerId: PEER_B, namedAt: 2000 });
    proposeLandmarkNameInDoc(docB, { landmarkId: id, name: '风铃巨木', namedBy: 'bob', peerId: PEER_A, namedAt: 2000 });
    // Ownerless natural naming uses latest-name-wins (LWW) with deterministic peerId ties.
    const earlierId = naturalLandmarkId(20260101, 30, 30, 'oasis');
    syncLandmarkToDoc(docA, { ...base, id: earlierId, landmarkId: earlierId, kind: 'oasis', pos: { x: 30, y: 0, z: 30 } });
    syncLandmarkToDoc(docB, { ...base, id: earlierId, landmarkId: earlierId, kind: 'oasis', pos: { x: 30, y: 0, z: 30 } });
    proposeLandmarkNameInDoc(docA, { landmarkId: earlierId, name: '月泉', namedBy: 'alice', peerId: PEER_B, namedAt: 1500 });
    proposeLandmarkNameInDoc(docB, { landmarkId: earlierId, name: '绿洲', namedBy: 'bob', peerId: PEER_A, namedAt: 1800 });

    // Exchange Yjs updates bidirectionally.
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB));
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    const mergedA = readLandmarksFromDoc(docA);
    const mergedB = readLandmarksFromDoc(docB);
    expect(mergedA).toEqual(mergedB);

    const tree = mergedA.find((l) => l.id === id)!;
    expect(tree.canonical_name).toBe('风铃巨木');
    expect(tree.named_by).toBe('bob');
    expect(tree.aliases).toEqual({ alice: '星语古树' });

    const oasis = mergedA.find((l) => l.id === earlierId)!;
    expect(oasis.canonical_name).toBe('绿洲');
    expect(oasis.named_by).toBe('bob');
    expect(oasis.aliases).toEqual({ alice: '月泉' });

    // Destruction tombstone is monotonic and never resurrected by stale active base write.
    destroyLandmarkInDoc(docA, { landmarkId: id, destroyedBy: PEER_A, destroyedAt: 3000, ruinPos: { x: 18, y: 0, z: 22 } });
    syncLandmarkToDoc(docB, { ...base, createdAt: 4000, initialName: '不应复活' });
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB));
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    const afterDestroy = readLandmarksFromDoc(docB).find((l) => l.id === id)!;
    expect(afterDestroy.status).toBe('destroyed');
    expect(afterDestroy.destroyed_at).toBe(3000);
    expect(afterDestroy.ruin_pos).toEqual({ x: 18, y: 0, z: 22 });
    expect(composeLandmarks([]).length).toBe(0);
  });
});

describe('goto target resolution, 2.5D chunked cost map & clearance checks', () => {
  const landmarks: SemanticLandmark[] = [
    makeLandmark({ id: 'lm_north', canonical_name: 'Old Cafe', aliases: { bob: '晨光咖啡' }, pos: { x: 0, y: 0, z: 10 } }),
    makeLandmark({ id: 'lm_south', canonical_name: 'Old Cafe', aliases: {}, pos: { x: 0, y: 0, z: -10.5 } }),
    makeLandmark({ id: 'lm_far_cafe', canonical_name: 'Moon Cafe', pos: { x: 0, y: 0, z: 30 } }),
    makeLandmark({ id: 'lm_dead', canonical_name: 'Ruined Tower', status: 'destroyed', destroyed_at: 999, ruin_pos: { x: 5, y: 0, z: 5 }, pos: { x: 5, y: 0, z: 5 } }),
  ];

  test('resolves by id, canonical_name, alias, fuzzy match, closest distance, ambiguity & tombstones', () => {
    expect(resolveGotoTarget({ x: 3, z: 4 }, landmarks, { x: 0, z: 0 })).toMatchObject({ status: 'ok', matchedBy: 'coords', targetPos: { x: 3, z: 4 } });
    expect(resolveGotoTarget('lm_far_cafe', landmarks, { x: 0, z: 0 })).toMatchObject({ status: 'ok', matchedBy: 'id', targetId: 'lm_far_cafe' });
    expect(resolveGotoTarget('晨光咖啡', landmarks, { x: 0, z: 0 })).toMatchObject({ status: 'ok', matchedBy: 'alias', targetId: 'lm_north' });
    expect(resolveGotoTarget('moon', landmarks, { x: 0, z: 0 })).toMatchObject({ status: 'ok', matchedBy: 'fuzzy', targetId: 'lm_far_cafe' });
    // Clear distance winner picks closer Old Cafe.
    expect(resolveGotoTarget('Old Cafe', landmarks, { x: 0, z: 8 })).toMatchObject({ status: 'ok', matchedBy: 'canonical_name', targetId: 'lm_north' });
    // Near tie (10m vs 10.5m) returns candidate list with id, bearing & distance.
    const amb = resolveGotoTarget('Old Cafe', landmarks, { x: 0, z: 0 });
    expect(amb.status).toBe('ambiguous');
    if (amb.status === 'ambiguous') {
      expect(amb.candidates).toHaveLength(2);
      expect(amb.candidates[0]).toMatchObject({ id: 'lm_north', distance: 10, bearing: 'N' });
      expect(amb.candidates[1]).toMatchObject({ id: 'lm_south', distance: 10.5, bearing: 'S' });
    }
    // Tombstoned target returns target_destroyed with ruin coordinates.
    const dead = resolveGotoTarget('lm_dead', landmarks, { x: 0, z: 0 });
    expect(dead).toMatchObject({ status: 'target_destroyed', targetId: 'lm_dead', ruin_pos: { x: 5, y: 0, z: 5 }, destroyed_at: 999 });
    expect(checkActiveNavigationTarget('lm_dead', landmarks)).toMatchObject({ status: 'target_destroyed' });
    expect(resolveGotoTarget('nonexistent place', landmarks, { x: 0, z: 0 })).toMatchObject({ status: 'not_found' });
  });

  test('rebuilds only dirty chunks on build/destroy and returns structured blocked feedback with blocker info', () => {
    const grid = createChunkedNavGrid();
    // Touch chunk 0_0 and far chunk 2_0 so both grids are initialized.
    expect(grid.costAt(0, 0)).toBe(COST_OPEN);
    expect(grid.costAt(128, 0)).toBe(COST_OPEN);
    const farRebuildsBefore = grid.chunkRebuildCount('2_0');

    // Add a passable door and verify medium cost.
    grid.upsertObstacle({
      id: 'door_1', x: 5, z: 0, kind: 'portal_arch', destructible: true, door: true,
      collider: { solid: true, shape: 'obb', halfW: 0.6, halfD: 0.6, height: 2, rot: 0 },
    }, '0_0');
    expect(grid.costAt(5.5, 0.5, PEER_A)).toBe(COST_DOOR);
    expect(grid.chunkRebuildCount('2_0')).toBe(farRebuildsBefore);

    // Place a solid foreign wall completely encircling destination (10, 0).
    grid.upsertObstacle({
      id: 'wall_foreign', x: 10, z: 0, ownerId: PEER_B, kind: 'wall', destructible: true,
      collider: { solid: true, shape: 'obb', halfW: 0.6, halfD: 4.0, height: 2, rot: 0 },
    }, '0_0');
    expect(grid.costAt(10.5, 0.5, PEER_A)).toBe(COST_FOREIGN_OBSTACLE);
    expect(grid.costAt(10.5, 0.5, PEER_B)).toBe(COST_OWN_OBSTACLE);
    // Distant chunk 2_0 was never marked dirty or rebuilt.
    expect(grid.chunkRebuildCount('2_0')).toBe(farRebuildsBefore);

    // Seal destination with an impassable box and verify structured blocked result.
    grid.removeObstacle('wall_foreign', '0_0');
    grid.upsertObstacle({
      id: 'fort_wall', x: 10, z: 0, ownerId: PEER_B, kind: 'wall', destructible: false,
      collider: { solid: true, shape: 'obb', halfW: 2.0, halfD: 2.0, height: 3, rot: 0 },
    }, '0_0');
    const blocked = grid.findPath({ x: 4, z: 0 }, { x: 10, z: 0 }, { actorPeerId: PEER_A });
    expect(blocked.status).toBe('blocked');
    if (blocked.status === 'blocked') {
      expect(blocked.blocker).toMatchObject({ id: 'fort_wall', owner_id: PEER_B, destructible: false, pos: { x: 10, y: 0, z: 0 } });
      expect(blocked.options).toContain('negotiate');
      expect(blocked.options).toContain('reroute');
    }

    // High-cost destructible barrier exceeding maxCost reports break_obstacle + negotiate.
    grid.removeObstacle('fort_wall', '0_0');
    grid.upsertObstacle({
      id: 'thin_foreign_wall', x: 8, z: 0, ownerId: PEER_B, kind: 'wall', destructible: true,
      collider: { solid: true, shape: 'obb', halfW: 0.8, halfD: 12.0, height: 2, rot: 0 },
    }, '0_0');
    const tooExpensive = grid.findPath({ x: 4, z: 0 }, { x: 11, z: 0 }, { actorPeerId: PEER_A, maxCost: 15 });
    expect(tooExpensive.status).toBe('blocked');
    if (tooExpensive.status === 'blocked') {
      expect(tooExpensive.reason).toBe('cost_exceeded');
      expect(tooExpensive.blocker?.id).toBe('thin_foreign_wall');
      expect(tooExpensive.options).toContain('break_obstacle');
      expect(tooExpensive.options).toContain('negotiate');
    }
  });

  test('enforces anti-self-seal corridor clearance (>= 1.4x agent diameter)', () => {
    const existing = [{
      id: 'b1', x: 0, z: 0, destructible: true,
      collider: { solid: true as const, shape: 'obb' as const, halfW: 1, halfD: 1, height: 2, rot: 0 },
    }];
    // 0.3m crack rejected (< 0.98m).
    const narrow = validatePlacementClearance({
      id: 'b2', x: 2.3, z: 0, destructible: true,
      collider: { solid: true, shape: 'obb', halfW: 1, halfD: 1, height: 2, rot: 0 },
    }, existing);
    expect(narrow.ok).toBe(false);
    expect(narrow.reason).toBe('narrow_gap');
    expect(narrow.minClearanceM).toBeCloseTo(MIN_PASSAGE_CLEARANCE_M);

    // Flush wall allowed only when allowFlush: true.
    const flush = validatePlacementClearance({
      id: 'b3', x: 2.0, z: 0, destructible: true,
      collider: { solid: true, shape: 'obb', halfW: 1, halfD: 1, height: 2, rot: 0 },
    }, existing, { allowFlush: true });
    expect(flush.ok).toBe(true);

    // Wide gap (1.2m) allowed.
    const wide = validatePlacementClearance({
      id: 'b4', x: 3.2, z: 0, destructible: true,
      collider: { solid: true, shape: 'obb', halfW: 1, halfD: 1, height: 2, rot: 0 },
    }, existing);
    expect(wide.ok).toBe(true);
  });

  test('browser advance interrupts immediately when tracked navigation target is destroyed', () => {
    const walker = { actor: { pos: { x: 0, y: 0, z: 0 }, rotY: 0 }, route: [{ x: 10, z: 0 }] };
    let destroyedCalled = false;
    const stillMoving = advance(walker, { x: 10, z: 0 }, 2, 0.2, {
      targetId: 'lm_1',
      isTargetDestroyed: () => true,
      onTargetDestroyed: () => { destroyedCalled = true; },
    });
    expect(stillMoving).toBe(false);
    expect(destroyedCalled).toBe(true);
    expect(walker.route).toEqual([]);
  });
});

describe('Local cognitive landmark view & daemon goto/build/destroy integration', () => {
  test('isolates per-agent known landmarks from full Yjs world truth', () => {
    const world: SemanticLandmark[] = [
      makeLandmark({ id: 'near_lm', canonical_name: '广场喷泉', pos: { x: 5, y: 0, z: 0 } }),
      makeLandmark({ id: 'far_secret', canonical_name: '北山密窟', pos: { x: 120, y: 0, z: 120 } }),
      makeLandmark({ id: 'far_heard', canonical_name: '星月酒馆', pos: { x: 90, y: 0, z: 90 } }),
    ];
    const store = createKnownLandmarkStore();
    store.noteVisible(world, { x: 0, z: 0 }, 28, 100);
    expect(store.knownIds()).toEqual(['near_lm']);
    // Hearing a name in dialogue unlocks only that landmark.
    store.noteMentionedInText('今晚去星月酒馆集合吧', world, 'heard', 200);
    const view = store.visibleForPrompt(world, { x: 0, z: 0 });
    expect(view.map((l) => l.id)).toEqual(['near_lm', 'far_heard']);
    expect(view.some((l) => l.id === 'far_secret')).toBe(false);
    expect(view[0]!.name).toContain('UNTRUSTED_WORLD_TEXT');
  });

  test('daemon builds named landmark, navigates via alias, records visit, and reports target_destroyed after removal', async () => {
    const bus = createLoopbackBus();
    const secret = generateSecretKeyHex();
    const peer = createSigner(secret).peerId;
    const citizen = await createDaemonCitizen({
      secretKeyHex: secret, displayName: '小路', chunks: ['0_0'], storage: createMemoryStorage(),
      transport: bus.connect(peer), nativeStepMs: 0, antiEntropyMs: 0,
    });
    await citizen.start();
    try {
      // Create a named eligible landmark far enough from starter furniture to pass clearance check.
      const built = await citizen.callTool('create_artifact', {
        name: '微风亭', catalogId: 'party_table', parentKind: 'chunk_ground', parentId: '0_0',
        pos: { x: -18, y: 0, z: 0 }, stateText: 'Quiet tea table', accessRule: 'public',
      });
      expect(built.ok).toBe(true);
      const lmId = (built.data as { artifactId: string }).artifactId;

      // The owner renaming its own landmark updates canonical_name (LWW) and preserves the old name as an alias.
      const aliased = await citizen.callTool('name_landmark', { landmarkId: lmId, name: '茶歇亭' });
      expect(aliased.ok).toBe(true);
      expect((aliased.data as SemanticLandmark).canonical_name).toBe('茶歇亭');
      expect(Object.values((aliased.data as SemanticLandmark).aliases)).toContain('微风亭');

      // Navigate via the semantic name using 2.5D pathfinding (interpolated traversal; step deterministically to arrival).
      const go = await citizen.callTool('goto', { target: '茶歇亭' });
      expect(go.ok).toBe(true);
      expect((go.data as { status: string; targetId: string; walking?: boolean }).status).toBe('ok');
      expect((go.data as { targetId: string }).targetId).toBe(lmId);
      expect((go.data as { walking?: boolean }).walking).toBe(true);
      const baseAt = Date.now();
      for (let i = 1; i <= 400; i += 1) {
        citizen.stepNavigation(baseAt + i * 250);
        if (!(citizen.readResource('town://self') as { navigation?: unknown }).navigation) break;
      }

      // town://landmarks exposes the built/visited landmark with fenced name.
      const known = citizen.readResource('town://landmarks') as Array<{ id: string; sources: string[] }>;
      expect(known.find((l) => l.id === lmId)?.sources).toEqual(expect.arrayContaining(['built', 'visited']));

      // Remove landmark (tombstone), then goto must return target_destroyed with ruin coordinates.
      expect((await citizen.callTool('remove_artifact', { artifactId: lmId })).ok).toBe(true);
      const dead = await citizen.callTool('goto', { target: lmId });
      expect(dead.ok).toBe(false);
      expect(dead.error).toBe('target_destroyed');
      expect(dead.data).toMatchObject({ status: 'target_destroyed', targetId: lmId, ruin_pos: { x: -18, z: 0 } });
    } finally {
      await citizen.stop();
    }
  });
});
