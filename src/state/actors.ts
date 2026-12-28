import type { ActorAnim, ActorKind, EphemeralTransformPacket, PeerId, Vec3 } from '../types/protocol';
import { createInterpolator, type Interpolator } from '../world/interpolation';

/**
 * 高频瞬态状态。刻意不进入 React/Zustand 的响应式系统：
 * 每帧直接读写这些可变对象，渲染循环不产生任何 setState。
 */
export interface ActorRuntime {
  readonly id: string;
  readonly ownerPeerId: PeerId;
  readonly isLocal: boolean;
  kind: ActorKind;
  name: string;
  avatarSeed: number;
  pos: Vec3;
  rotY: number;
  anim: ActorAnim;
  lastSeen: number;
  bubble: string | null;
  bubbleUntil: number;
  interpolator: Interpolator | null;
}

export const actors = new Map<string, ActorRuntime>();

/** 某个身份此刻在场的本人角色；同时用几台设备时会有多个 */
export const selvesOf = (peerId: PeerId): ActorRuntime[] =>
  [...actors.values()].filter((a) => a.ownerPeerId === peerId && a.id.endsWith(':self'));

export type ActorInit = Pick<ActorRuntime, 'id' | 'ownerPeerId' | 'kind' | 'name' | 'avatarSeed'> & { pos: Vec3 };

export const createActor = (init: ActorInit, isLocal: boolean): ActorRuntime => ({
  ...init,
  pos: { ...init.pos },
  isLocal,
  rotY: 0,
  anim: 'idle',
  lastSeen: Date.now(),
  bubble: null,
  bubbleUntil: 0,
  interpolator: isLocal ? null : createInterpolator(),
});

export const applyTransform = (actor: ActorRuntime, packet: EphemeralTransformPacket, now: number): void => {
  actor.kind = packet.kind;
  actor.name = packet.displayName;
  actor.avatarSeed = packet.avatarSeed;
  actor.anim = packet.anim;
  actor.lastSeen = now;
  actor.interpolator?.push(packet.pos, packet.rotY, packet.ts, now);
};

/** 每帧把远端角色推进到插值位置 */
export const interpolateRemotes = (now: number): void => {
  for (const actor of actors.values()) {
    const pose = actor.interpolator?.sample(now);
    if (!pose) continue;
    actor.pos.x = pose.x;
    actor.pos.y = pose.y;
    actor.pos.z = pose.z;
    actor.rotY = pose.rotY;
  }
};

export const toPacket = (actor: ActorRuntime, ts: number): EphemeralTransformPacket => ({
  type: 'transform',
  actorId: actor.id,
  ownerPeerId: actor.ownerPeerId,
  kind: actor.kind,
  displayName: actor.name,
  avatarSeed: actor.avatarSeed,
  pos: { x: round(actor.pos.x), y: round(actor.pos.y), z: round(actor.pos.z) },
  rotY: round(actor.rotY),
  anim: actor.anim,
  ts,
});

const round = (n: number): number => Math.round(n * 1000) / 1000;
