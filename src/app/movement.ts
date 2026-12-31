import type { ActorRuntime } from '../state/actors';
import { resolveCollisions } from '../world/layout';
import { lerpAngle } from '../world/interpolation';

/** 能走动的东西：角色，或者一只猫 */
export type Mover = Pick<ActorRuntime, 'pos' | 'rotY'>;

export interface MoveTarget {
  x: number;
  z: number;
}

const ARRIVE_DISTANCE = 0.35;
const TURN_RATE = 12;
/** Sliding progress window (seconds) used to separate a genuine block from normal wall-sliding jitter. */
export const MOTION_WINDOW_S = 1.8;
export const MOTION_MIN_WINDOW_S = 1.2;
const MIN_NET_RATIO = 0.08;
const OSCILLATION_NET_RATIO = 0.25;
const OSCILLATION_REVERSALS = 3;

interface MotionSample {
  t: number;
  x: number;
  z: number;
  intended: number;
}

interface MotionProgress {
  targetKey?: string;
  elapsed: number;
  samples: MotionSample[];
  lastMoveDir: { x: number; z: number } | null;
  reversals: number[];
}

const motionProgress = new WeakMap<Mover, MotionProgress>();

/** Clears sliding-window state (useful after a teleport/respawn and in deterministic tests). */
export const resetMotionProgress = (actor: Mover): void => {
  motionProgress.delete(actor);
};

const observeMotion = (
  actor: Mover,
  before: { x: number; z: number },
  target: MoveTarget,
  intended: number,
  dt: number,
): boolean => {
  let progress = motionProgress.get(actor);
  if (!progress) {
    progress = { elapsed: 0, samples: [], lastMoveDir: null, reversals: [] };
    motionProgress.set(actor, progress);
  }
  const key = `${target.x},${target.z}`;
  if (progress.targetKey !== key) {
    progress.targetKey = key;
    progress.elapsed = 0;
    progress.samples = [{ t: 0, x: before.x, z: before.z, intended: 0 }];
    progress.lastMoveDir = null;
    progress.reversals = [];
  } else if (!progress.samples.length) {
    progress.samples.push({ t: progress.elapsed, x: before.x, z: before.z, intended: 0 });
  }
  progress.elapsed += dt;
  progress.samples.push({ t: progress.elapsed, x: actor.pos.x, z: actor.pos.z, intended });
  const cutoff = progress.elapsed - MOTION_WINDOW_S;
  while (progress.samples.length > 2 && progress.samples[1]!.t < cutoff) progress.samples.shift();
  progress.reversals = progress.reversals.filter((t) => t >= cutoff);

  const mx = actor.pos.x - before.x;
  const mz = actor.pos.z - before.z;
  const moved = Math.hypot(mx, mz);
  if (moved > 0.02) {
    const nx = mx / moved;
    const nz = mz / moved;
    if (progress.lastMoveDir && nx * progress.lastMoveDir.x + nz * progress.lastMoveDir.z < -0.35) {
      progress.reversals.push(progress.elapsed);
    }
    progress.lastMoveDir = { x: nx, z: nz };
  }

  const oldest = progress.samples[0]!;
  const span = progress.elapsed - oldest.t;
  const net = Math.hypot(actor.pos.x - oldest.x, actor.pos.z - oldest.z);
  const intendedWindow = progress.samples.reduce((sum, sample) => sum + sample.intended, 0);
  const ratio = intendedWindow > 1e-6 ? net / intendedWindow : 1;
  if (span >= MOTION_MIN_WINDOW_S) {
    if (ratio < MIN_NET_RATIO) return true;
    if (progress.reversals.length >= OSCILLATION_REVERSALS && ratio < OSCILLATION_NET_RATIO) return true;
  }
  return progress.reversals.length >= OSCILLATION_REVERSALS + 2;
};

let collisionBlockObserver: ((actor: Mover, blockerId: string | null) => void) | null = null;
export const setCollisionBlockObserver = (fn: ((actor: Mover, blockerId: string | null) => void) | null): void => {
  collisionBlockObserver = fn;
};

const step = (actor: Mover, dx: number, dz: number, speed: number, dt: number, ignoreIds?: ReadonlySet<string>): number => {
  const from = actor.pos;
  const intended = speed * dt;
  const next = resolveCollisions(from.x + dx * intended, from.z + dz * intended, undefined, from.y, ignoreIds ? { ignoreIds } : undefined);
  const moved = Math.hypot(next.x - from.x, next.z - from.z);
  if (collisionBlockObserver && intended > 0.01 && moved < intended * 0.2) {
    collisionBlockObserver(actor, 'solid_obstacle');
  }
  actor.pos.x = next.x;
  actor.pos.z = next.z;
  actor.rotY = lerpAngle(actor.rotY, Math.atan2(dx, dz), Math.min(1, TURN_RATE * dt));
  return moved;
};

/** 方向输入移动；长度超过 1 的向量会被归一化，斜向不会更快 */
export const moveByDirection = (actor: Mover, dx: number, dz: number, speed: number, dt: number, ignoreIds?: ReadonlySet<string>): void => {
  const length = Math.hypot(dx, dz);
  if (length < 0.05) return;
  const scale = Math.min(1, length);
  step(actor, dx / length, dz / length, speed * scale, dt, ignoreIds);
};

export type MoveResult = 'moving' | 'arrived' | 'stuck';

/** 朝目标直走，遇障碍沿边滑动；几乎不动时报告 stuck 由调用方改道 */
export const moveToward = (actor: Mover, target: MoveTarget, speed: number, dt: number): MoveResult => {
  const dx = target.x - actor.pos.x;
  const dz = target.z - actor.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist < ARRIVE_DISTANCE) {
    resetMotionProgress(actor);
    return 'arrived';
  }
  const pace = Math.min(speed, dist / Math.max(dt, 1e-3));
  const before = { x: actor.pos.x, z: actor.pos.z };
  const moved = step(actor, dx / dist, dz / dist, pace, dt);
  const intended = pace * dt;
  // Exact zero displacement still reports blocked immediately (head-on wall).
  if (moved < 1e-6 && intended > 0.01) return 'stuck';
  // Tiny sliding frames are no longer treated as stuck in isolation; judge net
  // displacement + direction reversals across a ~1.8s sliding window instead.
  return observeMotion(actor, before, target, intended, Math.max(0, dt)) ? 'stuck' : 'moving';
};
