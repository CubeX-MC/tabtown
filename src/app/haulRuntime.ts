import {
  resolveArtifactCollider,
  resolveCircleVsOBB,
} from '../../packages/core/src/protocol/collision';
import {
  terrainSlopeTanAt,
  terrainSurfaceAt,
} from '../../packages/core/src/protocol/salience';
import { evaluateConstraint } from '../../packages/core/src/protocol/v2_1';
import {
  evaluateHaulPhysics,
  resolveArtifactPhysics,
  type HaulSurface,
} from '../../packages/core/src/protocol/physics';
import type { ActorVitals } from '../../packages/core/src/protocol/vitals';
import type { PeerId, SemanticArtifact } from '../types/protocol';
import { artifactSpatialIndexOf, queryArtifactIndices } from '../state/artifactSpatialIndex';
import type { HaulSession } from '../state/haulSession';
import { heightAt } from '../world/relief';
import { turnSlab, wallSlabs } from '../world/rooms';
import { t } from '../i18n';
export type { HaulSession } from '../state/haulSession';

export const HAUL_ROT_STEP_RAD = Math.PI / 4; // 45°
export const HAUL_ROT_FINE_RAD = Math.PI / 12; // 15°
export const HAUL_OFFSET_STEP_M = 0.6;
export const HAUL_OFFSET_MIN_EXTRA_M = 0.55;
export const HAUL_OFFSET_MAX_EXTRA_M = 1.85;
export const HAUL_STRAIN_WOBBLE_MS = 380;

/** Normalize an angle in radians to (-PI, PI]. */
export const normalizeAngleRad = (angle: number): number => {
  if (!Number.isFinite(angle)) return 0;
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a <= -Math.PI) a += Math.PI * 2;
  return Math.abs(a) < 1e-9 ? 0 : a;
};

/** Shortest-arc yaw interpolation toward target angle. */
export const lerpAngle = (current: number, target: number, alpha: number): number => {
  const t = Math.max(0, Math.min(1, alpha));
  const diff = normalizeAngleRad(target - current);
  return normalizeAngleRad(current + diff * t);
};

/** Rounded display angle in [0, 359] degrees. */
export const angleDegrees = (rot: number): number => {
  const deg = Math.round(((rot % (Math.PI * 2)) + Math.PI * 2) * (180 / Math.PI)) % 360;
  return deg === 360 ? 0 : deg;
};

/** Step haul facing angle by delta radians (positive = CCW around +Y). */
export const stepHaulRotation = (rot: number, deltaRad: number): number =>
  normalizeAngleRad(rot + (Number.isFinite(deltaRad) ? deltaRad : 0));

/** Snap facing angle to the nearest 90° cardinal aligned with player facing. */
export const snapHaulCardinal = (playerRotY: number): number =>
  normalizeAngleRad(Math.round((Number.isFinite(playerRotY) ? playerRotY : 0) / (Math.PI / 2)) * (Math.PI / 2));

/** Safe hold offset bounds relative to an artifact's footprint radius. */
export const haulOffsetRange = (footprintRadiusM: number): readonly [number, number] => {
  const r = Math.max(0.25, Number.isFinite(footprintRadiusM) ? footprintRadiusM : 0.7);
  return [r + HAUL_OFFSET_MIN_EXTRA_M, r + HAUL_OFFSET_MAX_EXTRA_M] as const;
};

export const clampHaulOffset = (offsetM: number, footprintRadiusM: number): number => {
  const [min, max] = haulOffsetRange(footprintRadiusM);
  const v = Number.isFinite(offsetM) ? offsetM : min;
  return Math.max(min, Math.min(max, v));
};

export const nudgeHaulOffset = (offsetM: number, deltaM: number, footprintRadiusM: number): number =>
  clampHaulOffset(offsetM + (Number.isFinite(deltaM) ? deltaM : 0), footprintRadiusM);

/**
 * Attempt to rotate a haul session. Strictly blocked when `!session.canMove`
 * so immovable buildings wobble under strain instead of magically spinning.
 */
export const applyHaulRotation = (
  session: HaulSession,
  targetRot: number,
  now = Date.now(),
): { session: HaulSession; blocked: boolean } => {
  if (!session.canMove) {
    return {
      blocked: true,
      session: { ...session, strainWobbleUntil: now + HAUL_STRAIN_WOBBLE_MS },
    };
  }
  return {
    blocked: false,
    session: { ...session, rot: normalizeAngleRad(targetRot) },
  };
};

