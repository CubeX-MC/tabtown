import { isValidPose } from '../../state/overlays';
import type { ChunkKey, PlacedProp, PrefabId } from '../../types/protocol';
import { chunkCenter, parseChunkKey } from '../../types/world';
import type { AgentAction, FurnitureBrief, NoteBrief, Perception, RuinBrief } from '../types';

/**
 * 四种怪癖。与规则引擎一样是纯函数：输入感知与怪癖状态，输出动作与新状态。
 * 设计目标是不说一句话也能从动作看出谁是谁。
 */
type Rng = () => number;

interface Pose {
  x: number;
  z: number;
  rotY: number;
}

export type QuirkTask =
  | { kind: 'arrange'; propId: string; to: Pose; at: { x: number; z: number }; readyAt: number; startedAt: number }
  | { kind: 'restore'; ruin: RuinBrief; kneltAt: number | null; startedAt: number }
  | { kind: 'poem'; note: NoteBrief; readyAt: number; startedAt: number }
  | { kind: 'patrol'; stops: { x: number; z: number }[]; isSlow: boolean; startedAt: number };

export interface QuirkState {
  nextAt: number;
  task: QuirkTask | null;
  /** 强迫症摆好的样子：只有自己摆过、又被人挪歪的才会去扶正 */
  arranged: Record<string, Pose>;
  poemIds: string[];
  isHawkTurn: boolean;
  nextLeadAt: number;
}

export interface QuirkDecision {
  quirk: QuirkState;
  actions: AgentAction[];
  clash?: { otherName: string };
}

export const createQuirkState = (now: number): QuirkState => ({
  nextAt: now + 3_000, task: null, arranged: {}, poemIds: [], isHawkTurn: true, nextLeadAt: 0,
});

const SCAN_RADIUS_M = 20;
const STROLL_GAP_MS = 4_000;
const CLUSTER_RADIUS_M = 8;
const MAX_CLUSTER = 5;
const SPACING: Partial<Record<PrefabId, number>> = { bench: 2.4, lamp: 3 };
const POSITION_TOLERANCE_M = 0.2;
const ANGLE_TOLERANCE = 0.08;
const HAND_REACH_M = 2.2;
const SIGH_MS = 3_000;
const ARRANGE_GAP_MS = 4_000;
const KNEEL_MS = 2_600;
const RESTORE_GAP_MS = 6_000;
const POEM_DELAY_MS = 12_000;
const POEM_GAP_MS = 90_000;
const HAWK_GAP_MS = 14_000;
const LEAD_RADIUS_M = 6;
const LEAD_GAP_MS = 20_000;
const LEAD_DISTANCE_M = 16;
const PATROL_DISTANCE_M = 36;
const PATROL_TIMEOUT_MS = 60_000;
const TASK_TIMEOUT_MS = 45_000;
const BOARD = { x: 7.2, z: -6.4 };
const MAX_POEM = 25;

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const isAligned = (f: FurnitureBrief, to: Pose) => dist(f, to) < POSITION_TOLERANCE_M && angleGap(f.rotY, to.rotY) < ANGLE_TOLERANCE;
const beside = (me: Perception, spot: { x: number; z: number }, gap: number) => {
  const d = Math.max(0.01, dist(me.pos, spot));
  return { x: spot.x + ((me.pos.x - spot.x) / d) * gap, z: spot.z + ((me.pos.z - spot.z) / d) * gap };
};

// ---------- 对称强迫症 ----------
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
    const mid = { x: 0, z: 0 };
    for (const { origin } of cluster) Object.assign(mid, { x: mid.x + origin.x / cluster.length, z: mid.z + origin.z / cluster.length });
    const spacing = SPACING[cluster[0]!.prefabId] ?? 2.5;
    [...cluster].sort((a, b) => a.origin.x - b.origin.x || (a.id < b.id ? -1 : 1)).forEach((f, i) => {
      const to = { x: mid.x + (i - (cluster.length - 1) / 2) * spacing, z: mid.z, rotY: 0 };
      const prop = { prefabId: f.prefabId, pos: { ...f.origin, y: 0 } } as PlacedProp;
      if (isValidPose(prop, { pos: { x: to.x, y: 0, z: to.z } })) plan.set(f.id, to);
    });
  }
  return plan;
};

