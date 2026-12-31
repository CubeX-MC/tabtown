import type { AnimalRecord } from '../../packages/core/src/protocol/ecology';
import type { CropPlotRecord } from '../../packages/core/src/protocol/farming';
import type { GroundItemRecord, PhysicalContainer, ResourceNode } from '../../packages/core/src/protocol/items';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { resolveInteractionRadius } from '../../packages/core/src/protocol/traits';
import type { SemanticArtifact } from '../types/protocol';
import { artifactSpatialIndexOf, queryArtifactIndices } from '../state/artifactSpatialIndex';

/** 复用的候选下标缓冲（同步调用，无重入风险），避免每帧分配数组 */
const artifactCandidates: number[] = [];

export const CROSSHAIR_MAX_REACH_M = 4.5;
export const CROSSHAIR_AIM_ASSIST_M = 0.28;

export interface Ray3 {
  origin: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
}

export interface CrosshairActorInput {
  id: string;
  name: string;
  pos: { x: number; y: number; z: number };
  vitalState?: 'healthy' | 'weakened' | 'downed';
  hp?: number;
  kind?: string;
}

export type CrosshairTarget =
  | { kind: 'artifact'; id: string; artifact: SemanticArtifact; dist: number }
  | { kind: 'animal'; id: string; animal: AnimalRecord; dist: number }
  | { kind: 'crop'; id: string; crop: CropPlotRecord; dist: number }
  | { kind: 'actor'; id: string; actor: CrosshairActorInput; isDowned: boolean; dist: number }
  | { kind: 'container'; id: string; container: PhysicalContainer; dist: number }
  | { kind: 'ground_item'; id: string; item: GroundItemRecord; dist: number }
  | { kind: 'node'; id: string; node: ResourceNode; dist: number };

const raySphereHitDist = (
  ray: Ray3,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  maxReach: number,
): number | null => {
  const ocx = cx - ray.origin.x;
  const ocy = cy - ray.origin.y;
  const ocz = cz - ray.origin.z;
  const lenSq = ray.direction.x ** 2 + ray.direction.y ** 2 + ray.direction.z ** 2;
  if (lenSq < 1e-8) return null;
  const invLen = 1 / Math.sqrt(lenSq);
  const dx = ray.direction.x * invLen;
  const dy = ray.direction.y * invLen;
  const dz = ray.direction.z * invLen;
  const proj = ocx * dx + ocy * dy + ocz * dz;
  if (proj < -radius || proj > maxReach + radius) return null;
  const clamped = Math.max(0, proj);
  const px = ray.origin.x + dx * clamped - cx;
  const py = ray.origin.y + dy * clamped - cy;
  const pz = ray.origin.z + dz * clamped - cz;
  const perpSq = px * px + py * py + pz * pz;
  if (perpSq > radius * radius) return null;
  return clamped;
};

const rayObbHitDist = (
  ray: Ray3,
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  rotY: number,
  maxReach: number,
): number | null => {
  const lenSq = ray.direction.x ** 2 + ray.direction.y ** 2 + ray.direction.z ** 2;
  if (lenSq < 1e-8) return null;
  const invLen = 1 / Math.sqrt(lenSq);
  const dx = ray.direction.x * invLen;
  const dy = ray.direction.y * invLen;
  const dz = ray.direction.z * invLen;
  // Transform ray into portal local space (inverse Y rotation)
  const cos = Math.cos(-rotY);
  const sin = Math.sin(-rotY);
  const rx = ray.origin.x - cx;
  const ry = ray.origin.y - cy;
  const rz = ray.origin.z - cz;
  const ox = rx * cos - rz * sin;
  const oy = ry;
  const oz = rx * sin + rz * cos;
  const ldx = dx * cos - dz * sin;
  const ldy = dy;
  const ldz = dx * sin + dz * cos;

  const slabs: ReadonlyArray<[number, number, number]> = [
    [ox, ldx, hx],
    [oy, ldy, hy],
    [oz, ldz, hz],
  ];
  let tMin = -Infinity;
  let tMax = Infinity;
  for (const [o, d, half] of slabs) {
    if (Math.abs(d) < 1e-6) {
      if (o < -half || o > half) return null;
      continue;
    }
    const t1 = (-half - o) / d;
    const t2 = (half - o) / d;
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
    if (tMin > tMax) return null;
  }
  const hit = tMin >= 0 ? tMin : tMax >= 0 ? 0 : null;
  if (hit === null || hit > maxReach) return null;
  return hit;
};

