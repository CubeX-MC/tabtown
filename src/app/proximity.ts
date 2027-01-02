import { CONTAINER_RANGE_M, GATHER_RANGE_M, heldItemIdOf, PICKUP_RANGE_M, resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { CROP_REACH_M, cropTypeForSeed } from '../../packages/core/src/protocol/farming';
import { FEED_RANGE_M } from '../../packages/core/src/protocol/ecology';
import { REACH } from '../../packages/core/src/protocol/reach';
import { resolveInteractionRadius } from '../../packages/core/src/protocol/traits';
import { REVIVE_RANGE_M } from '../../packages/core/src/protocol/vitals';
import { BELL_REACH_M, HAUL_ASSIST_REACH_M, INTERACT_REACH_M, PORTAL_INTERACT_REACH_M, SIGN_REACH_M } from '../../packages/core/src/protocol/world';
import type { CrosshairSpot } from '../world/crosshairTarget';
import { isPlantableGround, layoutOf } from '../world/layout';
import { chunkCenter } from '../types/world';
import { poseOf } from '../world/ecologyRuntime';
import { actors, type ActorRuntime } from '../state/actors';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey, PeerId } from '../types/protocol';
import { isPortalArtifact } from '../world/directActions';
import { LANDMARKS, portalPosition } from '../world/layout';
import { REMEMBER_REACH_M, type MemoryKeeper } from './memoryKeeper';
import { gateNear } from './portals';
import { seatNear } from './seats';
import {
  nextReachCandidate,
  pickReachCandidate,
  REACH_HYSTERESIS_M,
  sameReachTarget,
  type CurrentReachTarget,
  type ReachCandidate,
} from './reachTargeting';

const INTERACT_RADIUS = INTERACT_REACH_M;
const SIGN_RADIUS = SIGN_REACH_M;
const PICKUP_RADIUS = PICKUP_RANGE_M;
const GATHER_RADIUS = GATHER_RANGE_M;
const CONTAINER_RADIUS = CONTAINER_RANGE_M;
const GATE_CANDIDATE_RADIUS = 3.2;

export type NearbyState = Pick<ReturnType<typeof useTownStore.getState>, 'nearby' | 'nearbyId'>;
export type NearbyKind = NonNullable<NearbyState['nearby']>;

/** Tab 键钉住的目标：只要它还在滞回范围内就保持高亮，不因评分波动自动跳回。 */
let pinnedTarget: CurrentReachTarget<NearbyKind> | null = null;

export const clearPinnedNearbyTarget = (): void => {
  pinnedTarget = null;
};

