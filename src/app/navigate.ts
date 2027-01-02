import type { NavPathResult } from '../../packages/core/src/agent/pathfinding';
import { findRouteResult, type RouteOptions, type Waypoint } from '../world/route';
import { moveToward, type Mover, type MoveTarget } from './movement';

export interface Walker {
  actor: Mover;
  /** 受阻后算出的绕行路线；最后一站是原目标，目标被物件占住时是它旁边的落脚点 */
  route: Waypoint[];
  /** Bounded stuck replans for the current navigation target. */
  routeRetries?: number;
  /** Remaining cooldown (seconds) before another replan is allowed. */
  replanCooldown?: number;
  /** Identity of the current target so a target switch resets retry state. */
  navTargetKey?: string;
}

export interface AdvanceOptions {
  targetId?: string;
  isTargetDestroyed?: () => boolean;
  onTargetDestroyed?: () => void;
  onBlocked?: (blocked: Extract<NavPathResult, { status: 'blocked' }>) => void;
  route?: RouteOptions;
  maxReplans?: number;
  replanCooldownSec?: number;
  /** Injectable route query for deterministic testing; defaults to the shared 2.5D route finder. */
  findRoute?: typeof findRouteResult;
}

export const NAV_MAX_REPLANS = 2;
export const NAV_REPLAN_COOLDOWN_S = 0.75;

/** 朝目标走一步；受阻时在冷却约束下有界重算路线，重试耗尽才放弃。返回是否还在路上 */
export const advance = (walker: Walker, target: MoveTarget, speed: number, dt: number, opts?: AdvanceOptions): boolean => {
  if (opts?.isTargetDestroyed?.()) {
    walker.route = [];
    walker.routeRetries = 0;
    walker.replanCooldown = 0;
    walker.navTargetKey = undefined;
    opts.onTargetDestroyed?.();
    return false;
  }
  const targetKey = `${target.x},${target.z}`;
  const isNewTarget = walker.navTargetKey === undefined;
  if (walker.navTargetKey !== undefined && walker.navTargetKey !== targetKey) {
    walker.route = [];
    walker.routeRetries = 0;
    walker.replanCooldown = 0;
  }
  walker.navTargetKey = targetKey;
  const goal = walker.route.at(-1);
  if (isNewTarget && goal && (goal.x !== target.x || goal.z !== target.z)) {
    walker.route = [];
    walker.routeRetries = 0;
    walker.replanCooldown = 0;
  }
  const maxReplans = Math.max(0, opts?.maxReplans ?? NAV_MAX_REPLANS);
  const cooldownSec = Math.max(0, opts?.replanCooldownSec ?? NAV_REPLAN_COOLDOWN_S);
  walker.replanCooldown = Math.max(0, (walker.replanCooldown ?? 0) - Math.max(0, dt));
  const result = moveToward(walker.actor, walker.route[0] ?? target, speed, dt);
  if (result === 'arrived') {
    if (walker.route.length > 1) {
      walker.route = walker.route.slice(1);
      walker.routeRetries = 0;
      return true;
    }
    walker.route = [];
    return false;
  }
  if (result === 'moving') return true;
  if (result === 'stuck') {
    // Wait out the cooldown instead of abandoning immediately; the next attempt
    // refreshes local obstacles through findRouteResult().
    if ((walker.replanCooldown ?? 0) > 0) return true;
    const retries = walker.routeRetries ?? 0;
    if (retries >= maxReplans) {
      walker.route = [];
      opts?.onBlocked?.({
        status: 'blocked',
        reason: 'no_path',
        blocker: null,
        options: ['reroute', 'pick_other_target'],
      });
      return false;
    }
    const queryRoute = opts?.findRoute ?? findRouteResult;
    const next = queryRoute(walker.actor.pos, target, opts?.route);
    if (next.status !== 'ok') {
      walker.route = [];
      opts?.onBlocked?.(next);
      return false;
    }
    walker.route = next.path.map(({ x, z }) => ({ x, z }));
    walker.routeRetries = retries + 1;
    walker.replanCooldown = cooldownSec;
    return walker.route.length > 0;
  }
  return walker.route.length > 0;
};
