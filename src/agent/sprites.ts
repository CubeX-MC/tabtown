import type { Builder } from '../app/builder';
import type { MemoryKeeper } from '../app/memoryKeeper';
import type { MoveTarget } from '../app/movement';
import { advance, type Walker } from '../app/navigate';
import type { Zone } from '../app/zone';
import { actorIdFor } from '../net/validator';
import { actors, createActor, showEmote, type ActorRuntime } from '../state/actors';
import type { AgentQuirk, ChunkKey, LinkPayload, PeerId } from '../types/protocol';
import { chunkAt, chunkCenter } from '../types/world';
import { createSpriteState, decideSprite, type SpriteAction, type SpriteState } from './engines/quirks';
import { SPRITES } from './quirkProfile';
import type { Senses } from './senses';
import type { Gesture } from './types';

/**
 * 小精灵：不用模型、不说话的小机关。全区只由报时人带一对，换人报时就地交接。
 * 不算居民：不接话、不凑仪式人数、不进图灵题库。
 */
const SPEED = 1.7;
const START_OFFSET_M = 5;

interface Sprite extends Walker {
  actor: ActorRuntime;
  quirk: AgentQuirk;
  chunk: ChunkKey;
  state: SpriteState;
  target: MoveTarget | null;
  gesture: { anim: Gesture; ms: number; until: number | null } | null;
}

export interface SpriteDeps {
  peerId: PeerId;
  device?: string;
  zone: Zone;
  builder: Builder;
  keeper: Pick<MemoryKeeper, 'restoreProp'>;
  senses: Senses;
  chunk: () => ChunkKey;
  broadcast: (payload: LinkPayload) => void;
  syncActorIds: () => void;
}

export const createSprites = ({ peerId, device, zone, builder, keeper, senses, chunk, broadcast, syncActorIds }: SpriteDeps) => {
  const sprites = new Map<string, Sprite>();

  const spawn = ({ quirk, suffix, name, seed }: (typeof SPRITES)[number], index: number) => {
    const id = actorIdFor(peerId, suffix, device);
    const here = chunk();
    const center = chunkCenter(here);
    // 从上一位报时人那只的位置接着走，看不出换了手
    const previous = [...actors.values()].find((a) => a.kind === 'sprite' && !a.isLocal && a.name === name && chunkAt(a.pos) === here);
    const pos = previous ? { ...previous.pos } : { x: center.x + (index ? -START_OFFSET_M : START_OFFSET_M), y: 0, z: center.z + START_OFFSET_M };
    const actor = createActor({ id, ownerPeerId: peerId, kind: 'sprite', name, avatarSeed: seed, pos }, true);
    actors.set(id, actor);
    sprites.set(id, { actor, quirk, chunk: here, state: createSpriteState(Date.now(), quirk), target: null, route: [], gesture: null });
  };
  const remove = (id: string) => {
    sprites.delete(id);
    actors.delete(id);
    broadcast({ type: 'actor_leave', actorId: id });
  };

  const perform = (sprite: Sprite, action: SpriteAction) => {
    const { actor } = sprite;
    switch (action.type) {
      case 'goto': return void Object.assign(sprite, { target: { x: action.x, z: action.z }, gesture: null });
      case 'halt': return void (sprite.target = null);
      case 'emote': return showEmote(actor, action.symbol);
      case 'gesture': return void (sprite.gesture = { anim: action.anim, ms: action.ms, until: null });
      case 'arrange': return void builder.nudge(actor, action.propId, { x: action.x, z: action.z }, action.rotY);
      case 'remember': return void keeper.restoreProp(actor, action.propId);
    }
  };

  const nearestVisitor = (from: ActorRuntime) =>
    [...actors.values()]
      .filter((a) => a.kind !== 'sprite')
      .map((a) => ({ x: a.pos.x, z: a.pos.z, dist: Math.hypot(a.pos.x - from.pos.x, a.pos.z - from.pos.z), isWaving: a.anim === 'wave' || a.anim === 'beckon' }))
      .sort((a, b) => a.dist - b.dist)[0] ?? null;

  return {
    /** 每秒一次：该不该由我带，以及它们接下来做什么 */
    think: (now: number) => {
      const before = sprites.size;
      const here = chunk();
      for (const [id, sprite] of [...sprites]) if (!zone.isLeading() || sprite.chunk !== here) remove(id);
      if (zone.isLeading() && !sprites.size) SPRITES.forEach(spawn);
      if (sprites.size !== before) syncActorIds();
      if (!sprites.size) return;
      const around = senses.survey();
      for (const sprite of sprites.values()) {
        const { state, actions } = decideSprite({
          quirk: sprite.quirk, pos: sprite.actor.pos, home: chunkCenter(here), chunk: here, isMoving: sprite.target !== null,
          furniture: senses.furnitureFor(sprite.actor, around.props), ruins: around.ruins, visitor: nearestVisitor(sprite.actor),
        }, sprite.state, now);
        sprite.state = state;
        actions.forEach((a) => perform(sprite, a));
      }
    },
    step: (dt: number, now: number) => {
      for (const sprite of sprites.values()) {
        const { actor, gesture } = sprite;
        const isMoving = sprite.target !== null && advance(sprite, sprite.target, SPEED, dt);
        if (isMoving) {
          actor.anim = 'walk';
          continue;
        }
        Object.assign(sprite, { target: null, route: [] });
        if (gesture && gesture.until === null) gesture.until = now + gesture.ms;
        if (gesture && now >= gesture.until!) sprite.gesture = null;
        actor.anim = sprite.gesture?.anim ?? 'idle';
      }
    },
  };
};
export type Sprites = ReturnType<typeof createSprites>;
