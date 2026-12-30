import type { AnimalRecord } from '../../packages/core/src/protocol/ecology';
import { resolveCollisions } from './layout';

export interface LivePose {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

/** Local interpolated animal poses. Never written to Yjs. */
export const liveAnimalPoses = new Map<string, LivePose>();

export const poseOf = (animal: AnimalRecord): LivePose => {
  const cur = liveAnimalPoses.get(animal.id);
  if (cur) return cur;
  const next = { x: animal.x, z: animal.z, tx: animal.x, tz: animal.z };
  liveAnimalPoses.set(animal.id, next);
  return next;
};

export const setWaypoint = (id: string, x: number, z: number): void => {
  const cur = liveAnimalPoses.get(id) ?? { x, z, tx: x, tz: z };
  cur.tx = x;
  cur.tz = z;
  liveAnimalPoses.set(id, cur);
};

export const stepPose = (id: string, dt: number, speed = 1.35): LivePose | undefined => {
  const cur = liveAnimalPoses.get(id);
  if (!cur) return undefined;
  const dx = cur.tx - cur.x;
  const dz = cur.tz - cur.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.04) {
    cur.x = cur.tx;
    cur.z = cur.tz;
    return cur;
  }
  const step = Math.min(dist, speed * Math.max(0, dt));
  const rawX = cur.x + (dx / dist) * step;
  const rawZ = cur.z + (dz / dist) * step;
  const resolved = resolveCollisions(rawX, rawZ, 0.35, 0);
  const blocked = Math.hypot(resolved.x - rawX, resolved.z - rawZ) > 0.02;
  if (blocked && Math.hypot(resolved.x - cur.x, resolved.z - cur.z) < step * 0.25) {
    // Tangent slide steer around obstacle instead of clipping or freezing
    const tx = -dz / dist;
    const tz = dx / dist;
    const left = resolveCollisions(cur.x + tx * step, cur.z + tz * step, 0.35, 0);
    const right = resolveCollisions(cur.x - tx * step, cur.z - tz * step, 0.35, 0);
    const pick = Math.hypot(left.x - cur.tx, left.z - cur.tz) <= Math.hypot(right.x - cur.tx, right.z - cur.tz) ? left : right;
    cur.x = pick.x;
    cur.z = pick.z;
  } else {
    cur.x = resolved.x;
    cur.z = resolved.z;
  }
  return cur;
};

export const syncSeedPoses = (animals: readonly AnimalRecord[]): void => {
  const live = new Set(animals.filter((a) => a.alive).map((a) => a.id));
  for (const id of [...liveAnimalPoses.keys()]) {
    if (!live.has(id)) liveAnimalPoses.delete(id);
  }
  for (const animal of animals) {
    if (!animal.alive) continue;
    if (!liveAnimalPoses.has(animal.id)) poseOf(animal);
  }
};
