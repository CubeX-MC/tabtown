import type { Zone } from '../app/zone';
import { actorIdFor } from '../net/validator';
import { actors, createActor, type ActorRuntime } from '../state/actors';
import { castsResident } from '../state/cast';
import { hasLiveModel, useTownStore } from '../state/useTownStore';
import type { ChunkKey, LinkPayload, PeerId } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { findRoute, isClear } from '../world/route';
import { planResident, residentProfile } from './residents';

const RETIRE_WALK_MS = 4_000;
/** 每位访客最多同时托管：一位居民 + 两位临时帮手，加上本人正好是单人角色上限 */
const HELPER_SUFFIXES = ['helper1', 'helper2'] as const;
/** 刚进镇时还没连上邻居，先看清有没有人，免得每来一位就多一位居民 */
const SETTLE_MS = 6_000;
const HELPER_ARRIVE_M = 11;
const ARRIVE_TRIES = 12;

/** 选一处走得过去的地方登场，避免落在屋后或树丛里 */
const arrivalNear = (near: { x: number; z: number }, index: number) => {
  const start = Math.random() * Math.PI + index * Math.PI;
  const spots = Array.from({ length: ARRIVE_TRIES }, (_, i) => start + (i / ARRIVE_TRIES) * Math.PI * 2)
    .map((angle) => ({ x: near.x + Math.cos(angle) * HELPER_ARRIVE_M, z: near.z + Math.sin(angle) * HELPER_ARRIVE_M }));
  return spots.find((s) => isClear(s.x, s.z) && findRoute(s, near)) ?? spots[0]!;
};

export interface ResidencyDeps {
  peerId: PeerId;
  /** 独立主权 AI 公民自己的 Ed25519 PeerId；缺省则按补位居民处理 */
  sovereignPeerId?: PeerId;
  citizenKind?: 'ephemeral_filler' | 'sovereign_citizen';
  device?: string;
  zone: Zone;
  chunk: () => ChunkKey;
  broadcast: (payload: LinkPayload) => void;
  syncActorIds: () => void;
  /** 角色登场后交给控制器驱动 */
  onArrive: (actor: ActorRuntime, persona: string, citizenKind: 'ephemeral_filler' | 'sovereign_citizen') => void;
  /** 道别并走开；返回后角色仍在场，稍后才移除 */
  onRetire: (actor: ActorRuntime) => void;
  onGone: (actorId: string) => void;
}

interface Guest {
  id: string;
  chunk: ChunkKey;
  citizenKind: 'ephemeral_filler' | 'sovereign_citizen';
  retireAt: number | null;
}

/** 弹性居民、独立主权 AI 公民与临时帮手的登场、改名与退场 */
export const createResidency = (deps: ResidencyDeps) => {
  const { peerId, zone } = deps;
  const residentKind: 'ephemeral_filler' | 'sovereign_citizen' = deps.citizenKind ?? (deps.sovereignPeerId ? 'sovereign_citizen' : 'ephemeral_filler');
  const residentOwner = residentKind === 'sovereign_citizen' && deps.sovereignPeerId ? deps.sovereignPeerId : peerId;
  const residentId = actorIdFor(residentOwner, residentKind === 'sovereign_citizen' ? 'self' : 'resident', residentKind === 'sovereign_citizen' ? '' : deps.device);
  const guests = new Map<string, Guest>();
  const enteredAt = Date.now();

  const others = () => [...actors.values()].filter((a) => a.kind === 'agent' && !a.isLocal);
  /** 只有居民用主人定的名字与形象，临时帮手始终用镇上现成的 */
  const pickProfile = (id: string) => {
    const taken = new Set([...actors.values()].filter((a) => a.id !== id && a.kind !== 'sprite').map((a) => a.name));
    return residentProfile(id === residentId ? residentOwner : peerId, taken, id === residentId ? useTownStore.getState().casting : undefined);
  };

  const spawn = (id: string, at: { x: number; z: number }, kind: 'ephemeral_filler' | 'sovereign_citizen' = 'ephemeral_filler', ownerPeerId: PeerId = peerId) => {
    const { name, persona, avatarSeed } = pickProfile(id);
    const seed = avatarSeed + guests.size * 7;
    const actor = createActor({ id, ownerPeerId, kind: 'agent', name, avatarSeed: seed, pos: { x: at.x, y: 0, z: at.z } }, true);
    actors.set(id, actor);
    guests.set(id, { id, chunk: deps.chunk(), citizenKind: kind, retireAt: null });
    deps.onArrive(actor, persona, kind);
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

  /** 双方同时召唤出同名居民时，公钥较大的一方改名，规则确定、无需协商 */
  const resolveNameClash = (actor: ActorRuntime): string | null => {
    if (!others().some((a) => a.name === actor.name && a.id < actor.id)) return null;
    const { name, persona } = pickProfile(residentId);
    actor.name = name;
    return persona;
  };

  return {
    residentId,
    has: (id: string) => guests.has(id),
    isRetiring: (id: string) => !!guests.get(id)?.retireAt,
    retire,
    /** 返回居民改名后的新人设；没有改名则为 null */
    manage: (): string | null => {
      const hadResident = guests.has(residentId);
      for (const guest of [...guests.values()]) {
        // 补位居民留在原区块；主权 AI 公民（sovereign_citizen）允许自由跨区探索
        if (guest.retireAt ? Date.now() >= guest.retireAt : guest.citizenKind !== 'sovereign_citizen' && guest.chunk !== deps.chunk()) {
          remove(guest.id);
        }
      }
      if (guests.get(residentId)?.retireAt || (hadResident && !guests.has(residentId))) return null; // 刚离场，下一轮再决定是否补位
      const plan = planResident(zone.online(), castsResident(useTownStore.getState().casting), guests.has(residentId), hasLiveModel(), residentKind);
      if (plan === 'spawn' && Date.now() - enteredAt >= SETTLE_MS) {
        const center = chunkCenter(deps.chunk());
        const angle = Math.random() * Math.PI * 2;
        spawn(residentId, { x: center.x + Math.cos(angle) * 6, z: center.z + Math.sin(angle) * 6 }, residentKind, residentOwner);
      }
      if (plan === 'retire') retire(residentId);
      const resident = actors.get(residentId);
      return resident ? resolveNameClash(resident) : null;
    },
    /** 主人改了居民的名字、人设或形象：在场就当场换上，返回新人设 */
    restyle: (): string | null => {
      const resident = actors.get(residentId);
      if (!resident) return null;
      const { name, persona, avatarSeed } = pickProfile(residentId);
      Object.assign(resident, { name, avatarSeed });
      return persona;
    },
    /** 从附近请来至多 count 位临时帮手，返回他们的 ID */
    callHelpers: (count: number, near: { x: number; z: number }, isWilling = castsResident(useTownStore.getState().casting)): string[] => {
      if (!isWilling || !hasLiveModel()) return []; // 无真模型不召唤人形帮手
      const free = HELPER_SUFFIXES.map((s) => actorIdFor(peerId, s, deps.device)).filter((id) => !guests.has(id)).slice(0, Math.max(0, count));
      free.forEach((id, i) => {
        spawn(id, arrivalNear(near, i));
      });
      return free;
    },
  };
};

export type Residency = ReturnType<typeof createResidency>;
