import { isValidPose } from '../../state/overlays';
import type { AgentQuirk, ChunkKey, Emote, PlacedProp, PrefabId } from '../../types/protocol';
import type { FurnitureBrief, Gesture, RuinBrief } from '../types';

/**
 * 小精灵的本分。纯函数：输入所见与当前状态，输出动作与新状态。
 * 它们没有台词，只有动作和一个符号；把符号也去掉，照样看得出在忙什么。
 */
type Spot = { x: number; z: number };
type Rng = () => number;

interface Pose extends Spot {
  rotY: number;
}

export interface SpriteSight {
  quirk: AgentQuirk;
  pos: Spot;
  home: Spot;
  chunk: ChunkKey;
  isMoving: boolean;
  furniture: FurnitureBrief[];
  ruins: RuinBrief[];
  /** 离得最近的人或居民 */
  visitor: (Spot & { dist: number; isWaving: boolean }) | null;
}

export type SpriteAction =
  | { type: 'goto'; x: number; z: number }
  | { type: 'halt' }
  | { type: 'emote'; symbol: Emote }
  | { type: 'gesture'; anim: Gesture; ms: number }
  | { type: 'arrange'; propId: string; x: number; z: number; rotY: number }
  | { type: 'remember'; propId: string };

export type SpriteTask =
  | { kind: 'arrange'; propId: string; to: Pose; at: Spot; readyAt: number; startedAt: number }
  | { kind: 'restore'; ruin: RuinBrief; kneltAt: number | null; startedAt: number };

export interface SpriteState {
  nextAt: number;
  task: SpriteTask | null;
  /** 摆好的样子：只有自己摆过、又被人挪歪的才会去扶正 */
  arranged: Record<string, Pose>;
  nextNudgeAt: number;
  nextStrollAt: number;
}

export interface SpriteDecision {
  state: SpriteState;
  actions: SpriteAction[];
}

/** 旧物主要留给人来铭记：小精灵隔很久才救一件，只保证没人来时小镇不至于荒掉 */
export const RESTORE_GAP_MS = 10 * 60_000;
const FIRST_RESTORE_MS = 45_000;

export const createSpriteState = (now: number, quirk: AgentQuirk): SpriteState => ({
  nextAt: now + (quirk === 'archivist' ? FIRST_RESTORE_MS : 3_000), task: null, arranged: {}, nextNudgeAt: 0, nextStrollAt: now + 1_500,
});

const SCAN_RADIUS_M = 20;
const CLUSTER_RADIUS_M = 8;
const MAX_CLUSTER = 5;
const SPACING: Partial<Record<PrefabId, number>> = { bench: 2.4, lamp: 3 };
const POSITION_TOLERANCE_M = 0.2;
const ANGLE_TOLERANCE = 0.08;
const HAND_REACH_M = 2.2;
const NOTICE_MS = 3_000;
const ARRANGE_GAP_MS = 4_000;
const KNEEL_MS = 2_600;
const TASK_TIMEOUT_MS = 45_000;
const GREET_RADIUS_M = 5;
const GREET_GAP_MS = 8_000;
const STROLL_GAP_MS = 6_000;
const STROLL_RADIUS_M = 9;

const dist = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);
const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const isAligned = (f: FurnitureBrief, to: Pose) => dist(f, to) < POSITION_TOLERANCE_M && angleGap(f.rotY, to.rotY) < ANGLE_TOLERANCE;
const beside = (me: SpriteSight, spot: Spot, gap: number): Spot => {
  const d = Math.max(0.01, dist(me.pos, spot));
  return { x: spot.x + ((me.pos.x - spot.x) / d) * gap, z: spot.z + ((me.pos.z - spot.z) / d) * gap };
};

