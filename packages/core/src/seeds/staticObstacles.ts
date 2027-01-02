import type { NavObstacle } from '../agent/pathfinding.js';
import { isArtifactSolid } from '../protocol/artifactSolid.js';
import type { ArtifactCollider } from '../protocol/collision.js';
import { resolveArtifactPhysics } from '../protocol/physics.js';
import { canonicalBuildingRotOf } from '../protocol/townWorldSeeds.js';
import { chunkCenter } from '../protocol/world.js';
import type { SemanticArtifact } from '../protocol/v2_1.js';
import type { ChunkKey } from '../adapters/index.js';
import { LANDMARKS, layoutOf, type Collider } from './layout.js';
import { naturalWonderLandmarks } from './naturalLandmarks.js';
import { createBuildingRegistry } from './townBuildings.js';

/**
 * How the static chunk layout and its seed artifacts share the ground, for browser and daemon alike:
 * an untouched seed building collides as the layout's walls and furniture; any other seed artifact
 * with a static counterpart replaces it, so nothing is counted twice and removals leave no ghost.
 */

/** World-space circle around the static colliders that a seed artifact stands for. */
export interface SeedFootprint {
  x: number;
  z: number;
  r: number;
}

const MOVED_M = 0.15;
const TURNED_SIN = 0.005;
const WALL_HEIGHT_M = 2.4;

const { buildingsOfChunk } = createBuildingRegistry();

export const seedFootprintOf = (artifactId: string, chunk: ChunkKey): SeedFootprint | null => {
  const center = chunkCenter(chunk);
  if (artifactId.startsWith('bldg_')) {
    const b = buildingsOfChunk(chunk).find((x) => `bldg_${x.id}` === artifactId);
    if (b) return { x: center.x + b.x, z: center.z + b.z, r: Math.hypot(b.w, b.d) / 2 + 0.8 };
  }
  if (artifactId === `world_${chunk}_fountain`) return { x: center.x, z: center.z, r: 4.0 };
  if (artifactId === `world_${chunk}_board` && chunk === '0_0') return { ...LANDMARKS.board, r: 1.6 };
  if (artifactId === `world_${chunk}_bell` && chunk === '0_0') return { ...LANDMARKS.bell, r: 1.8 };
  if (artifactId === `world_${chunk}_notebox` && chunk === '0_0') return { ...LANDMARKS.noteBox, r: 1.5 };
  if (artifactId === `world_${chunk}_portal`) {
    const pz = chunk === '0_0' ? LANDMARKS.portal.z : -3.5;
    return { x: center.x, z: center.z + pz, r: 2.5 };
  }
  const match = /^world_(-?\d+_-?\d+)_(lamp|stall|fence)_(\d+)$/.exec(artifactId);
  if (match && match[1] === chunk) {
    const item = layoutOf(chunk).items[Number(match[3])];
    if (item) return { x: center.x + item.x, z: center.z + item.z, r: match[2] === 'stall' ? 1.8 : match[2] === 'fence' ? 11 : 0.7 };
  }
  return null;
};

/** Still solid, where the layout put it and facing the same way: the static walls are accurate. */
export const isSeedBuildingInPlace = (
  artifact: SemanticArtifact,
  origin: SeedFootprint,
  at: { x: number; z: number; rot: number },
  now = Date.now(),
): boolean => {
  if (!isArtifactSolid(artifact, now) || artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) return false;
  const canonicalRot = canonicalBuildingRotOf(artifact);
  const isTurned = canonicalRot !== null && Math.abs(Math.sin((at.rot - canonicalRot) / 2)) > TURNED_SIN;
  return !isTurned && Math.hypot(at.x - origin.x, at.z - origin.z) <= MOVED_M;
};

export const toNavCollider = (c: Collider): ArtifactCollider => {
  if (c.type === 'circle') return { solid: true, shape: 'circle', radius: c.r, height: WALL_HEIGHT_M };
  return { solid: true, shape: 'obb', halfW: c.hx, halfD: c.hz, height: WALL_HEIGHT_M, rot: c.type === 'obb' ? c.rot : 0 };
};

/** The layout's colliders as world-space nav obstacles; `skip` footprints are chunk-local. */
export const staticNavObstacles = (chunk: ChunkKey, skip: readonly SeedFootprint[] = []): NavObstacle[] => {
  const center = chunkCenter(chunk);
  return layoutOf(chunk).colliders.flatMap((c, idx) => (
    skip.some((foot) => Math.hypot(c.x - foot.x, c.z - foot.z) <= foot.r) ? [] : [{
      id: `static_${chunk}_${idx}`,
      x: center.x + c.x,
      z: center.z + c.z,
      collider: toNavCollider(c),
      kind: 'static',
      destructible: false,
    }]
  ));
};

/**
 * Splits a chunk's seed-backed artifacts: `wallIds` are buildings the static layout already covers
 * (drop their artifact box), `skip` are chunk-local footprints whose static colliders are superseded.
 * `artifacts` holds every known record of a seed, dismantled ones included.
 */
export const seedLayoutOverrides = (chunk: ChunkKey, artifacts: Iterable<SemanticArtifact>) => {
  const center = chunkCenter(chunk);
  const wallIds = new Set<string>();
  const skip: SeedFootprint[] = [];
  for (const artifact of artifacts) {
    if (!artifact.pos || artifact.parentKind !== 'chunk_ground') continue;
    const origin = seedFootprintOf(artifact.artifactId, chunk);
    if (!origin) continue;
    if (artifact.buildingKind && isSeedBuildingInPlace(artifact, origin, { x: artifact.pos.x, z: artifact.pos.z, rot: artifact.rot ?? 0 })) {
      wallIds.add(artifact.artifactId);
    } else {
      skip.push({ x: origin.x - center.x, z: origin.z - center.z, r: origin.r });
    }
  }
  return { wallIds, skip };
};

const APPROACH_MARGIN_M = 1.5;

/** How close `goto` must get to a landmark standing on a solid natural wonder; 0 when nothing blocks it. */
export const wonderApproachRadiusM = (chunk: ChunkKey, targetId: string): number => {
  const wonder = layoutOf(chunk).wonder;
  if (!wonder || !naturalWonderLandmarks(chunk).some((lm) => lm.id === targetId)) return 0;
  const solid = layoutOf(chunk).colliders.find((c) => c.x === wonder.x && c.z === wonder.z);
  return solid?.type === 'circle' ? solid.r + APPROACH_MARGIN_M : 0;
};
