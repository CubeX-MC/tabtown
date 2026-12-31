import {
  createRitualTracker,
  RITUAL_FALLBACK_MS as FALLBACK_MS,
  RITUAL_LOCAL_TTL_MS as LOCAL_TTL_MS,
  RITUAL_POSITION_SLACK_M as POSITION_SLACK_M,
  RITUAL_PULSE_MS as PULSE_MS,
  RITUAL_REMOTE_TTL_MS as REMOTE_TTL_MS,
} from '../../packages/core/src/protocol/ritual';
import { actorIdFor } from '../net/validator';
import { actors } from '../state/actors';
import { ritualViews, type RitualView } from '../state/fx';
import { requiredOf } from '../state/overlays';
import { pushRipple } from '../state/ripples';
import { patchIfChanged, showToast, useTownStore } from '../state/useTownStore';
import type { YjsWorld } from '../state/yjsWorld';
import type { ChunkKey, LinkPayload, PeerId, PlacedProp } from '../types/protocol';
import { chunkAt, PREFABS, RITUAL_HOLD_MS, RITUAL_RADIUS } from '../types/world';
import { t } from '../i18n';

export { createRitualTracker };
const HINT_RADIUS_M = 9;

export interface RitualDeps {
  world: YjsWorld;
  peerId: PeerId;
  broadcast: (payload: LinkPayload) => void;
  isHidden: (id: PeerId) => boolean;
  /** 仪式完成，present 为在场角色 */
  onLit: (prop: PlacedProp, present: readonly string[]) => void;
}

const distance = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

export const createRitual = ({ world, peerId, broadcast, isHidden, onLit }: RitualDeps) => {
  const tracker = createRitualTracker();
  const pulsedAt = new Map<string, number>();
  let waiting = new Map<string, readonly string[]>(); // 尚未落成的蓝图 → 最近一次在场者

  const blueprints = () => useTownStore.getState().props.filter((p) => p.activationState === 'blueprint');

  const activate = (prop: PlacedProp, present: readonly string[]) => {
    const portal = world.portals().find((a) => a.propId === prop.id);
    const keys: ChunkKey[] = [chunkAt(prop.pos), ...(portal ? [portal.targetChunk] : [])];
    world.activate({ id: prop.id, resonators: present.slice(0, 12), activatorPeerId: peerId, createdAt: Date.now() }, keys)
      .catch((err: unknown) => console.warn('[ritual] 竣工记录写入失败', err));
  };

  const step = (prop: PlacedProp, now: number): RitualView => {
    for (const actor of actors.values()) {
      if (!actor.isLocal || actor.kind === 'sprite') continue;
      if (distance(actor.pos, prop.pos) > RITUAL_RADIUS) {
        tracker.leave(prop.id, actor.id);
        continue;
      }
      tracker.pulse(prop.id, actor.id, now + LOCAL_TTL_MS);
      const key = `${prop.id}|${actor.id}`;
      if (now - (pulsedAt.get(key) ?? 0) < PULSE_MS) continue;
      pulsedAt.set(key, now);
      broadcast({ type: 'ritual_pulse', blueprintPropId: prop.id, actorId: actor.id, chunk: chunkAt(prop.pos) });
    }
    const { present, heldMs } = tracker.read(prop.id, requiredOf(prop), now);
    const mine = present.some((id) => id.startsWith(actorIdFor(peerId, '')));
    const isLeader = !!present[0]?.startsWith(actorIdFor(peerId, ''));
    // 自己的角色必须在场才有资格签署竣工记录；按公钥排序，首位负责写入
    if (mine && heldMs >= RITUAL_HOLD_MS + (isLeader ? 0 : FALLBACK_MS)) {
      const own = present.filter((id) => id.startsWith(actorIdFor(peerId, '')));
      activate(prop, [...new Set([own[0]!, ...present])]);
      tracker.forget(prop.id);
    }
    return { present, progress: Math.min(1, heldMs / RITUAL_HOLD_MS) };
  };

  const celebrate = (prop: PlacedProp, present: readonly string[]) => {
    pushRipple(prop.pos.x, prop.pos.z, { isGolden: true });
    showToast(t('{0}在众人的共鸣中点亮了', prop.label || PREFABS[prop.prefabId].name));
    onLit(prop, present);
  };

  return {
    onPulse: ({ blueprintPropId, actorId }: Extract<LinkPayload, { type: 'ritual_pulse' }>) => {
      const prop = blueprints().find((p) => p.id === blueprintPropId);
      const actor = actors.get(actorId);
      if (!prop || !actor || actor.kind === 'sprite' || isHidden(actor.ownerPeerId)) return;
      if (distance(actor.pos, prop.pos) <= RITUAL_RADIUS + POSITION_SLACK_M) tracker.pulse(prop.id, actorId, Date.now() + REMOTE_TTL_MS);
    },
    /** 离某处最近的蓝图 */
    nearestTo: (pos: { x: number; z: number }, radius: number): PlacedProp | null =>
      blueprints().filter((p) => distance(p.pos, pos) <= radius).sort((a, b) => distance(a.pos, pos) - distance(b.pos, pos))[0] ?? null,
    tick: (now: number, selfPos: { x: number; z: number }) => {
      const pending = blueprints();
      const views = new Map(pending.map((prop) => [prop.id, step(prop, now)]));
      ritualViews.map = views;
      const { props } = useTownStore.getState();
      for (const [id, present] of waiting) {
        const prop = views.has(id) ? undefined : props.find((p) => p.id === id);
        if (prop?.activationState === 'active') celebrate(prop, present);
      }
      // 完成瞬间计时器已清空，因此保留上一拍的在场名单
      waiting = new Map(pending.map((p) => {
        const { present } = views.get(p.id)!;
        return [p.id, present.length ? present : waiting.get(p.id) ?? []];
      }));
      const near = pending.filter((p) => distance(p.pos, selfPos) <= HINT_RADIUS_M).sort((a, b) => distance(a.pos, selfPos) - distance(b.pos, selfPos))[0];
      const view = near && views.get(near.id);
      patchIfChanged('ritual', near && view
        ? { propId: near.id, name: near.label || PREFABS[near.prefabId].name, present: view.present.length, required: requiredOf(near), progress: Math.round(view.progress * 20) / 20 }
        : null);
    },
  };
};

export type Ritual = ReturnType<typeof createRitual>;