// ---------- 整理机 ----------
/** 只依据最初的摆放位置分组与定位，因此挪动之后目标不变，不会来回折腾 */
export const symmetricPlan = (furniture: readonly FurnitureBrief[]): Map<string, Pose> => {
  const clusters: FurnitureBrief[][] = [];
  for (const f of [...furniture].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const home = clusters.find((c) => c[0]!.prefabId === f.prefabId && c.length < MAX_CLUSTER && dist(c[0]!.origin, f.origin) < CLUSTER_RADIUS_M);
    if (home) home.push(f);
    else clusters.push([f]);
  }
  const plan = new Map<string, Pose>();
  for (const cluster of clusters) {
    const mid = cluster.reduce((m, { origin }) => ({ x: m.x + origin.x / cluster.length, z: m.z + origin.z / cluster.length }), { x: 0, z: 0 });
    const spacing = SPACING[cluster[0]!.prefabId] ?? 2.5;
    [...cluster].sort((a, b) => a.origin.x - b.origin.x || (a.id < b.id ? -1 : 1)).forEach((f, i) => {
      const to = { x: mid.x + (i - (cluster.length - 1) / 2) * spacing, z: mid.z, rotY: 0 };
      const prop = { prefabId: f.prefabId, pos: { ...f.origin, y: 0 } } as PlacedProp;
      if (isValidPose(prop, { pos: { x: to.x, y: 0, z: to.z } })) plan.set(f.id, to);
    });
  }
  return plan;
};

const arrangeTask = (f: FurnitureBrief, to: Pose, now: number, readyAt: number): SpriteTask =>
  ({ kind: 'arrange', propId: f.id, to, at: { x: f.x, z: f.z }, readyAt, startedAt: now });

/** 摆好的又被人挪歪了：愣一下，过几秒再去扶正 */
const noticeCrooked = (me: SpriteSight, state: SpriteState, now: number): SpriteDecision | null => {
  const crooked = me.furniture.find((f) => f.movedBy === 'human' && state.arranged[f.id] && !isAligned(f, state.arranged[f.id]!));
  if (!crooked || state.task?.kind === 'arrange' && state.task.propId === crooked.id) return null;
  return {
    state: { ...state, task: arrangeTask(crooked, state.arranged[crooked.id]!, now, now + NOTICE_MS) },
    actions: [{ type: 'halt' }, { type: 'emote', symbol: '！' }],
  };
};

const startArrange = (me: SpriteSight, state: SpriteState, now: number): SpriteDecision | null => {
  const plan = symmetricPlan(me.furniture);
  const [next] = me.furniture
    .filter((f) => (f.movedBy === null || f.movedBy === 'me') && plan.has(f.id) && !isAligned(f, plan.get(f.id)!))
    .sort((a, b) => dist(a, me.pos) - dist(b, me.pos));
  if (!next) return null;
  // 二十米内才动手；更远的先挪过去看看
  if (dist(next, me.pos) >= SCAN_RADIUS_M) return { state: { ...state, nextAt: now + STROLL_GAP_MS, nextStrollAt: now + 2 * STROLL_GAP_MS }, actions: [{ type: 'goto', ...beside(me, next, SCAN_RADIUS_M / 2) }] };
  return { state: { ...state, task: arrangeTask(next, plan.get(next.id)!, now, now) }, actions: [{ type: 'goto', ...beside(me, next, 1.1) }] };
};

const continueArrange = (me: SpriteSight, state: SpriteState, task: Extract<SpriteTask, { kind: 'arrange' }>, now: number): SpriteDecision => {
  if (now < task.readyAt) return { state, actions: [] };
  if (dist(me.pos, task.at) > HAND_REACH_M) return { state, actions: me.isMoving ? [] : [{ type: 'goto', ...beside(me, task.at, 1.1) }] };
  return {
    state: { ...state, task: null, arranged: { ...state.arranged, [task.propId]: task.to }, nextAt: now + ARRANGE_GAP_MS },
    actions: [{ type: 'halt' }, { type: 'arrange', propId: task.propId, ...task.to }, { type: 'gesture', anim: 'inspect', ms: 2_000 }],
  };
};

