import { actors, type ActorRuntime } from '../state/actors';
import { heightAt } from './relief';

/** 气泡底边的高度，和角色头顶的名牌错开 */
export const BUBBLE_Y = 2.48;
const NEAR_M = 2.8;
const LIFT_M = 0.62;

export const isSpeaking = (actor: ActorRuntime, now: number): boolean =>
  !!actor.bubble && now < actor.bubbleUntil && actor.kind !== 'sprite';

/** 附近几个人同时说话时，后开口的气泡往上抬，避免叠在一起 */
export const bubbleLift = (actor: ActorRuntime, now: number): number => {
  if (!isSpeaking(actor, now)) return 0;
  let lift = 0;
  for (const other of actors.values()) {
    if (other.id >= actor.id || !isSpeaking(other, now)) continue;
    if (Math.hypot(other.pos.x - actor.pos.x, other.pos.z - actor.pos.z) <= NEAR_M) lift += LIFT_M;
  }
  return lift;
};

export const bubbleAnchor = (actor: ActorRuntime, now: number): { x: number; y: number; z: number; radius: number } | null => {
  if (!isSpeaking(actor, now) || !actor.bubble) return null;
  const lines = Math.min(4, Math.max(1, Math.ceil(actor.bubble.length / 18)));
  const ground = heightAt(actor.pos.x, actor.pos.z) + actor.pos.y;
  return {
    x: actor.pos.x,
    y: ground + BUBBLE_Y + bubbleLift(actor, now) + 0.18 * lines,
    z: actor.pos.z,
    radius: 0.52 + lines * 0.16,
  };
};
