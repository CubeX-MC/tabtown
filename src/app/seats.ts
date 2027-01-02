import { isArtifactSolid } from '../../packages/core/src/protocol/artifactSolid';
import { REACH } from '../../packages/core/src/protocol/reach';
import { actors, type ActorRuntime } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { chunkAt, chunkCenter } from '../types/world';
import { layoutOf } from '../world/layout';
import type { SeatSpot } from './body';

const SEAT_REACH_M = REACH.seat;
const TAKEN_M = 0.55;
export const SEAT_STAND_UP_M = 0.7;

/** Compute canonical world-space seat spots for a bench/chair/stool using live `artifact.rot` (+Z forward). */
export const seatSpotsForArtifact = (artifact: SemanticArtifact, now = Date.now()): SeatSpot[] => {
  if (!isArtifactSolid(artifact, now)) return [];
  if (!artifact.pos) return [];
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
export const seatNear = (self: ActorRuntime, aim: { x: number; z: number } = self.pos): SeatSpot | null => {
  const center = chunkCenter(chunkAt(self.pos));
  const indoors = layoutOf(chunkAt(self.pos)).seats.map((s) => ({ x: s.x + center.x, z: s.z + center.z, rotY: s.rotY }));
  // P5: artifact seats (seed benches, built chairs/stools) are the only world-seat source.
  const artifactSeats = useTownStore.getState().artifacts.flatMap(seatSpotsForArtifact);
  const gap = (s: SeatSpot) => Math.hypot(s.x - self.pos.x, s.z - self.pos.z);
  const aimGap = (s: SeatSpot) => Math.hypot(s.x - aim.x, s.z - aim.z);
  const isFree = (s: SeatSpot) => [...actors.values()].every((a) => a === self || Math.hypot(a.pos.x - s.x, a.pos.z - s.z) > TAKEN_M);
  return [...indoors, ...artifactSeats].filter((s) => gap(s) < SEAT_REACH_M && isFree(s)).sort((a, b) => aimGap(a) - aimGap(b))[0] ?? null;
};
