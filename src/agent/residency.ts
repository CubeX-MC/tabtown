import type { Zone } from '../app/zone';
import { actorIdFor } from '../net/validator';
import { actors, createActor, type ActorRuntime } from '../state/actors';
import { castsResident } from '../state/cast';
import { hasLiveModel, useTownStore } from '../state/useTownStore';
import type { ChunkKey, LinkPayload, PeerId } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { planResident, residentProfile } from './residents';

const RETIRE_WALK_MS = 4_000;
/** 刚进镇时还没连上邻居，先看清有谁在，免得起同一个名字 */
const SETTLE_MS = 6_000;

export interface ResidencyDeps {
  peerId: PeerId;
  /** 主权 AI 公民自己的 Ed25519 PeerId；缺省则没有任何角色登场 */
  sovereignPeerId?: PeerId;
  device?: string;
  zone: Zone;
  chunk: () => ChunkKey;
  broadcast: (payload: LinkPayload) => void;
  syncActorIds: () => void;
  /** 角色登场后交给控制器驱动 */
  onArrive: (actor: ActorRuntime, persona: string) => void;
  /** 道别并走开；返回后角色仍在场，稍后才移除 */
  onRetire: (actor: ActorRuntime) => void;
  onGone: (actorId: string) => void;
}

interface Guest {
  id: string;
  retireAt: number | null;
}

/** 主权 AI 公民的登场、改名与退场 */
export const createResidency = (deps: ResidencyDeps) => {
  const owner = deps.sovereignPeerId ?? deps.peerId;
  const residentId = actorIdFor(owner, deps.sovereignPeerId ? 'self' : 'resident', deps.device);
  const guests = new Map<string, Guest>();
  const enteredAt = Date.now();

  const others = () => [...actors.values()].filter((a) => a.kind === 'agent' && !a.isLocal);
  /** 优先用主人定的名字与形象，被占用时换成镇上现成的 */
  const pickProfile = () => {
    const taken = new Set([...actors.values()].filter((a) => a.id !== residentId && a.kind !== 'sprite').map((a) => a.name));
    return residentProfile(owner, taken, useTownStore.getState().casting);
  };

  const spawn = (at: { x: number; z: number }) => {
    const { name, persona, avatarSeed } = pickProfile();
    const actor = createActor({ id: residentId, ownerPeerId: owner, kind: 'agent', name, avatarSeed, pos: { x: at.x, y: 0, z: at.z } }, true);
    actors.set(residentId, actor);
    guests.set(residentId, { id: residentId, retireAt: null });
    deps.onArrive(actor, persona);
    deps.syncActorIds();
  };

  const remove = (id: string) => {
    if (!guests.delete(id)) return;
    deps.onGone(id);
    actors.delete(id);
    deps.broadcast({ type: 'actor_leave', actorId: id });
    deps.syncActorIds();
  };

  const retire = (id: string) => {
    const guest = guests.get(id);
    const actor = actors.get(id);
    if (!guest || !actor || guest.retireAt) return;
    guests.set(id, { ...guest, retireAt: Date.now() + RETIRE_WALK_MS });
    deps.onRetire(actor);
  };

  /** 双方同时召唤出同名公民时，公钥较大的一方改名，规则确定、无需协商 */
  const resolveNameClash = (actor: ActorRuntime): string | null => {
    if (!others().some((a) => a.name === actor.name && a.id < actor.id)) return null;
    const { name, persona } = pickProfile();
    actor.name = name;
    return persona;
  };

  return {
    residentId,
    has: (id: string) => guests.has(id),
    isRetiring: (id: string) => !!guests.get(id)?.retireAt,
    retire,
    /** 返回公民改名后的新人设；没有改名则为 null */
    manage: (): string | null => {
      const hadResident = guests.has(residentId);
      for (const guest of [...guests.values()]) if (guest.retireAt && Date.now() >= guest.retireAt) remove(guest.id);
      if (guests.get(residentId)?.retireAt || (hadResident && !guests.has(residentId))) return null; // 刚离场，下一轮再决定
      const plan = planResident(!!deps.sovereignPeerId, castsResident(useTownStore.getState().casting), guests.has(residentId), hasLiveModel());
      if (plan === 'spawn' && Date.now() - enteredAt >= SETTLE_MS) {
        const center = chunkCenter(deps.chunk());
        const angle = Math.random() * Math.PI * 2;
        spawn({ x: center.x + Math.cos(angle) * 6, z: center.z + Math.sin(angle) * 6 });
      }
      if (plan === 'retire') retire(residentId);
      const resident = actors.get(residentId);
      return resident ? resolveNameClash(resident) : null;
    },
    /** 主人改了名字、人设或形象：在场就当场换上，返回新人设 */
    restyle: (): string | null => {
      const resident = actors.get(residentId);
      if (!resident) return null;
      const { name, persona, avatarSeed } = pickProfile();
      Object.assign(resident, { name, avatarSeed });
      return persona;
    },
  };
};

export type Residency = ReturnType<typeof createResidency>;
