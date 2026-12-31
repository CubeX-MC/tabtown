import { CONTAINER_RANGE_M, GATHER_RANGE_M, heldItemIdOf, PICKUP_RANGE_M, resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { CROP_REACH_M, cropTypeForSeed } from '../../packages/core/src/protocol/farming';
import { FEED_RANGE_M } from '../../packages/core/src/protocol/ecology';
import { ARTIFACT_REACH_M } from '../../packages/core/src/protocol/v2_1';
import { REVIVE_RANGE_M } from '../../packages/core/src/protocol/vitals';
import { HAUL_ASSIST_REACH_M, INTERACT_REACH_M, PORTAL_INTERACT_REACH_M, SIGN_REACH_M } from '../../packages/core/src/protocol/world';
import { isPlantableGround } from '../world/layout';
import { poseOf } from '../world/ecologyRuntime';
import { actors, type ActorRuntime } from '../state/actors';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey, PeerId } from '../types/protocol';
import { isPortalArtifact } from '../world/directActions';
import { LANDMARKS, portalPosition } from '../world/layout';
import type { MemoryKeeper } from './memoryKeeper';
import { gateNear } from './portals';
import { seatNear } from './seats';
import { BELL_REACH_M } from './voice';

const INTERACT_RADIUS = INTERACT_REACH_M;
const SIGN_RADIUS = SIGN_REACH_M;
const ARTIFACT_RADIUS = ARTIFACT_REACH_M;
const PICKUP_RADIUS = PICKUP_RANGE_M;
const GATHER_RADIUS = GATHER_RANGE_M;
const CONTAINER_RADIUS = CONTAINER_RANGE_M;

export type NearbyState = Pick<ReturnType<typeof useTownStore.getState>, 'nearby' | 'nearbyId'>;

