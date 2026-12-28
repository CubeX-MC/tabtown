import { actors, type ActorRuntime } from '../state/actors';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';
import { chunkAt, chunkCenter } from '../types/world';
import { layoutOf } from '../world/layout';
import type { SeatSpot } from './body';

const SEAT_REACH_M = 1.7;
const TAKEN_M = 0.55;

/** 伸手可及、没有人坐的座位：长椅，或屋里的凳子与床沿 */
export const seatNear = (self: ActorRuntime): SeatSpot | null => {
  const center = chunkCenter(chunkAt(self.pos));
  const indoors = layoutOf(chunkAt(self.pos)).seats.map((s) => ({ x: s.x + center.x, z: s.z + center.z, rotY: s.rotY }));
  const benches = useTownStore.getState().props
    .filter((p) => p.prefabId === 'bench' && stageOf(p) !== 'forgotten')
    .flatMap((p) => [-0.42, 0.42].map((side) => ({ x: p.pos.x + Math.cos(p.rotY) * side, z: p.pos.z - Math.sin(p.rotY) * side, rotY: p.rotY })));
  const gap = (s: SeatSpot) => Math.hypot(s.x - self.pos.x, s.z - self.pos.z);
  const isFree = (s: SeatSpot) => [...actors.values()].every((a) => a === self || Math.hypot(a.pos.x - s.x, a.pos.z - s.z) > TAKEN_M);
  return [...indoors, ...benches].filter((s) => gap(s) < SEAT_REACH_M && isFree(s)).sort((a, b) => gap(a) - gap(b))[0] ?? null;
};