/** World-space sample points covering an artifact's rotated OBB corners/midpoints or circle perimeter. */
export const colliderSamplePoints = (
  artifact: SemanticArtifact,
  x: number,
  z: number,
  rot: number,
): Array<[number, number, number]> => {
  const col = resolveArtifactCollider({ ...artifact, pos: { x, y: 0, z }, rot });
  if (!col.solid) {
    return [[x, z, Math.max(0.25, resolveArtifactPhysics(artifact).footprintRadiusM * 0.6)]];
  }
  if (col.shape === 'circle') {
    return [[x, z, col.radius]];
  }
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const toWorld = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
  if (col.shape === 'obb') {
    const hw = col.halfW;
    const hd = col.halfD;
    const corners: Array<[number, number]> = [
      [0, 0],
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
      [0, -hd],
      [0, hd],
      [-hw, 0],
      [hw, 0],
    ];
    return corners.map(([lx, lz]) => {
      const [wx, wz] = toWorld(lx, lz);
      return [wx, wz, lx === 0 && lz === 0 ? Math.min(hw, hd) : 0.06];
    });
  }
  const pts: Array<[number, number, number]> = [];
  for (const part of col.parts) {
    const [wx, wz] = toWorld(part.ox, part.oz);
    pts.push([wx, wz, part.shape === 'circle' ? part.radius : Math.max(part.halfW, part.halfD)]);
  }
  return pts;
};

/** Check whether a non-building artifact's rotated footprint touches any solid building wall. */
const haulBlockCandidates: number[] = [];

export interface HaulObstacle { x: number; z: number; hx: number; hz: number; rot: number }

/**
 * P1-22：搬运碰撞把建筑改用墙体板块（可穿过门洞把椅子/长椅搬进屋内），
 * 而不是整栋实心 OBB。只有 library/house/cottage 这类可进入建筑拆成墙板；
 * 其它不可进入的建筑保持整体阻挡。
 */
export const haulObstaclesForBuilding = (
  other: SemanticArtifact,
  bCol?: { halfW: number; halfD: number; rot: number },
): HaulObstacle[] => {
  if (!bCol) {
    const col = resolveArtifactCollider(other);
    if (!col.solid || col.shape !== 'obb') return [];
    bCol = { halfW: col.halfW, halfD: col.halfD, rot: col.rot };
  }
  if (!other.pos) return [];
  const kind = other.buildingKind;
  // Wall slabs are axis-aligned after `turnSlab` (valid for 90° building rotations, which is how
  // every walk-in building is placed). Non-cardinal rotations fall back to the solid footprint.
  const cardinal = Math.abs(Math.sin(2 * bCol.rot)) < 1e-6;
  if (cardinal && (kind === 'library' || kind === 'house' || kind === 'cottage')) {
    const roomKind = kind === 'library' ? 'library' : 'house';
    return wallSlabs(roomKind, [bCol.halfW * 2, 3, bCol.halfD * 2]).map((slab) => {
      const turned = turnSlab(slab, other.pos!.x, other.pos!.z, bCol.rot);
      return { x: turned.x, z: turned.z, hx: turned.hx, hz: turned.hz, rot: 0 };
    });
  }
  return [{ x: other.pos.x, z: other.pos.z, hx: bCol.halfW, hz: bCol.halfD, rot: bCol.rot }];
};

export const checkHaulPlacementBlocked = (
  artifact: SemanticArtifact,
  x: number,
  z: number,
  rot: number,
  allArtifacts: readonly SemanticArtifact[],
): boolean => {
  if (artifact.buildingKind) return false;
  const pts = colliderSamplePoints(artifact, x, z, rot);
  // P3.1：按预览采样点查空间网格。建筑外接圆半径不超过 maxSolidBuildingRadius，
  // 因此以 (pr + maxR) 为半径的查询必为精确命中的超集；随后逐一做与原来相同的精确 OBB 判定。
  const index = artifactSpatialIndexOf(allArtifacts);
  const reach = index.maxSolidBuildingRadius;
  if (reach <= 0) return false;
  for (const [px, pz, pr] of pts) {
    queryArtifactIndices(index, px, pz, pr + reach, haulBlockCandidates);
    for (const idx of haulBlockCandidates) {
      const other = index.source[idx]!;
      if (!other.buildingKind || !other.pos || other.artifactId === artifact.artifactId || other.dismantled) continue;
      const bCol = resolveArtifactCollider(other);
      if (!bCol.solid || bCol.shape !== 'obb') continue;
      for (const ob of haulObstaclesForBuilding(other, bCol)) {
        if (resolveCircleVsOBB(px, pz, pr, ob.x, ob.z, ob.hx, ob.hz, ob.rot).hit) {
          return true;
        }
      }
    }
  }
  return false;
};

