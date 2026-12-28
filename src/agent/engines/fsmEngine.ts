import type { AgentAction, HeardLine, NoteBrief, Perception } from '../types';
import { createQuirkState, pursueQuirk, startQuirk, type QuirkDecision, type QuirkState } from './quirks';
import { answerFor, commentOnNote, greeting, replyTo, smallTalk } from './phrases';

/**
 * Tier 0：效用函数 + 有限状态机。纯函数——输入感知与心智，输出动作与新心智，便于测试与回放。
 * 大模型只负责“说什么”，“做什么”始终由这里决定，因此任何引擎失效都能无缝降级。
 */

const GREET_RADIUS = 7;
const GREET_COOLDOWN_MS = 5 * 60_000;
const SPEAK_GAP_MS = 2_500;
const TURN_WINDOW_MS = 2 * 60_000;
const MAX_TURNS_WITH_AGENT = 2;
/** 对人即时回应；智能体之间放慢节奏，不刷屏 */
const AGENT_REPLY_GAP_MS = 6_000;
const READ_INTERVAL_MS = 70_000;
const FIRST_READ_MS = 9_000;
const ANSWER_INTERVAL_MS = 25_000;
const POST_INTERVAL_MS = 15 * 60_000;
const BUILD_INTERVAL_MS = 10 * 60_000;
const ARRIVE_RADIUS = 3;
const WANDER_RADIUS = 11;
const INTERJECT_CHANCE = 0.25;

const BOARD = { x: 7.2, z: -6.4 };
const LIBRARY = { x: -17, z: -10 };

interface Talk {
  name: string;
  turns: number;
  at: number;
  topic: string;
}

export interface Mind {
  bornAt: number;
  restUntil: number;
  spokeAt: number;
  greeted: Record<string, number>;
  talks: Record<string, Talk>;
  readIds: string[];
  answeredIds: string[];
  errand: { kind: 'read' | 'answer'; note: NoteBrief } | null;
  nextReadAt: number;
  nextAnswerAt: number;
  nextPostAt: number;
  nextBuildAt: number;
  quirk: QuirkState;
}

export const createMind = (now: number): Mind => ({
  bornAt: now,
  restUntil: now + 1_500,
  spokeAt: 0,
  greeted: {},
  talks: {},
  readIds: [],
  answeredIds: [],
  errand: null,
  nextReadAt: now + FIRST_READ_MS,
  nextAnswerAt: now + ANSWER_INTERVAL_MS / 2,
  nextPostAt: now + POST_INTERVAL_MS / 3,
  nextBuildAt: now + BUILD_INTERVAL_MS / 2,
  quirk: createQuirkState(now),
});

/** 需要更强语言能力时，附带可交给大模型的上下文 */
export interface SpeechRequest {
  kind: 'reply' | 'answer';
  toName: string;
  prompt: string;
  /** 该请求对应 actions 中的哪一项 */
  actionIndex: number;
  isSwarm?: boolean;
}

export interface Decision {
  mind: Mind;
  actions: AgentAction[];
  speech: SpeechRequest | null;
  /** 自己摆好的东西被人挪动了 */
  clash?: { otherName: string };
}

type Rng = () => number;

const near = (me: Perception, p: { x: number; z: number }, radius: number) =>
  Math.hypot(me.pos.x - p.x, me.pos.z - p.z) < radius;

/** 没被点名也不是最近的听者时，只偶尔插话 */
export const shouldAttend = (line: HeardLine, rng: Rng = Math.random): boolean =>
  line.isAddressed || rng() < INTERJECT_CHANCE;

const activeTalk = (mind: Mind, id: string, now: number): Talk | null => {
  const talk = mind.talks[id];
  return talk && now - talk.at < TURN_WINDOW_MS ? talk : null;
};