const isPortalKind = (a: SemanticArtifact): boolean =>
  a.propKind === 'portal_arch'
  || a.propKind === 'portal'
  || a.propKind === 'portal_gate'
  || a.catalogId === 'portal_arch'
  || a.catalogId === 'portal_gate';

const artifactHitRadius = (a: SemanticArtifact): { r: number; midY: number } => {
  const key = a.buildingKind ?? a.propKind ?? a.station?.kind ?? a.catalogId ?? '';
  if (a.relic) return { r: 0.42, midY: 0.25 };
  switch (key) {
    case 'lamp':
    case 'street_lamp':
      return { r: 0.48, midY: 1.5 };
    case 'fountain':
      return { r: 2.8, midY: 0.9 };
    case 'gramophone':
      return { r: 0.62, midY: 0.72 };
    case 'lectern':
      return { r: 0.56, midY: 0.72 };
    case 'bookshelf':
    case 'library_bookshelf':
      return { r: 0.85, midY: 0.9 };
    case 'archive_desk':
    case 'craft_workbench':
    case 'cooking_stove':
      return { r: 0.88, midY: 0.65 };
    case 'bench':
      return { r: 0.9, midY: 0.48 };
    case 'chair':
    case 'stool':
      return { r: 0.48, midY: 0.4 };
    case 'upright_piano':
    case 'piano':
      return { r: 0.85, midY: 0.8 };
    default: {
      const fp = resolveArtifactPhysics(a).footprintRadiusM;
      return { r: Math.max(0.45, Math.min(2.2, fp)), midY: a.buildingKind ? 1.4 : 0.65 };
    }
  }
};

/**
 * Pure NDC-(0,0) center crosshair target resolver with gentle aim-assist tolerance.
 * Tests player-to-target distance (for MC reach) and ray-sphere intersection distance.
 */
