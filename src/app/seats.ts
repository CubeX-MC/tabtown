import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { actors, type ActorRuntime } from '../state/actors';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { chunkAt, chunkCenter } from '../types/world';
import { layoutOf } from '../world/layout';
import type { SeatSpot } from './body';

const SEAT_REACH_M = 1.7;
const TAKEN_M = 0.55;
export const SEAT_STAND_UP_M = 0.7;

/** Compute canonical world-space seat spots for a bench/chair/stool using live `artifact.rot` (+Z forward). */
export const seatSpotsForArtifact = (artifact: SemanticArtifact): SeatSpot[] => {
  if (artifact.parentKind !== 'chunk_ground' || !artifact.pos || artifact.dismantled) return [];
  if (resolveArtifactPhysics(artifact).durability <= 0) return [];
  const rot = Number.isFinite(artifact.rot) ? (artifact.rot as number) : 0;
  const kind = artifact.propKind ?? artifact.catalogId ?? '';
  if (kind === 'bench') {
    return [-0.42, 0.42].map((side) => ({
      x: artifact.pos!.x + Math.cos(rot) * side,
      z: artifact.pos!.z - Math.sin(rot) * side,
      rotY: rot,
      artifactId: artifact.artifactId,
    }));
  }
  if (kind === 'chair' || kind === 'stool') {
    return [{
      x: artifact.pos.x,
      z: artifact.pos.z,
      rotY: rot,
      artifactId: artifact.artifactId,
    }];
  }
  return [];
};

/** Compute front stand-up world position directly in front (+Z rotated by seat yaw) of a seat. */
export const standUpPositionForSeat = (seat: Pick<SeatSpot, 'x' | 'z' | 'rotY'>, distM = SEAT_STAND_UP_M): { x: number; z: number } => ({
  x: seat.x + Math.sin(seat.rotY) * distM,
  z: seat.z + Math.cos(seat.rotY) * distM,
});

/** 伸手可及、没有人坐的座位：长椅、凳子，或屋里的座位与床沿 */
export const seatNear = (self: ActorRuntime): SeatSpot | null => {
  const center = chunkCenter(chunkAt(self.pos));
  const indoors = layoutOf(chunkAt(self.pos)).seats.map((s) => ({ x: s.x + center.x, z: s.z + center.z, rotY: s.rotY }));
  const artifactSeats = useTownStore.getState().artifacts.flatMap(seatSpotsForArtifact);
  const seenPropIds = new Set(useTownStore.getState().artifacts.filter((a) => a.artifactId.startsWith('prop_')).map((a) => a.artifactId.slice(5)));
  const legacyBenches = useTownStore.getState().props
    .filter((p) => p.prefabId === 'bench' && !seenPropIds.has(p.id) && stageOf(p) !== 'forgotten')
    .flatMap((p) => [-0.42, 0.42].map((side) => ({
      x: p.pos.x + Math.cos(p.rotY) * side,
      z: p.pos.z - Math.sin(p.rotY) * side,
      rotY: p.rotY,
      artifactId: `prop_${p.id}`,
    })));
  const gap = (s: SeatSpot) => Math.hypot(s.x - self.pos.x, s.z - self.pos.z);
  const isFree = (s: SeatSpot) => [...actors.values()].every((a) => a === self || Math.hypot(a.pos.x - s.x, a.pos.z - s.z) > TAKEN_M);
  return [...indoors, ...artifactSeats, ...legacyBenches].filter((s) => gap(s) < SEAT_REACH_M && isFree(s)).sort((a, b) => gap(a) - gap(b))[0] ?? null;
};