const decideReply = (me: Perception, mind: Mind, now: number, rng: Rng): Decision | null => {
  if (now - mind.spokeAt < SPEAK_GAP_MS) return null;
  const line = me.heard.findLast((h) => {
    if (me.isHushed && !(h.fromKind === 'human' && h.isAddressed)) return false;
    const turns = activeTalk(mind, h.fromId, now)?.turns ?? 0;
    // 智能体之间限轮次、限节奏，避免无限互聊
    return h.fromKind === 'human' || (turns < MAX_TURNS_WITH_AGENT && now - mind.spokeAt >= AGENT_REPLY_GAP_MS);
  });
  if (!line) return null;
  const talk = activeTalk(mind, line.fromId, now);
  const topic = talk?.topic ?? line.text.slice(0, 16);
  // 智能体之间第 2 轮起换用闲聊话题，对话才会推进
  const chat = line.fromKind !== 'human' && (talk?.turns ?? 0) >= 1 ? smallTalk(rng, me) : null;
  const text = chat?.text ?? replyTo(rng, me, line.fromName, line.text);
  return {
    mind: {
      ...mind,
      spokeAt: now,
      restUntil: now + 5_000,
      greeted: { ...mind.greeted, [line.fromId]: now },
      talks: { ...mind.talks, [line.fromId]: { name: line.fromName, turns: (talk?.turns ?? 0) + 1, at: now, topic: chat?.topic ?? topic } },
    },
    actions: [{ type: 'say', text, toId: line.fromId, topic: chat?.topic ?? topic, ...(line.fromKind === 'human' && line.isAddressed && { replyTo: line.id }) }],
    speech: { kind: 'reply', toName: line.fromName, prompt: line.text, actionIndex: 0 },
  };
};

const decideGreeting = (me: Perception, mind: Mind, now: number, rng: Rng): Decision | null => {
  if (now - mind.spokeAt < SPEAK_GAP_MS * 2) return null;
  const target = me.nearby.find((a) => a.dist < GREET_RADIUS && now - (mind.greeted[a.id] ?? -Infinity) > GREET_COOLDOWN_MS);
  if (!target) return null;
  const approach = target.dist > ARRIVE_RADIUS
    ? [{ type: 'goto' as const, x: target.pos.x + (me.pos.x - target.pos.x) * 0.35, z: target.pos.z + (me.pos.z - target.pos.z) * 0.35 }]
    : [];
  return {
    mind: { ...mind, spokeAt: now, restUntil: now + 5_000, greeted: { ...mind.greeted, [target.id]: now } },
    actions: [...approach, { type: 'wave' }, { type: 'say', text: greeting(rng, me, target.name), toId: target.id, topic: '问候' }],
    speech: null,
  };
};

const finishErrand = (me: Perception, mind: Mind, now: number, rng: Rng): Decision | null => {
  const { errand } = mind;
  if (!errand) return null;
  const spot = errand.kind === 'read' ? BOARD : LIBRARY;
  if (!near(me, spot, ARRIVE_RADIUS)) {
    return me.isMoving ? { mind, actions: [], speech: null } : { mind, actions: [{ type: 'goto', ...spot }], speech: null };
  }
  const done = { ...mind, errand: null, spokeAt: now, restUntil: now + 4_000 };
  if (errand.kind === 'read') {
    return {
      mind: { ...done, readIds: [...mind.readIds, errand.note.id].slice(-50) },
      actions: [{ type: 'say', text: commentOnNote(rng, errand.note), topic: errand.note.title }],
      speech: null,
    };
  }
  const body = answerFor(errand.note, me.knowledge) ?? '我查了馆里的卡片，还没有相关记录。知道的朋友请补充一张。';
  return {
    mind: { ...done, answeredIds: [...mind.answeredIds, errand.note.id].slice(-50) },
    actions: [{ type: 'answer', questionId: errand.note.id, title: errand.note.title, body }],
    speech: { kind: 'answer', toName: errand.note.author, prompt: `${errand.note.title}\n${errand.note.body}`, actionIndex: 0 },
  };
};

const startErrand = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (!me.isTownSquare) return null;
  const question = now >= mind.nextAnswerAt ? me.questions.find((q) => !mind.answeredIds.includes(q.id)) : undefined;
  if (question) {
    const next: Mind = { ...mind, errand: { kind: 'answer', note: question }, nextAnswerAt: now + ANSWER_INTERVAL_MS };
    return { mind: next, actions: [{ type: 'goto', ...LIBRARY }], speech: null };
  }
  const unread = now >= mind.nextReadAt ? me.notes.find((n) => !n.isMine && !mind.readIds.includes(n.id)) : undefined;
  if (!unread) return null;
  const next: Mind = { ...mind, errand: { kind: 'read', note: unread }, nextReadAt: now + READ_INTERVAL_MS };
  return { mind: next, actions: [{ type: 'goto', ...BOARD }], speech: null };
};

