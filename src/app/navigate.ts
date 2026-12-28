import { findRoute, type Waypoint } from '../world/route';
import { moveToward, type Mover, type MoveTarget } from './movement';

export interface Walker {
  actor: Mover;
  /** 受阻后算出的绕行路线，最后一站就是原目标 */
  route: Waypoint[];
}

/** 朝目标走一步；受阻时绕行一次，绕不过去才放弃。返回是否还在路上 */
export const advance = (walker: Walker, target: MoveTarget, speed: number, dt: number): boolean => {
  const goal = walker.route.at(-1);
  if (goal && (goal.x !== target.x || goal.z !== target.z)) walker.route = []; // 中途换了目标
  const result = moveToward(walker.actor, walker.route[0] ?? target, speed, dt);
  if (result === 'arrived' && walker.route.length > 1) walker.route = walker.route.slice(1);
  else if (result === 'stuck' && !walker.route.length) walker.route = findRoute(walker.actor.pos, target) ?? [];
  else return result === 'moving';
  return walker.route.length > 0;
};