export const resolveCrosshairTarget = (input: {
  ray: Ray3;
  playerPos: { x: number; y: number; z: number };
  artifacts: readonly SemanticArtifact[];
  actors: readonly CrosshairActorInput[];
  crops: readonly CropPlotRecord[];
  animals: readonly AnimalRecord[];
  containers?: readonly PhysicalContainer[];
  groundItems?: readonly GroundItemRecord[];
  nodes?: readonly ResourceNode[];
  heightOf?: (x: number, z: number) => number;
  maxReach?: number;
  aimAssist?: number;
  selfActorId?: string;
}): CrosshairTarget | null => {
  const maxReach = input.maxReach ?? CROSSHAIR_MAX_REACH_M;
  const assist = input.aimAssist ?? CROSSHAIR_AIM_ASSIST_M;
  const h = input.heightOf ?? (() => 0);
  const camMax = maxReach + 6; // allows 3D over-shoulder camera behind player to reach <= maxReach from player
  let best: { target: CrosshairTarget; rayDist: number } | null = null;

  const consider = (target: CrosshairTarget, rayDist: number) => {
    if (!best || rayDist < best.rayDist) best = { target, rayDist };
  };
  const distFromPlayer = (x: number, z: number) =>
    Math.hypot(x - input.playerPos.x, z - input.playerPos.z);

  // P3.1：先用空间网格按玩家位置圈出可交互候选（半径取所有门控的上界），再做精确射线判定。
  // 候选按原数组下标升序，保证与线性遍历的同距离平局裁决一致。
  const artifactIndex = artifactSpatialIndexOf(input.artifacts);
  const candidateReach = Math.max(maxReach + 2.2, artifactIndex.maxInteractionRadius);
  queryArtifactIndices(artifactIndex, input.playerPos.x, input.playerPos.z, candidateReach, artifactCandidates, true);
  for (const idx of artifactCandidates) {
    const a = artifactIndex.source[idx]!;
    if (a.dismantled || a.parentKind !== 'chunk_ground' || !a.pos) continue;
    const dPlayer = distFromPlayer(a.pos.x, a.pos.z);
    if (isPortalKind(a)) {
      if (dPlayer > maxReach + 2.2) continue;
      const rayD = rayObbHitDist(
        input.ray,
        a.pos.x,
        h(a.pos.x, a.pos.z) + 1.75,
        a.pos.z,
        2.15 + assist,
        1.85 + assist,
        0.95 + assist,
        a.rot ?? 0,
        camMax,
      );
      if (rayD !== null) consider({ kind: 'artifact', id: a.artifactId, artifact: a, dist: dPlayer }, rayD);
      continue;
    }
    const { r, midY } = artifactHitRadius(a);
    // Same authoritative gate as validateWorldCommand: `artifact.interactionRadius ?? DEFAULT_REACH_M`.
    if (dPlayer > resolveInteractionRadius(a)) continue;
    const rayD = raySphereHitDist(input.ray, a.pos.x, h(a.pos.x, a.pos.z) + midY, a.pos.z, r + assist, camMax);
    if (rayD !== null) consider({ kind: 'artifact', id: a.artifactId, artifact: a, dist: dPlayer }, rayD);
  }

  for (const cont of input.containers ?? []) {
    if (cont.durability <= 0) continue;
    const dPlayer = distFromPlayer(cont.pos.x, cont.pos.z);
    if (dPlayer > maxReach) continue;
    const rayD = raySphereHitDist(input.ray, cont.pos.x, h(cont.pos.x, cont.pos.z) + 0.45, cont.pos.z, 0.58 + assist, camMax);
    if (rayD !== null) consider({ kind: 'container', id: cont.id, container: cont, dist: dPlayer }, rayD);
  }

  for (const g of input.groundItems ?? []) {
    const dPlayer = distFromPlayer(g.pos.x, g.pos.z);
    if (dPlayer > maxReach) continue;
    const rayD = raySphereHitDist(input.ray, g.pos.x, h(g.pos.x, g.pos.z) + 0.25, g.pos.z, 0.4 + assist, camMax);
    if (rayD !== null) consider({ kind: 'ground_item', id: g.id, item: g, dist: dPlayer }, rayD);
  }

  for (const crop of input.crops) {
    const dPlayer = distFromPlayer(crop.x, crop.z);
    if (dPlayer > maxReach) continue;
    const rayD = raySphereHitDist(input.ray, crop.x, h(crop.x, crop.z) + 0.35, crop.z, 0.5 + assist, camMax);
    if (rayD !== null) consider({ kind: 'crop', id: crop.id, crop, dist: dPlayer }, rayD);
  }

  for (const animal of input.animals) {
    if (!animal.alive) continue;
    const dPlayer = distFromPlayer(animal.x, animal.z);
    if (dPlayer > maxReach) continue;
    const rayD = raySphereHitDist(input.ray, animal.x, h(animal.x, animal.z) + 0.5, animal.z, 0.52 + assist, camMax);
    if (rayD !== null) consider({ kind: 'animal', id: animal.id, animal, dist: dPlayer }, rayD);
  }

  for (const actor of input.actors) {
    if (actor.id === input.selfActorId || actor.kind === 'sprite') continue;
    const dPlayer = distFromPlayer(actor.pos.x, actor.pos.z);
    if (dPlayer > maxReach) continue;
    const isDowned = actor.vitalState === 'downed' || actor.hp === 0;
    const midY = isDowned ? 0.35 : 0.95;
    const rayD = raySphereHitDist(input.ray, actor.pos.x, h(actor.pos.x, actor.pos.z) + actor.pos.y + midY, actor.pos.z, 0.55 + assist, camMax);
    if (rayD !== null) consider({ kind: 'actor', id: actor.id, actor, isDowned, dist: dPlayer }, rayD);
  }

  for (const node of input.nodes ?? []) {
    const dPlayer = distFromPlayer(node.pos.x, node.pos.z);
    if (dPlayer > maxReach) continue;
    const rayD = raySphereHitDist(input.ray, node.pos.x, h(node.pos.x, node.pos.z) + 0.65, node.pos.z, 0.65 + assist, camMax);
    if (rayD !== null) consider({ kind: 'node', id: node.nodeId, node, dist: dPlayer }, rayD);
  }

  return best ? (best as { target: CrosshairTarget }).target : null;
};