/** 聊得足够多时，把纪要贴上公告板 */
const postMinutes = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (!me.isTownSquare || now < mind.nextPostAt) return null;
  const talks = Object.values(mind.talks).filter((t) => t.turns >= 2);
  if (talks.length < 2) return null;
  const topics = [...new Set(talks.map((t) => t.topic))].slice(0, 4).join('、');
  return {
    mind: { ...mind, nextPostAt: now + POST_INTERVAL_MS, talks: {} },
    actions: [{ type: 'post', title: '广场闲谈纪要', body: `今天和${talks.map((t) => t.name).join('、')}聊到了：${topics}。` }],
    speech: null,
  };
};

const SIT_CHANCE = 0.3;
const SIT_RADIUS = 6;

const wander = (me: Perception, mind: Mind, now: number, rng: Rng): Decision => {
  if (me.isTownSquare && now >= mind.nextBuildAt && me.kind === 'agent') {
    return { mind: { ...mind, nextBuildAt: now + BUILD_INTERVAL_MS }, actions: [{ type: 'build', prefabId: rng() < 0.5 ? 'tree' : 'bench' }], speech: null };
  }
  const bench = me.furniture.find((f) => f.prefabId === 'bench' && near(me, f, SIT_RADIUS));
  if (bench && rng() < SIT_CHANCE) {
    return { mind: { ...mind, restUntil: now + 9_000 }, actions: [{ type: 'goto', x: bench.x, z: bench.z }, { type: 'gesture', anim: 'sit', ms: 8_000 }], speech: null };
  }
  const angle = rng() * Math.PI * 2;
  const radius = 5 + rng() * (WANDER_RADIUS - 5);
  return {
    mind: { ...mind, restUntil: now + 4_000 + rng() * 7_000 },
    actions: [{ type: 'goto', x: me.home.x + Math.cos(angle) * radius, z: me.home.z + Math.sin(angle) * radius }],
    speech: null,
  };
};

const fromQuirk = (mind: Mind, made: QuirkDecision | null): Decision | null =>
  made && { mind: { ...mind, quirk: made.quirk }, actions: made.actions, speech: null, ...(made.clash && { clash: made.clash }) };

/** 静默观察态：动作照旧，自主发言一律收回 */
const hush = (decision: Decision): Decision => {
  const isAllowed = (a: AgentAction) => a.type !== 'say' || !!a.replyTo;
  return decision.actions.every(isAllowed) ? decision : { ...decision, actions: decision.actions.filter(isAllowed), speech: null };
};

const choose = (me: Perception, mind: Mind, now: number, rng: Rng): Decision => {
  const urgent = decideReply(me, mind, now, rng)
    ?? fromQuirk(mind, pursueQuirk(me, mind.quirk, now, rng))
    ?? finishErrand(me, mind, now, rng)
    ?? decideGreeting(me, mind, now, rng);
  if (urgent) return urgent;
  if (me.isMoving || now < mind.restUntil) return { mind, actions: [], speech: null };
  return startErrand(me, mind, now)
    ?? postMinutes(me, mind, now)
    ?? fromQuirk(mind, startQuirk(me, mind.quirk, now, rng))
    ?? wander(me, mind, now, rng);
};

const SILENT_ACTIONS = new Set(['say', 'post', 'answer']);
/** 无真模型：绝不模板发言/贴帖，只保留动作与单字符符号气泡 */
const silence = (decision: Decision): Decision => ({
  ...decision,
  actions: decision.actions.flatMap((a) => {
    if (!SILENT_ACTIONS.has(a.type)) return [a];
    return a.type === 'say' && a.replyTo ? [{ type: 'say' as const, text: '？', toId: a.toId, replyTo: a.replyTo }] : [];
  }),
  speech: null,
});

export const decide = (me: Perception, mind: Mind, now: number, rng: Rng = Math.random): Decision => {
  const decision = choose(me, mind, now, rng);
  if (!me.hasRealLlm) return silence(decision);
  return me.isHushed ? hush(decision) : decision;
};
