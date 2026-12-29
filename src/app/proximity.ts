import { resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { actors, type ActorRuntime } from '../state/actors';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey, PeerId } from '../types/protocol';
import { LANDMARKS, portalPosition } from '../world/layout';
import type { MemoryKeeper } from './memoryKeeper';
import { gateNear } from './portals';
import { seatNear } from './seats';
import { BELL_REACH_M } from './voice';

const INTERACT_RADIUS = 4;
const SIGN_RADIUS = 2.6;
const ARTIFACT_RADIUS = 2.6;
const PICKUP_RADIUS = 2.6;
const GATHER_RADIUS = 2.8;
const CONTAINER_RADIUS = 2.6;

export type NearbyState = Pick<ReturnType<typeof useTownStore.getState>, 'nearby' | 'nearbyId'>;

/** 身边可以按 E 使用的东西；快要消失的旧物优先 */
export const findNearby = (self: ActorRuntime, chunk: ChunkKey, keeper: MemoryKeeper): NearbyState => {
  const near = (p: { x: number; z: number }, radius = INTERACT_RADIUS) => Math.hypot(self.pos.x - p.x, self.pos.z - p.z) < radius;
  const { portals, props, artifacts, groundItems, containers } = useTownStore.getState();
  const ruin = keeper.decayingNear(self.pos);
  if (ruin) return { nearby: 'ruin', nearbyId: ruin.id };
  if (near(portalPosition(chunk))) return { nearby: 'portal', nearbyId: null };
  const gate = gateNear(portals, self.pos);
  if (gate) return { nearby: 'gate', nearbyId: gate.anchor.id };
  if (near(LANDMARKS.board)) return { nearby: 'bulletin', nearbyId: null };
  if (near(LANDMARKS.libraryDoor)) return { nearby: 'library', nearbyId: null };
  if (near(LANDMARKS.bell, BELL_REACH_M)) return { nearby: 'bell', nearbyId: null };
  if (near(LANDMARKS.stall)) return { nearby: 'turing', nearbyId: null };
  if (near(LANDMARKS.noteBox)) return { nearby: 'notebox', nearbyId: null };
  const landmark = props.find((p) => (p.prefabId === 'lighthouse' || p.prefabId === 'knowledge_pavilion') && p.activationState !== 'blueprint' && stageOf(p) !== 'forgotten' && near(p.pos));
  if (landmark) return { nearby: 'landmark', nearbyId: landmark.id };
  const sign = props.find((p) => p.prefabId === 'signpost' && p.creatorPeerId === self.ownerPeerId && stageOf(p) !== 'forgotten' && near(p.pos, SIGN_RADIUS));
  if (sign) return { nearby: 'sign', nearbyId: sign.id };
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
  const nearestArt = artifacts
    .filter((a) => a.parentKind === 'chunk_ground' && a.pos && near(a.pos, ARTIFACT_RADIUS))
    .map((a) => ({ a, d: Math.hypot(self.pos.x - a.pos!.x, self.pos.z - a.pos!.z) }))
    .sort((x, y) => x.d - y.d)[0]?.a;
  if (nearestArt) return { nearby: 'artifact', nearbyId: nearestArt.artifactId };
  const node = resourceNodesForChunk(chunk)
    .filter((n) => near(n.pos, GATHER_RADIUS))
    .map((n) => ({ n, d: Math.hypot(self.pos.x - n.pos.x, self.pos.z - n.pos.z) }))
    .sort((x, y) => x.d - y.d)[0]?.n;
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