/** Push a non-building artifact's rotated OBB corners safely outside all solid building walls. */
export const resolveRotatedAgainstBuildings = (
  artifact: SemanticArtifact,
  x: number,
  z: number,
  rot: number,
  allArtifacts: readonly SemanticArtifact[],
): { x: number; z: number; hit: boolean } => {
  if (artifact.buildingKind) return { x, z, hit: false };
  let nx = x;
  let nz = z;
  let anyHit = false;
  for (let iter = 0; iter < 3; iter += 1) {
    let moved = false;
    for (const other of allArtifacts) {
      if (!other.buildingKind || !other.pos || other.artifactId === artifact.artifactId || other.dismantled) continue;
      const bCol = resolveArtifactCollider(other);
      if (!bCol.solid || bCol.shape !== 'obb') continue;
      const pts = colliderSamplePoints(artifact, nx, nz, rot);
      for (const ob of haulObstaclesForBuilding(other, bCol)) {
        for (const [px, pz, pr] of pts) {
          const res = resolveCircleVsOBB(px, pz, pr, ob.x, ob.z, ob.hx, ob.hz, ob.rot);
          if (res.hit) {
            nx += res.x - px;
            nz += res.z - pz;
            anyHit = true;
            moved = true;
          }
        }
      }
    }
    if (!moved) break;
  }
  return { x: nx, z: nz, hit: anyHit };
};

/**
 * P1-22：放置/搬运失败的具体原因（红色预览与 finishHaul 共用）。
 * 返回 null 表示当前位置可以放下。
 */
export const haulPlacementReason = (
  artifact: SemanticArtifact,
  x: number,
  z: number,
  rot: number,
  allArtifacts: readonly SemanticArtifact[],
  opts: { holderPos?: { x: number; y: number; z: number }; now?: number } = {},
): string | null => {
  if (checkHaulPlacementBlocked(artifact, x, z, rot, allArtifacts)) {
    return t('会撞到墙，换个位置放下');
  }
  if (artifact.constraint && artifact.constraint.kind !== 'none') {
    const cv = evaluateConstraint(artifact.constraint, { x, y: 0, z }, opts.holderPos, opts.now ?? Date.now());
    if (cv.status === 'violated') {
      return t('受约束限制（{0}），无法放到这里', artifact.constraint.kind);
    }
  }
  return null;
};

export const surfaceAt = (x: number, z: number): HaulSurface => terrainSurfaceAt(x, z);

export const slopeTanAt = (x: number, z: number, nx: number, nz: number): number =>
  terrainSlopeTanAt(x, z, nx, nz, heightAt);

export const evaluateSession = (
  artifact: SemanticArtifact,
  session: HaulSession,
  participants: Array<{ peerId: PeerId; vitals: ActorVitals; posture?: string; x: number; z: number }>,
  nextX: number,
  nextZ: number,
): HaulSession => {
  const physics = resolveArtifactPhysics(artifact);
  const reach = physics.footprintRadiusM + 3.5;
  const engaged = new Set(session.engagedHelperIds ?? []);
  const helperIds = session.helperIds.filter((id) => {
    if (id === session.leaderId) return false;
    const helper = participants.find((p) => p.peerId === id);
    // 协助的人可能还在赶来：进过范围之后再走开，或倒下，才卸下
    if (!helper) return true;
    if (helper.vitals.state === 'downed') return false;
    const near = Math.hypot(helper.x - session.x, helper.z - session.z) <= reach;
    if (near) engaged.add(id);
    return near || !engaged.has(id);
  });
  const helpers = participants.filter((p) => helperIds.includes(p.peerId) && p.vitals.state !== 'downed' && Math.hypot(p.x - session.x, p.z - session.z) <= reach);
  const leader = participants.find((p) => p.peerId === session.leaderId);
  const crew = [
    ...(leader && leader.vitals.state !== 'downed' ? [leader] : []),
    ...helpers,
  ];
  const physicsResult = evaluateHaulPhysics({
    massKg: physics.massKg,
    participants: crew.map((p) => ({ vitals: p.vitals, posture: p.posture })),
    surface: surfaceAt(session.x, session.z),
    slopeTan: slopeTanAt(session.x, session.z, nextX, nextZ),
  });
  return {
    ...session,
    helperIds,
    engagedHelperIds: helperIds.filter((id) => engaged.has(id)),
    strain01: physicsResult.strain01,
    speedMultiplier: physicsResult.speedMultiplier,
    canMove: physicsResult.canMove,
    totalForce: physicsResult.totalForce,
    loadRatio: physicsResult.loadRatio,
    massKg: physics.massKg,
    hungerDrainPerMin: physicsResult.hungerDrainPerMin,
    ...(physicsResult.canMove ? { x: nextX, z: nextZ } : {}),
  };
};
