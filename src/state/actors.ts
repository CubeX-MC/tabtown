import type { ActorAnim, ActorKind, Emote, EphemeralTransformPacket, ItemId, PeerId, Vec3 } from '../types/protocol';
import { poseCode, poseFrom, type Pose } from './pose';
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
  pose: Pose;
  lastSeen: number;
  bubble: string | null;
  bubbleUntil: number;
  /** 一个符号的表情，几秒后消失 */
  emote: Emote | null;
  emoteUntil: number;
  /** 无模型托管：从何时起坐着休息 */
  restingSince: number | null;
  /** v2.4: 当前手持物理物品、韧性、失衡倒地与挥击动画 */
  heldItemId?: ItemId;
  heldArtifactId?: string;
  poise?: number;
  isStaggered?: boolean;
  lastSwingAt?: number;
  hp?: number;
  hunger?: number;
  vitalState?: 'healthy' | 'weakened' | 'downed';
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
  pose: 'none',
  lastSeen: Date.now(),
  bubble: null,
  bubbleUntil: 0,
  emote: null,
  emoteUntil: 0,
  restingSince: null,
  interpolator: isLocal ? null : createInterpolator(),
});

const EMOTE_MS = 2_200;
/** 远端的符号随每个状态包续期，停发后很快消失 */
const EMOTE_LINGER_MS = 400;
export const showEmote = (actor: ActorRuntime, symbol: Emote): void => void Object.assign(actor, { emote: symbol, emoteUntil: Date.now() + EMOTE_MS });

export const applyTransform = (actor: ActorRuntime, packet: EphemeralTransformPacket, now: number): void => {
  actor.kind = packet.kind;
  actor.name = packet.displayName;
  actor.avatarSeed = packet.avatarSeed;
  actor.anim = packet.anim;
  actor.pose = poseFrom(packet.pose);
  actor.lastSeen = now;
  actor.restingSince = packet.kind === 'hybrid_afk' ? packet.restingSince ?? null : null;
  actor.heldItemId = packet.heldItemId;
  actor.heldArtifactId = packet.heldArtifactId;
  actor.poise = packet.poise;
  actor.isStaggered = packet.isStaggered;
  actor.hp = packet.hp;
  actor.hunger = packet.hunger;
  actor.vitalState = packet.vitalState;
  if (packet.emote) Object.assign(actor, { emote: packet.emote, emoteUntil: now + EMOTE_LINGER_MS });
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
  // 只在摆姿势时才多带这个小整数
  ...(actor.pose !== 'none' && { pose: poseCode(actor.pose) }),
  ...(actor.restingSince && { restingSince: actor.restingSince }),
  ...(actor.emote && ts < actor.emoteUntil && { emote: actor.emote }),
  ...(actor.heldArtifactId && { heldArtifactId: actor.heldArtifactId }),
    ...(actor.heldItemId && { heldItemId: actor.heldItemId }),
  ...(actor.poise !== undefined && { poise: Math.round(actor.poise) }),
  ...(actor.isStaggered && { isStaggered: true }),
  ...(actor.hp !== undefined && { hp: Math.round(actor.hp) }),
  ...(actor.hunger !== undefined && { hunger: Math.round(actor.hunger) }),
  ...(actor.vitalState && { vitalState: actor.vitalState }),
});

const round = (n: number): number => Math.round(n * 1000) / 1000;
