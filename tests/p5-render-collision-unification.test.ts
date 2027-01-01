import { afterEach, describe, expect, test } from 'vitest';
import { resolveArtifactCollider, resolveCircleVsCircle, resolveCircleVsOBB } from '../packages/core/src/protocol/collision';
import { applyArtifactDamage, resolveArtifactPhysics } from '../packages/core/src/protocol/physics';
import { PREFAB_IDS } from '../packages/core/src/protocol/world';
import type { PrefabId, SemanticArtifact } from '../packages/core/src/protocol/types';
import {
  classifyArtifactRenderer,
  isLiveArtifact,
  partitionArtifactsByRenderer,
  ARTIFACT_RENDERER_IDS,
  artifactPoseOf,
  type ArtifactRendererId,
} from '../packages/core/src/protocol/artifactView';
import { createBuilder } from '../src/app/builder';
import { createSigner, generateSecretKeyHex } from '../packages/core/src/index';
import { derivePlacedPropsFromArtifacts } from '../src/state/artifactProps';
import { createYjsWorld, type YjsWorld } from '../src/state/yjsWorld';
import type { ActorRuntime } from '../src/state/actors';
import { layoutOf } from '../src/world/layout';
import { roomSeatObstacleHalfExtentM, roomStoolSeats } from '../src/world/rooms';
import { turnSeat } from '../src/world/rooms';
import { generateAllSeedArtifacts } from '../src/world/worldSeeds';
import { chunkAt, chunkCenter } from '../src/types/world';
import { PREFABS, WORLD_RADIUS_CHUNKS } from '../src/types/world';
import { artifactSpatialIndexOf, queryArtifactIndices } from '../src/state/artifactSpatialIndex';
import { resolveCircleCollisions } from '../packages/core/src/protocol/collision';
import { lookOf } from '../src/world/propStages';

const worlds: YjsWorld[] = [];

afterEach(async () => {
  while (worlds.length) await worlds.pop()!.close();
});

const REVIEW_CHUNKS = ['0_0', '1_0', '-1_1'] as const;

const allSeedArtifacts = (): SemanticArtifact[] => {
  const seen = new Map<string, SemanticArtifact>();
  for (const chunk of REVIEW_CHUNKS) {
    for (const artifact of generateAllSeedArtifacts(chunk)) seen.set(artifact.artifactId, artifact);
  }
  return [...seen.values()];
};

const pointBlockedByLayout = (chunk: (typeof REVIEW_CHUNKS)[number], x: number, z: number): boolean =>
  layoutOf(chunk).colliders.some((collider) => {
    if (collider.type === 'circle') return resolveCircleVsCircle(x, z, 0.05, collider.x, collider.z, collider.r).hit;
    if (collider.type === 'obb') return resolveCircleVsOBB(x, z, 0.05, collider.x, collider.z, collider.hx, collider.hz, collider.rot).hit;
    return Math.abs(x - collider.x) < collider.hx + 0.05 && Math.abs(z - collider.z) < collider.hz + 0.05;
  });