const collectCandidates = (self: ActorRuntime, chunk: ChunkKey): ReachCandidate<NearbyKind>[] => {
  const { portals, props, artifacts, groundItems, containers, crops, animals, activeHauls } = useTownStore.getState();
  const out: ReachCandidate<NearbyKind>[] = [];
  const dist = (x: number, z: number) => Math.hypot(self.pos.x - x, self.pos.z - z);
  const add = (key: NearbyKind, id: string | null, distance: number, radius: number, priority: number) => {
    if (Number.isFinite(distance)) out.push({ key, id, distance, radius, priority });
  };

  // 传送门（物件或固定门位）
  const portalArt = artifacts.find((a) => isPortalArtifact(a) && a.parentKind === 'chunk_ground' && !a.dismantled && a.pos && dist(a.pos.x, a.pos.z) <= PORTAL_INTERACT_REACH_M);
  const portalDist = portalArt?.pos ? dist(portalArt.pos.x, portalArt.pos.z) : dist(portalPosition(chunk).x, portalPosition(chunk).z);
  if (portalDist <= PORTAL_INTERACT_REACH_M) add('portal', null, portalDist, PORTAL_INTERACT_REACH_M, -4);
  const gate = gateNear(portals, self.pos);
  if (gate) {
    const dFrom = dist(gate.from.x, gate.from.z);
    const dTo = dist(gate.to.x, gate.to.z);
    add('gate', gate.anchor.id, Math.min(dFrom, dTo), GATE_CANDIDATE_RADIUS, -5);
  }

  const livePos = (kind: string, fallback: { x: number; z: number }) =>
    artifacts.find((a) => a.propKind === kind && a.parentKind === 'chunk_ground' && !a.dismantled && a.pos)?.pos ?? fallback;
  const board = livePos('board', LANDMARKS.board);
  add('bulletin', null, dist(board.x, board.z), INTERACT_RADIUS, 5);
  add('library', null, dist(LANDMARKS.libraryDoor.x, LANDMARKS.libraryDoor.z), INTERACT_RADIUS, 5);
  const bell = livePos('bell', LANDMARKS.bell);
  add('bell', null, dist(bell.x, bell.z), BELL_REACH_M, 5);
  const stall = livePos('stall', LANDMARKS.stall);
  add('turing', null, dist(stall.x, stall.z), INTERACT_RADIUS, 5);
  const notebox = livePos('notebox', LANDMARKS.noteBox);
  add('notebox', null, dist(notebox.x, notebox.z), INTERACT_RADIUS, 5);

  // 语义物件：统一用 interactionRadius ?? REACH.artifact，按 距离/半径 归一化评分。
  for (const a of artifacts) {
    if (a.dismantled || a.parentKind !== 'chunk_ground' || !a.pos || isPortalArtifact(a)) continue;
    add('artifact', a.artifactId, dist(a.pos.x, a.pos.z), resolveInteractionRadius(a), 0);
  }
  for (const crop of crops) add('crop', crop.id, dist(crop.x, crop.z), CROP_REACH_M, 3);
  for (const a of animals) {
    if (!a.alive) continue;
    const p = poseOf(a);
    add('animal', a.id, dist(p.x, p.z), FEED_RANGE_M, 3);
  }
  for (const g of groundItems) add('pickup', g.id, dist(g.pos.x, g.pos.z), PICKUP_RADIUS, 2);
  for (const c of containers) add('container', c.id, dist(c.pos.x, c.pos.z), CONTAINER_RADIUS, 2);
  for (const a of actors.values()) {
    if (a.id === self.id || self.vitalState === 'downed') continue;
    if (a.vitalState !== 'downed' && a.hp !== 0) continue;
    add('revive', a.id, dist(a.pos.x, a.pos.z), REVIVE_RANGE_M, 2);
  }
  for (const h of activeHauls) {
    if (h.leaderId === self.ownerPeerId) continue;
    add('haul', h.artifactId, dist(h.x, h.z), HAUL_ASSIST_REACH_M, 3);
  }
  for (const p of props) {
    if ((p.prefabId === 'lighthouse' || p.prefabId === 'knowledge_pavilion') && p.activationState !== 'blueprint' && stageOf(p) !== 'forgotten') {
      add('landmark', p.id, dist(p.pos.x, p.pos.z), INTERACT_RADIUS, 5);
    }
    if (p.prefabId === 'signpost' && p.creatorPeerId === self.ownerPeerId && stageOf(p) !== 'forgotten') {
      add('sign', p.id, dist(p.pos.x, p.pos.z), SIGN_RADIUS, 5);
    }
  }
  for (const n of resourceNodesForChunk(chunk)) add('gather', n.itemId, dist(n.pos.x, n.pos.z), GATHER_RADIUS, 4);
  if (self.pose !== 'sit') {
    const seat = seatNear(self);
    if (seat) add('seat', null, Math.hypot(self.pos.x - seat.x, self.pos.z - seat.z), REACH.seat, 1);
  }
  return out;
};

/** 3D/1P 准星可瞄、但没有自己网格判定的交互点。 */
export const crosshairSpots = (self: ActorRuntime, chunk: ChunkKey, keeper: MemoryKeeper): CrosshairSpot[] => {
  const { portals, props, activeHauls } = useTownStore.getState();
  const out: CrosshairSpot[] = [];
  const add = (key: CrosshairSpot['key'], id: string | null, at: { x: number; z: number }, reach: number) =>
    out.push({ key, id, x: at.x, z: at.z, reach });

  // 放在最前：同一位置上，风化待铭记优先于改写（与 findNearby 一致）。
  const ruin = keeper.decayingNear(self.pos);
  if (ruin) add('ruin', ruin.id, ruin.pos, REMEMBER_REACH_M);
  // 图书馆墙体右键本身无动作，认门口。
  add('library', null, LANDMARKS.libraryDoor, INTERACT_RADIUS);
  for (const anchor of portals) {
    if (anchor.activationState !== 'active') continue;
    for (const end of [anchor.sourcePos, anchor.targetPos]) add('gate', anchor.id, end, GATE_CANDIDATE_RADIUS);
  }
  for (const h of activeHauls) {
    if (h.leaderId !== self.ownerPeerId) add('haul', h.artifactId, h, HAUL_ASSIST_REACH_M);
  }
  for (const p of props) {
    if (stageOf(p) === 'forgotten') continue;
    if ((p.prefabId === 'lighthouse' || p.prefabId === 'knowledge_pavilion') && p.activationState !== 'blueprint') {
      add('landmark', p.id, p.pos, INTERACT_RADIUS);
    }
    if (p.prefabId === 'signpost' && p.creatorPeerId === self.ownerPeerId) add('sign', p.id, p.pos, SIGN_RADIUS);
  }
  if (self.pose !== 'sit') {
    const center = chunkCenter(chunk);
    for (const s of layoutOf(chunk).seats) add('seat', null, { x: s.x + center.x, z: s.z + center.z }, REACH.seat);
  }
  return out;
};