const arrangeTask = (f: FurnitureBrief, to: Pose, now: number, readyAt: number): QuirkTask =>
  ({ kind: 'arrange', propId: f.id, to, at: { x: f.x, z: f.z }, readyAt, startedAt: now });

const noticeClash = (me: Perception, quirk: QuirkState, now: number): QuirkDecision | null => {
  const crooked = me.furniture.find((f) => f.movedBy === 'human' && quirk.arranged[f.id] && !isAligned(f, quirk.arranged[f.id]!));
  if (!crooked) return null;
  if (quirk.task?.kind === 'arrange' && quirk.task.propId === crooked.id) return null;
  return {
    quirk: { ...quirk, task: arrangeTask(crooked, quirk.arranged[crooked.id]!, now, now + SIGH_MS) },
    actions: [{ type: 'halt' }, { type: 'think' }, { type: 'say', text: '唉……又歪了。' }],
    clash: { otherName: crooked.movedByName ?? '有人' },
  };
};

const startArrange = (me: Perception, quirk: QuirkState, now: number): QuirkDecision | null => {
  const plan = symmetricPlan(me.furniture);
  const [next] = me.furniture
    .filter((f) => (f.movedBy === null || f.movedBy === 'me') && plan.has(f.id) && !isAligned(f, plan.get(f.id)!))
    .sort((a, b) => dist(a, me.pos) - dist(b, me.pos));
  // 二十米内才动手；更远的只是踱过去看看
  if (next && dist(next, me.pos) >= SCAN_RADIUS_M) return { quirk: { ...quirk, nextAt: now + STROLL_GAP_MS }, actions: [{ type: 'goto', ...beside(me, next, SCAN_RADIUS_M / 2) }] };
  return next ? { quirk: { ...quirk, task: arrangeTask(next, plan.get(next.id)!, now, now) }, actions: [{ type: 'goto', ...beside(me, next, 1.1) }] } : null;
};

const continueArrange = (me: Perception, quirk: QuirkState, task: Extract<QuirkTask, { kind: 'arrange' }>, now: number): QuirkDecision => {
  if (now < task.readyAt) return { quirk, actions: [] };
  if (dist(me.pos, task.at) > HAND_REACH_M) return { quirk, actions: me.isMoving ? [] : [{ type: 'goto', ...beside(me, task.at, 1.1) }] };
  return {
    quirk: { ...quirk, task: null, arranged: { ...quirk.arranged, [task.propId]: task.to }, nextAt: now + ARRANGE_GAP_MS },
    actions: [{ type: 'halt' }, { type: 'arrange', propId: task.propId, ...task.to }, { type: 'gesture', anim: 'inspect', ms: 2_000 }],
  };
};

// ---------- 守墓人 ----------
const startRestore = (me: Perception, quirk: QuirkState, now: number): QuirkDecision | null => {
  const ruin = me.ruins.filter((r) => r.chunk === me.chunk).sort((a, b) => b.ageMs - a.ageMs)[0];
  if (!ruin) return null;
  return { quirk: { ...quirk, task: { kind: 'restore', ruin, kneltAt: null, startedAt: now } }, actions: [{ type: 'goto', ...beside(me, ruin, 1.6) }] };
};

const continueRestore = (me: Perception, quirk: QuirkState, task: Extract<QuirkTask, { kind: 'restore' }>, now: number): QuirkDecision => {
  const { ruin, kneltAt } = task;
  if (!me.ruins.some((r) => r.id === ruin.id)) return { quirk: { ...quirk, task: null, nextAt: now + 1_000 }, actions: [] }; // 已被别人救下
  if (dist(me.pos, ruin) > HAND_REACH_M + 0.6) return { quirk, actions: me.isMoving ? [] : [{ type: 'goto', ...beside(me, ruin, 1.6) }] };
  if (kneltAt === null) {
    return { quirk: { ...quirk, task: { ...task, kneltAt: now } }, actions: [{ type: 'halt' }, { type: 'gesture', anim: 'inspect', ms: KNEEL_MS + 3_000 }] };
  }
  if (now - kneltAt < KNEEL_MS) return { quirk, actions: [] };
  return { quirk: { ...quirk, task: null, nextAt: now + RESTORE_GAP_MS }, actions: [{ type: 'remember', propId: ruin.id }] };
};