describe('P5 clean break: single render owner + single collision/haul source', () => {
  test('every live seed artifact is claimed by exactly one renderer (coverage 100%, no duplicates)', () => {
    const seeds = allSeedArtifacts();
    expect(seeds.length).toBeGreaterThan(0);
    const live = seeds.filter(isLiveArtifact);
    const buckets = partitionArtifactsByRenderer(seeds);
    const owners = new Map<string, ArtifactRendererId[]>();
    for (const id of ARTIFACT_RENDERER_IDS) {
      for (const artifact of buckets[id]) {
        owners.set(artifact.artifactId, [...(owners.get(artifact.artifactId) ?? []), id]);
      }
    }
    for (const artifact of live) {
      expect(owners.get(artifact.artifactId), `live artifact ${artifact.artifactId} must have one renderer`).toHaveLength(1);
      expect(classifyArtifactRenderer(artifact)).toBeDefined();
    }
    for (const artifact of seeds.filter((a) => !isLiveArtifact(a))) {
      expect(owners.has(artifact.artifactId), `dead artifact ${artifact.artifactId} must not be rendered`).toBe(false);
    }
    expect(buckets.buildings.length + buckets.props.length + buckets.special.length).toBe(live.length);
  });

  test('virtual seed benches are visible props: classified for ArtifactPropsLayer, listed in derived props, and solid', () => {
    const seeds = allSeedArtifacts();
    const benches = seeds.filter((a) => a.propKind === 'bench' && a.artifactId.startsWith('world_'));
    expect(benches.length).toBeGreaterThan(0);
    for (const bench of benches) {
      expect(classifyArtifactRenderer(bench)).toBe('props');
      expect(bench.artifactId.startsWith('sv_')).toBe(false);
    }
    const derived = derivePlacedPropsFromArtifacts(seeds);
    for (const bench of benches) {
      const rows = derived.filter((row) => row.id === bench.artifactId || `prop_${row.id}` === bench.artifactId);
      expect(rows, `virtual seed bench ${bench.artifactId} must appear once in the derived prop view`).toHaveLength(1);
      expect(rows[0]!.pos).toEqual(bench.pos);
      // Baseline seed furniture is timeless: it must render as a solid fresh prop, not a forgotten ruin.
      expect(rows[0]!.immortal).toBe(true);
      expect(lookOf(rows[0]!).look).toBe('fresh');
      expect(resolveArtifactCollider(bench).solid).toBe(true);
    }
  });

  test('indoor stools drawn by BuildingsLayer have a matching static collider (visible => blocks movement)', () => {
    let checked = 0;
    for (const chunk of REVIEW_CHUNKS) {
      const layout = layoutOf(chunk);
      for (const item of layout.items) {
        if (item.kind !== 'house' && item.kind !== 'library') continue;
        const roomKind = item.kind;
        for (const rawSeat of roomStoolSeats(roomKind, item.size)) {
          const seat = turnSeat(rawSeat, item.x, item.z, item.rotY);
          expect(roomSeatObstacleHalfExtentM).toBeGreaterThan(0.2);
          expect(pointBlockedByLayout(chunk, seat.x, seat.z), `${chunk} ${roomKind} stool at ${seat.x},${seat.z} must block walking`).toBe(true);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  test('player-built chairs and every prefab share one artifact source across renderer, collider, derived props and haul pose', async () => {
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({
      signer, links: () => [], send: () => {}, onChange: () => {},
      roomId: `p5-built-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });
    worlds.push(world);
    const chunk = '1_0' as const;
    world.setWindow([chunk]);
    world.flushView();
    const builder = createBuilder(world, signer.peerId, { isLighthouse: () => true, isBuiltOver: () => false });
    const actor = { id: `${signer.peerId}:tester`, name: 'Tester', pos: { x: 0, y: 0, z: 0 } } as unknown as ActorRuntime;
    const center = chunkCenter(chunk);

    const placed = new Set<PrefabId>();
    for (const prefab of PREFAB_IDS) {
      let spot: { x: number; z: number } | null = null;
      for (let dx = -24; dx <= 24 && !spot; dx += 1.5) {
        for (let dz = -24; dz <= 24 && !spot; dz += 1.5) {
          const x = center.x + dx;
          const z = center.z + dz;
          actor.pos = { x, y: 0, z };
          if (builder.check(actor, prefab, x, z) === 'ok') spot = { x, z };
        }
      }
      if (!spot) continue; // some chunks legitimately reject exclusive or spacer prefabs
      actor.pos = { x: spot.x, y: 0, z: spot.z };
      const error = builder.place(actor, { prefabId: prefab, colorHex: '#a8683f', rotY: 0.4, label: prefab }, spot.x, spot.z);
      if (error === null) placed.add(prefab);
    }
    world.flushView();
    const chunkArtifacts = world.view(chunk).artifacts;
    const built = chunkArtifacts.filter((a) => a.creatorPeerId === signer.peerId && a.propKind);
    expect(built.length).toBeGreaterThan(0);
    expect(placed.has('bench'), 'builder must be able to place the chair-like bench prefab').toBe(true);

    const universe = [...new Map([...generateAllSeedArtifacts(chunk), ...chunkArtifacts].map((a) => [a.artifactId, a] as const)).values()];
    const buckets = partitionArtifactsByRenderer(universe);
    const owned = [...buckets.buildings, ...buckets.props, ...buckets.special];
    expect(owned).toHaveLength(universe.filter(isLiveArtifact).length);

    const derived = derivePlacedPropsFromArtifacts(universe);
    for (const prefab of placed) {
      const artifacts = built.filter((a) => a.propKind === prefab);
      expect(artifacts).toHaveLength(1);
      const artifact = artifacts[0]!;
      expect(isLiveArtifact(artifact)).toBe(true);
      expect(classifyArtifactRenderer(artifact)).toBe('props');
      const rows = derived.filter((row) => `prop_${row.id}` === artifact.artifactId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.prefabId).toBe(prefab);
      expect(rows[0]!.pos).toEqual(artifact.pos);
      expect(rows[0]!.rotY).toBe(artifact.rot ?? 0);
      const physics = resolveArtifactPhysics(artifact);
      expect(physics.footprintRadiusM).toBeGreaterThan(0);
      const collider = resolveArtifactCollider(artifact);
      if (prefab !== 'cube_block' || collider.solid) {
        // Render pose, derived-prop pose and collider pose all coincide on the live artifact.
        expect({ x: rows[0]!.pos.x, z: rows[0]!.pos.z, rot: rows[0]!.rotY }).toEqual({ x: artifact.pos!.x, z: artifact.pos!.z, rot: artifact.rot ?? 0 });
        expect(collider.solid).toBe(true);
      }
    }

    // Destroyed artifacts are no longer live and must drop out of every render track and the prop view.
    const bench = built.find((a) => a.propKind === 'bench')!;
    const broken = applyArtifactDamage(bench, resolveArtifactPhysics(bench).maxDurability + 1, Date.now(), { actorId: signer.peerId });
    expect(broken.artifact.dismantled).toBe(true);
    const afterBreak = [...generateAllSeedArtifacts(chunk), ...built.map((a) => (a.artifactId === bench.artifactId ? broken.artifact : a))];
    expect(partitionArtifactsByRenderer(afterBreak).props.some((a) => a.artifactId === bench.artifactId)).toBe(false);
    expect(derivePlacedPropsFromArtifacts(afterBreak).some((row) => `prop_${row.id}` === bench.artifactId)).toBe(false);
    expect(chunkAt(bench.pos!)).toBe(chunk);
  }, 25_000);

  test('all world chunks: every live seed artifact has exactly one owner, finite physics/collider, and matching spatial-index pose', () => {
    let totalLive = 0;
    let totalSolid = 0;
    for (let cx = -WORLD_RADIUS_CHUNKS; cx <= WORLD_RADIUS_CHUNKS; cx += 1) {
      for (let cz = -WORLD_RADIUS_CHUNKS; cz <= WORLD_RADIUS_CHUNKS; cz += 1) {
        const chunk = `${cx}_${cz}` as const;
        const seeds = generateAllSeedArtifacts(chunk);
        const live = seeds.filter(isLiveArtifact);
        const buckets = partitionArtifactsByRenderer(seeds);
        expect(buckets.buildings.length + buckets.props.length + buckets.special.length).toBe(live.length);
        expect(new Set(live.map((a) => a.artifactId)).size).toBe(live.length);
        for (const artifact of live) {
          const owner = classifyArtifactRenderer(artifact);
          expect(buckets[owner].includes(artifact), `${artifact.artifactId} owner ${owner}`).toBe(true);
          const pose = artifactPoseOf(artifact);
          expect(pose, `${artifact.artifactId} needs a pose`).not.toBeNull();
          expect(pose!.x).toBe(artifact.pos!.x);
          expect(pose!.z).toBe(artifact.pos!.z);
          const physics = resolveArtifactPhysics(artifact);
          expect(Number.isFinite(physics.massKg) && physics.massKg > 0).toBe(true);
          expect(Number.isFinite(physics.footprintRadiusM) && physics.footprintRadiusM > 0).toBe(true);
          const collider = resolveArtifactCollider(artifact);
          // The same artifact pose is what the spatial index and collider see.
          const index = artifactSpatialIndexOf([artifact]);
          const hits: number[] = [];
          queryArtifactIndices(index, pose!.x, pose!.z, 0.001, hits);
          expect(hits).toEqual([0]);
          if (collider.solid) {
            totalSolid += 1;
            if (collider.shape === 'multi') {
              // Pass-through archways keep an open center; their side pillars are solid parts.
              expect(collider.parts.length).toBeGreaterThan(0);
            } else {
              const pushed = resolveCircleCollisions(pose!.x, pose!.z, 0.05, [{
                artifactId: artifact.artifactId, x: pose!.x, z: pose!.z, rot: pose!.rot, collider,
              }], { iterations: 3 });
              expect(pushed.hitIds, `${artifact.artifactId} must collide at its own pose`).toContain(artifact.artifactId);
            }
          }
          if (owner === 'props' && artifact.propKind && Object.prototype.hasOwnProperty.call(PREFABS, artifact.propKind)) {
            const rows = derivePlacedPropsFromArtifacts([artifact]);
            expect(rows, `${artifact.artifactId} derived prop rows`).toHaveLength(1);
            expect(rows[0]!.pos).toMatchObject({ x: pose!.x, z: pose!.z });
            expect(rows[0]!.rotY).toBe(pose!.rot);
          }
        }
        totalLive += live.length;
      }
    }
    expect(totalLive).toBeGreaterThan(1000);
    expect(totalSolid).toBeGreaterThan(500);
  }, 60_000);
});
