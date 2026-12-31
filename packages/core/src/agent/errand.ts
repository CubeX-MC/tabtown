import type { Vec3 } from '../adapters/index.js';
import type { CoreAffordanceOption } from './affordances.js';
import type { BrainExternalAction } from './brain.js';

type Point = Pick<Vec3, 'x' | 'z'>;

export interface Errand extends BrainExternalAction {
  affordanceKind: string;
  targetId: string;
  targetPos: Point;
  reach: number;
  startedAt: number;
  maxSteps: 4;
  steps: number;
}

export const destinationOf = (option: CoreAffordanceOption) => {
  const p = option.artifact ?? option.ruin ?? option.blueprint ?? option;
  const targetId = option.artifact?.artifactId ?? option.ruin?.id ?? option.blueprint?.id ?? option.targetId ?? option.relicId;
  if (!targetId || p.x === undefined || p.z === undefined) return;
  return { targetId, targetPos: { x: p.x, z: p.z } };
};

export const reachFor = (kind: string) => {
  switch (kind) {
    case 'revive_actor': case 'assist_haul': return 2.2;
    case 'restore_ruin': return 3.2;
    case 'join_ritual': case 'mutate_artifact': return 3;
    case 'toggle_lamp': case 'restore_relic': return 2.8;
    case 'play_piano': case 'feed_animal': return 2.6;
    case 'wish_fountain': return 4.2;
    default: return 2.4;
  }
};

/** Hold the final tool (never just the approach command). Verify position on every step.
 * A movement animation in progress is not a new move attempt. */
export const createErrandTracker = () => {
  let active: Errand | null = null;
  return {
    current: () => active,
    commit(goal: Omit<Errand, 'steps' | 'maxSteps' | 'reach'>) {
      active = { ...goal, reach: reachFor(goal.affordanceKind), steps: 0, maxSteps: 4 };
    },
    advance(pos: Point, moving = false): BrainExternalAction | 'unreachable' | null {
      if (!active) return null;
      const { targetPos: { x, z }, reach, tool, args } = active;
      if (Math.hypot(x - pos.x, z - pos.z) <= reach) {
        active = null;
        return { tool, args };
      }
      if (moving) return null;
      if (++active.steps >= active.maxSteps) {
        active = null;
        return 'unreachable';
      }
      return { tool: 'move_to', args: { x, z } };
    },
  };
};