// ---------- 诗人 ----------
const COUPLETS: readonly ((t: string) => string)[] = [
  (t) => `你写${t}我写诗，喷泉笑我字太迟`,
  (t) => `读罢${t}天未晚，路灯替我续一盏`,
  (t) => `${t}二字风吹过，长椅听完不肯挪`,
  (t) => `一纸${t}贴上墙，隔壁石头也想唱`,
];
export const poemFor = (rng: Rng, title: string): string => {
  const topic = [...title.replace(/[\s\p{P}]/gu, '')].slice(0, 4).join('') || '无题';
  return [...COUPLETS[Math.floor(rng() * COUPLETS.length)]!(topic)].slice(0, MAX_POEM).join('');
};

const startPoem = (me: Perception, quirk: QuirkState, now: number, rng: Rng): QuirkDecision | null => {
  if (!me.isTownSquare) return null;
  const note = me.notes.find((n) => n.isHuman && !n.hasPoem && !quirk.poemIds.includes(n.id));
  if (note) {
    const task: QuirkTask = { kind: 'poem', note, readyAt: now + POEM_DELAY_MS * (1 + rng()), startedAt: now };
    return { quirk: { ...quirk, task }, actions: [{ type: 'goto', ...BOARD }] };
  }
  // 没有新留言时也在板前徘徊、端详
  const offset = (rng() - 0.5) * 4;
  return {
    quirk: { ...quirk, nextAt: now + 12_000 + rng() * 8_000 },
    actions: dist(me.pos, BOARD) < 4 ? [{ type: 'gesture', anim: 'inspect', ms: 4_000 }] : [{ type: 'goto', x: BOARD.x + offset, z: BOARD.z + offset }],
  };
};

const continuePoem = (me: Perception, quirk: QuirkState, task: Extract<QuirkTask, { kind: 'poem' }>, now: number, rng: Rng): QuirkDecision => {
  if (dist(me.pos, BOARD) > 3) return { quirk, actions: me.isMoving ? [] : [{ type: 'goto', ...BOARD }] };
  if (now < task.readyAt) return { quirk, actions: now - task.startedAt < 2_000 ? [{ type: 'think' }] : [] };
  return {
    quirk: { ...quirk, task: null, nextAt: now + POEM_GAP_MS, poemIds: [...quirk.poemIds, task.note.id].slice(-50) },
    actions: [{ type: 'post', title: poemFor(rng, task.note.title), body: '', isPoeticReplyTo: task.note.id }, { type: 'gesture', anim: 'clap', ms: 1_800 }],
  };
};

// ---------- 制图师 ----------
const DIRECTIONS = [
  { name: '东边', x: 1, z: 0 }, { name: '西边', x: -1, z: 0 }, { name: '南边', x: 0, z: 1 },
] as const;

export const bearing = (from: { x: number; z: number }, to: { x: number; z: number }): string => {
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? '东边' : '西边';
  return dz >= 0 ? '南边' : '北边';
};
const coords = (chunk: ChunkKey) => `(${parseChunkKey(chunk).join(', ')})`;

export const hawkLine = (me: Perception, rng: Rng): string => {
  const ruin = [...me.ruins].sort((a, b) => b.ageMs - a.ageMs)[0];
  if (ruin) return `${bearing(me.home, ruin)} ${coords(ruin.chunk)} 有座快消失的${ruin.name}，有人去救吗？`;
  const [cx, cz] = parseChunkKey(me.chunk);
  const d = DIRECTIONS[Math.floor(rng() * DIRECTIONS.length)]!;
  return `${d.name} (${cx + d.x}, ${cz + d.z}) 的路我刚量过，草地还空着，有人想去看看吗？`;
};

