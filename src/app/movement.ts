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
const STUCK_RATIO = 0.15;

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
  if (dist < ARRIVE_DISTANCE) return 'arrived';
  const pace = Math.min(speed, dist / Math.max(dt, 1e-3));
  const moved = step(actor, dx / dist, dz / dist, pace, dt);
  return moved < pace * dt * STUCK_RATIO ? 'stuck' : 'moving';
};