/** 身边可以按 F 使用的东西；按 距离/半径 归一化评分，当前目标享 0.3m 滞回（P1-6 / P1-7）。 */
export const findNearby = (self: ActorRuntime, chunk: ChunkKey, keeper: MemoryKeeper): NearbyState => {
  const ruin = keeper.decayingNear(self.pos);
  if (ruin) return { nearby: 'ruin', nearbyId: ruin.id };

  const state = useTownStore.getState();
  const current: CurrentReachTarget<NearbyKind> | null = state.nearby ? { key: state.nearby, id: state.nearbyId } : null;
  // 外部（右键/测试）改写 nearby 时，旧的 Tab 钉住立即失效。
  if (pinnedTarget && !sameReachTarget(current, pinnedTarget)) pinnedTarget = null;

  const candidates = collectCandidates(self, chunk);
  if (pinnedTarget) {
    const pinned = candidates.find((c) => sameReachTarget(pinnedTarget, c));
    if (pinned && pinned.distance <= pinned.radius + REACH_HYSTERESIS_M) {
      return { nearby: pinned.key, nearbyId: pinned.id ?? null };
    }
    pinnedTarget = null;
  }
  const chosen = pickReachCandidate(candidates, current);
  if (chosen) return { nearby: chosen.key, nearbyId: chosen.id ?? null };

  // 没有够得着的目标时，才考虑在脚前播种。
  const heldId = heldItemIdOf(state.inventory);
  if (heldId && cropTypeForSeed(heldId)) {
    const px = self.pos.x + Math.sin(self.rotY) * 1.4;
    const pz = self.pos.z + Math.cos(self.rotY) * 1.4;
    if (isPlantableGround(px, pz) && !state.crops.some((c) => Math.hypot(c.x - px, c.z - pz) < 0.9)) {
      return { nearby: 'plant', nearbyId: heldId };
    }
  }
  return { nearby: null, nearbyId: null };
};

/**
 * P1-7：按 switchTarget 键切换附近目标。
 * 按归一化评分列出所有够得着的候选，选中当前目标的下一个并钉住；没有候选时返回 null。
 */
export const cycleNearbyTarget = (self: ActorRuntime, chunk: ChunkKey): NearbyState | null => {
  const state = useTownStore.getState();
  const current: CurrentReachTarget<NearbyKind> | null = state.nearby && state.nearby !== 'plant' && state.nearby !== 'ruin'
    ? { key: state.nearby, id: state.nearbyId }
    : null;
  const candidates = collectCandidates(self, chunk);
  const next = nextReachCandidate(candidates, current);
  if (!next) {
    pinnedTarget = null;
    return null;
  }
  pinnedTarget = { key: next.key, id: next.id ?? null };
  return { nearby: next.key, nearbyId: next.id ?? null };
};

export interface Neighbor {
  id: string;
  name: string;
}

/** 某半径内的角色，由近及远。迷雾模式下连同真人一起列出，否则名单本身就会泄露身份 */
export const charactersWithin = (self: ActorRuntime, radius: number, isHidden: (id: PeerId) => boolean, includesHumans: boolean): Neighbor[] =>
  [...actors.values()]
    .filter((a) => a.id !== self.id && a.kind !== 'sprite' && (includesHumans || a.kind !== 'human') && !isHidden(a.ownerPeerId))
    .map((a) => ({ id: a.id, name: a.name, dist: Math.hypot(a.pos.x - self.pos.x, a.pos.z - self.pos.z) }))
    .filter((a) => a.dist <= radius)
    .sort((a, b) => a.dist - b.dist)
    .map(({ id, name }) => ({ id, name }));