const leadVisitor = (me: Perception, quirk: QuirkState, now: number): QuirkDecision | null => {
  if (now < quirk.nextLeadAt) return null;
  const visitor = me.nearby.find((a) => a.kind === 'human' && a.dist < LEAD_RADIUS_M && (a.anim === 'wave' || a.anim === 'beckon'));
  if (!visitor) return null;
  const goal = [...me.ruins].sort((a, b) => b.ageMs - a.ageMs)[0] ?? { x: me.home.x + PATROL_DISTANCE_M, z: me.home.z };
  const reach = Math.min(LEAD_DISTANCE_M, dist(me.pos, goal));
  const d = Math.max(0.01, dist(me.pos, goal));
  const stop = { x: me.pos.x + ((goal.x - me.pos.x) / d) * reach, z: me.pos.z + ((goal.z - me.pos.z) / d) * reach };
  return {
    quirk: { ...quirk, nextLeadAt: now + LEAD_GAP_MS, task: { kind: 'patrol', stops: [stop], isSlow: true, startedAt: now } },
    actions: [{ type: 'goto', ...stop, isSlow: true }, { type: 'say', text: '跟我来，走慢点，前面我熟。', toId: visitor.id }],
  };
};

const startPatrol = (me: Perception, quirk: QuirkState, now: number, rng: Rng): QuirkDecision => {
  if (quirk.isHawkTurn) {
    return {
      quirk: { ...quirk, isHawkTurn: false, nextAt: now + HAWK_GAP_MS },
      actions: [{ type: 'gesture', anim: 'beckon', ms: 3_500 }, { type: 'say', text: hawkLine(me, rng) }],
    };
  }
  const d = DIRECTIONS[Math.floor(rng() * DIRECTIONS.length)]!;
  const center = chunkCenter(me.chunk);
  const out = { x: center.x + d.x * PATROL_DISTANCE_M, z: center.z + d.z * PATROL_DISTANCE_M };
  const back = { x: center.x + d.x * 6, z: center.z + d.z * 6 };
  return {
    quirk: { ...quirk, isHawkTurn: true, task: { kind: 'patrol', stops: [out, back], isSlow: false, startedAt: now } },
    actions: [{ type: 'goto', ...out }],
  };
};

const continuePatrol = (me: Perception, quirk: QuirkState, task: Extract<QuirkTask, { kind: 'patrol' }>, now: number): QuirkDecision => {
  if (me.isMoving) return { quirk, actions: [] };
  const stops = task.stops.slice(1); // 到达或被挡住都前往下一站
  if (!stops.length) return { quirk: { ...quirk, task: null, nextAt: now + 1_500 }, actions: task.isSlow ? [{ type: 'gesture', anim: 'beckon', ms: 2_500 }] : [] };
  return { quirk: { ...quirk, task: { ...task, stops } }, actions: [{ type: 'goto', ...stops[0]!, isSlow: task.isSlow }] };
};

/** 正在进行的怪癖任务，以及需要立刻作出的反应 */
export const pursueQuirk = (me: Perception, quirk: QuirkState, now: number, rng: Rng): QuirkDecision | null => {
  if (me.quirk === 'symmetrist') {
    const clash = noticeClash(me, quirk, now);
    if (clash) return clash;
  }
  if (me.quirk === 'cartographer') {
    const lead = leadVisitor(me, quirk, now);
    if (lead) return lead;
  }
  const { task } = quirk;
  if (!task) return null;
  const isOverdue = now - task.startedAt > (task.kind === 'patrol' ? PATROL_TIMEOUT_MS : TASK_TIMEOUT_MS);
  if (isOverdue) return { quirk: { ...quirk, task: null, nextAt: now + 10_000 }, actions: [] };
  switch (task.kind) {
    case 'arrange': return continueArrange(me, quirk, task, now);
    case 'restore': return continueRestore(me, quirk, task, now);
    case 'poem': return continuePoem(me, quirk, task, now, rng);
    case 'patrol': return continuePatrol(me, quirk, task, now);
  }
};

/** 空闲时按性子找点事做 */
export const startQuirk = (me: Perception, quirk: QuirkState, now: number, rng: Rng): QuirkDecision | null => {
  if (now < quirk.nextAt) return null;
  switch (me.quirk) {
    case 'symmetrist': return startArrange(me, quirk, now);
    case 'archivist': return startRestore(me, quirk, now);
    case 'poet_graffiti': return startPoem(me, quirk, now, rng);
    case 'cartographer': return startPatrol(me, quirk, now, rng);
    default: return null;
  }
};