// ---------- 记忆灯 ----------
const startRestore = (me: SpriteSight, state: SpriteState, now: number): SpriteDecision | null => {
  const ruin = me.ruins.filter((r) => r.chunk === me.chunk).sort((a, b) => b.ageMs - a.ageMs)[0];
  if (!ruin) return null;
  return { state: { ...state, task: { kind: 'restore', ruin, kneltAt: null, startedAt: now } }, actions: [{ type: 'emote', symbol: '？' }, { type: 'goto', ...beside(me, ruin, 1.6) }] };
};

const continueRestore = (me: SpriteSight, state: SpriteState, task: Extract<SpriteTask, { kind: 'restore' }>, now: number): SpriteDecision => {
  const { ruin, kneltAt } = task;
  if (!me.ruins.some((r) => r.id === ruin.id)) return { state: { ...state, task: null, nextAt: now + 1_000 }, actions: [] }; // 已被别人救下
  if (dist(me.pos, ruin) > HAND_REACH_M + 0.6) return { state, actions: me.isMoving ? [] : [{ type: 'goto', ...beside(me, ruin, 1.6) }] };
  if (kneltAt === null) {
    return { state: { ...state, task: { ...task, kneltAt: now } }, actions: [{ type: 'halt' }, { type: 'gesture', anim: 'inspect', ms: KNEEL_MS + 2_000 }] };
  }
  if (now - kneltAt < KNEEL_MS) return { state, actions: [] };
  return { state: { ...state, task: null, nextAt: now + RESTORE_GAP_MS }, actions: [{ type: 'remember', propId: ruin.id }, { type: 'emote', symbol: '♪' }] };
};

const pursue = (me: SpriteSight, state: SpriteState, now: number): SpriteDecision | null => {
  const crooked = me.quirk === 'symmetrist' ? noticeCrooked(me, state, now) : null;
  if (crooked) return crooked;
  const { task } = state;
  if (!task) return null;
  if (now - task.startedAt > TASK_TIMEOUT_MS) return { state: { ...state, task: null, nextAt: now + 10_000 }, actions: [] };
  return task.kind === 'arrange' ? continueArrange(me, state, task, now) : continueRestore(me, state, task, now);
};

/** 有人在旁边招手就转个圈应一声 */
const respond = (me: SpriteSight, state: SpriteState, now: number): SpriteDecision | null => {
  if (!me.visitor?.isWaving || me.visitor.dist > GREET_RADIUS_M || now < state.nextNudgeAt) return null;
  return { state: { ...state, nextNudgeAt: now + GREET_GAP_MS }, actions: [{ type: 'halt' }, { type: 'emote', symbol: '♪' }, { type: 'gesture', anim: 'clap', ms: 1_600 }] };
};

const stroll = (me: SpriteSight, state: SpriteState, now: number, rng: Rng): SpriteDecision => {
  if (me.isMoving || now < state.nextStrollAt) return { state, actions: [] };
  const angle = rng() * Math.PI * 2;
  const radius = 5 + rng() * (STROLL_RADIUS_M - 5);
  return {
    state: { ...state, nextStrollAt: now + STROLL_GAP_MS * (1 + rng()) },
    actions: [{ type: 'goto', x: me.home.x + Math.cos(angle) * radius, z: me.home.z + Math.sin(angle) * radius }],
  };
};

export const decideSprite = (me: SpriteSight, state: SpriteState, now: number, rng: Rng = Math.random): SpriteDecision => {
  const urgent = pursue(me, state, now) ?? respond(me, state, now);
  if (urgent) return urgent;
  const work = now < state.nextAt ? null : me.quirk === 'symmetrist' ? startArrange(me, state, now) : startRestore(me, state, now);
  return work ?? stroll(me, state, now, rng);
};