/** 身边可以按 E 使用的东西；快要消失的旧物优先 */
export const findNearby = (self: ActorRuntime, chunk: ChunkKey, keeper: MemoryKeeper): NearbyState => {
  const near = (p: { x: number; z: number }, radius = INTERACT_RADIUS) => Math.hypot(self.pos.x - p.x, self.pos.z - p.z) < radius;
  const { portals, props, artifacts, groundItems, containers, crops, animals, inventory } = useTownStore.getState();
  const heldId = heldItemIdOf(inventory);
  const crop = crops
    .map((c) => ({ c, d: Math.hypot(self.pos.x - c.x, self.pos.z - c.z) }))
    .filter((x) => x.d <= CROP_REACH_M)
    .sort((a, b) => a.d - b.d)[0]?.c;
  const beast = animals
    .filter((a) => a.alive)
    .map((a) => {
      const p = poseOf(a);
      return { a, d: Math.hypot(self.pos.x - p.x, self.pos.z - p.z) };
    })
    .filter((x) => x.d <= FEED_RANGE_M)
    .sort((a, b) => a.d - b.d)[0]?.a;
  const ruin = keeper.decayingNear(self.pos);
  if (ruin) return { nearby: 'ruin', nearbyId: ruin.id };
  const livePos = (kind: string, fallback: { x: number; z: number }) =>
    artifacts.find((a) => a.propKind === kind && a.parentKind === 'chunk_ground' && !a.dismantled && a.pos)?.pos ?? fallback;
  const nearPortalArt = artifacts.some(
    (a) => isPortalArtifact(a) && a.parentKind === 'chunk_ground' && !a.dismantled && a.pos && near(a.pos, PORTAL_INTERACT_REACH_M),
  );
  if (nearPortalArt || near(portalPosition(chunk), PORTAL_INTERACT_REACH_M)) return { nearby: 'portal', nearbyId: null };
  const gate = gateNear(portals, self.pos);
  if (gate) return { nearby: 'gate', nearbyId: gate.anchor.id };
  if (near(livePos('board', LANDMARKS.board))) return { nearby: 'bulletin', nearbyId: null };
  if (near(LANDMARKS.libraryDoor)) return { nearby: 'library', nearbyId: null };
  if (near(livePos('bell', LANDMARKS.bell), BELL_REACH_M)) return { nearby: 'bell', nearbyId: null };
  // Unified v3.6 media stations (Gramophone, Lectern, Bookshelf, Archive Desk) & loose relics take priority over broad 4m landmarks
  const mediaArt = artifacts
    .filter((a) => (a.station?.kind === 'gramophone' || a.station?.kind === 'lectern' || a.station?.kind === 'bookshelf' || a.station?.kind === 'archive_desk' || a.relic) && a.pos && near(a.pos, ARTIFACT_RADIUS))
    .map((a) => ({ a, d: Math.hypot(self.pos.x - a.pos!.x, self.pos.z - a.pos!.z) }))
    .sort((x, y) => x.d - y.d)[0]?.a;
  if (mediaArt) return { nearby: 'artifact', nearbyId: mediaArt.artifactId };
  if (near(livePos('stall', LANDMARKS.stall))) return { nearby: 'turing', nearbyId: null };
  if (near(livePos('notebox', LANDMARKS.noteBox))) return { nearby: 'notebox', nearbyId: null };
  const nearestArt = artifacts
    .filter((a) => a.parentKind === 'chunk_ground' && a.pos && near(a.pos, ARTIFACT_RADIUS))
    .map((a) => ({ a, d: Math.hypot(self.pos.x - a.pos!.x, self.pos.z - a.pos!.z) }))
    .sort((x, y) => x.d - y.d)[0]?.a;
  const stationNear = nearestArt && (nearestArt.station?.kind === 'smelter' || nearestArt.station?.kind === 'workbench' || nearestArt.catalogId === 'cooking_stove' || nearestArt.catalogId === 'craft_workbench');
  if (stationNear && nearestArt) return { nearby: 'artifact', nearbyId: nearestArt.artifactId };
  const landmark = props.find((p) => (p.prefabId === 'lighthouse' || p.prefabId === 'knowledge_pavilion') && p.activationState !== 'blueprint' && stageOf(p) !== 'forgotten' && near(p.pos));
  if (landmark) return { nearby: 'landmark', nearbyId: landmark.id };
  const sign = props.find((p) => p.prefabId === 'signpost' && p.creatorPeerId === self.ownerPeerId && stageOf(p) !== 'forgotten' && near(p.pos, SIGN_RADIUS));
  if (sign) return { nearby: 'sign', nearbyId: sign.id };
  const downed = [...actors.values()]
    .filter((a) => a.id !== self.id && (a.vitalState === 'downed' || a.hp === 0) && near(a.pos, REVIVE_RANGE_M))
    .sort((a, b) => Math.hypot(self.pos.x - a.pos.x, self.pos.z - a.pos.z) - Math.hypot(self.pos.x - b.pos.x, self.pos.z - b.pos.z))[0];
  if (downed && self.vitalState !== 'downed') return { nearby: 'revive', nearbyId: downed.id };
  const drop = groundItems
    .filter((g) => near(g.pos, PICKUP_RADIUS))
    .map((g) => ({ g, d: Math.hypot(self.pos.x - g.pos.x, self.pos.z - g.pos.z) }))
    .sort((x, y) => x.d - y.d)[0]?.g;
  if (drop) return { nearby: 'pickup', nearbyId: drop.id };
  const box = containers
    .filter((c) => near(c.pos, CONTAINER_RADIUS))
    .map((c) => ({ c, d: Math.hypot(self.pos.x - c.pos.x, self.pos.z - c.pos.z) }))
    .sort((x, y) => x.d - y.d)[0]?.c;
  if (box) return { nearby: 'container', nearbyId: box.id };
  const haul = useTownStore.getState().activeHauls.find((h) => h.leaderId !== self.ownerPeerId && Math.hypot(self.pos.x - h.x, self.pos.z - h.z) < HAUL_ASSIST_REACH_M);
  if (haul) return { nearby: 'haul', nearbyId: haul.artifactId };
  if (self.pose !== 'sit' && seatNear(self)) return { nearby: 'seat', nearbyId: null };
  if (nearestArt) return { nearby: 'artifact', nearbyId: nearestArt.artifactId };
  const node = resourceNodesForChunk(chunk)
    .filter((n) => near(n.pos, GATHER_RADIUS))
    .map((n) => ({ n, d: Math.hypot(self.pos.x - n.pos.x, self.pos.z - n.pos.z) }))
    .sort((x, y) => x.d - y.d)[0]?.n;
  if (crop) return { nearby: 'crop', nearbyId: crop.id };
  if (beast) return { nearby: 'animal', nearbyId: beast.id };
  if (heldId && cropTypeForSeed(heldId)) {
    const px = self.pos.x + Math.sin(self.rotY) * 1.4;
    const pz = self.pos.z + Math.cos(self.rotY) * 1.4;
    if (isPlantableGround(px, pz) && !crops.some((c) => Math.hypot(c.x - px, c.z - pz) < 0.9)) {
      return { nearby: 'plant', nearbyId: heldId };
    }
  }
  if (node) return { nearby: 'gather', nearbyId: node.itemId };
  return { nearby: self.pose !== 'sit' && seatNear(self) ? 'seat' : null, nearbyId: null };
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
