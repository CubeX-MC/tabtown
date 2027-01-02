import { createArrivalTracker, silentWorkFallback } from '../../packages/core/src/agent/affordances';
import { ConversationManager } from '../../packages/core/src/agent/conversation';
import { bindPlanAnchors } from '../../packages/core/src/agent/planner';
import { matchGreetingToClock } from '../../packages/core/src/agent/grounding';
import { createBridgeEngine } from './engines/bridgeEngine';
import { applyAffordance, buildRuntimeAffordances, createMind, decide, formatOptionForTrace, shouldAttend, type Decision, type Mind } from './engines/fsmEngine';
import { createPriorityQueue, INFERENCE_PRIORITY } from '../../packages/core/src/agent/priorityQueue';
import { clipAtSentence, extractThinking, TRACE_SUMMARY_LOCAL_CHARS } from '../../packages/core/src/thinking';
import { createTransformersEngine } from './engines/transformersEngine';
import { createWebllmEngine } from './engines/webllmEngine';
import { buildMinutesPrompt, isWorthMinutes, MINUTES_TOKENS, parseMinutes } from './minutes';
import { buildLandmarkNamingPrompt, LANDMARK_NAME_TOKENS, parseLandmarkNamingOutput, type NaturalWonderBrief } from './landmarkNaming';
import {
  loadMemory, loadSocialLedger, loadWorkingState, remember, saveMemory, saveSocialLedger, saveWorkingState, summarizeEpisodes, touchSocialLedger, WORKING_DEDUP_LIMIT, type SocialLedger,
} from './memory';
import { createComputeBudget } from './noiseBudget';
import {
  activePlanBlock, buildDayPlanPrompt, buildDeterministicDayPlan, buildReflectionPrompt, DAY_PLAN_TTL_MS, parseDayPlan, parseReflections, shouldReflect, type DailyPlanBlock,
} from './planner';
import {
  buildPostcardPrompt, composeNarrative, fitNarrative, keepHighlight, makePostcard, pickHighlights, POSTCARD_TOKENS, quoteOf, SNAPSHOT_SALIENCE, strollHighlight, toHighlight,
} from './postcard';
import {
  AFFORDANCE_SCHEMA, buildAffordancePrompt, buildPrompt, cleanOutput, dialogueHistoryWithoutCurrent, MAX_TOKENS, parseAffordanceOutput, type DialogueTurn,
} from './prompt';
import { stableActorId } from '../net/validator';
import type { EpisodicHighlight } from '../types/protocol';
import { DEFAULT_LOCAL_THOUGHTS_PER_MIN } from '../types/world';
import type {
  AgentAction, ChatMessage, EngineConfig, EnginePhase, EngineReport, Episode, FromWorker, GenerationResult, HeardLine, HighlightEvent, Perception, ProxyRequest, TextEngine, ToWorker,
} from './types';
import { t } from '../i18n';
import { isAbortLikeError } from './loadPhase';

/**
 * 智能体运行时（v2.0）：
 * - 统一引擎级互斥调度锁（InferenceMutex + PriorityQueue）：
 *   1. 人类直问 > 2. 承诺函核销/代理服务 > 3. 多轮活跃对话 > 4. 自主行动决策 > 5. 纪要/反思
 *   彻底杜绝多智能体或边 think 边 proxy 并发撞崩 WebGPU 引擎；
 * - INBOX_TTL_MS 放宽至 45s（低配档位 90s），且按消息 ID / 会话逐条消费，不清空其他未读发言者；
 * - 维护结构化记忆流 + 人物关系账本（Social Ledger）+ 独立会话最近 6 轮对话历史；
 * - 提供稳定 Worker 心跳，避免后台标签页 rAF 节流。
 */
const BEAT_MS = 1000 / 15;
const SAVE_DEBOUNCE_MS = 3_000;
export const INBOX_TTL_MS = 45_000;
const LOW_TIER_INBOX_TTL_MS = 90_000;
const PROXY_GAP_MS = 1_200;
const POSTCARD_TIMEOUT_MS = 15_000;
const MIN_NARRATIVE_CHARS = 20;
const CHAT_HIGHLIGHT_GAP_MS = 60_000;
const MAX_DIALOGUE_HISTORY = 12;
const AFFORDANCE_MIN_GAP_MS = 12_000;
const MAX_PENDING_HUMANS = 3;
/** If the main thread never replies (worker suspended / room torn down), drop the pending say. */
export const SAY_ACK_TIMEOUT_MS = 10_000;

export { INFERENCE_PRIORITY };

interface Agent {
  mind: Mind;
  conversation: ConversationManager;
  memory: Episode[];
  social: SocialLedger;
  dialogues: Map<string, DialogueTurn[]>;
  isBusy: boolean;
  pendingHumans: Perception[];
  pendingSays: Map<string, PendingSay>;
  inbox: { line: HeardLine; at: number }[];
  minutesAt: number;
  lastAffordanceAt: number;
  arrival: ReturnType<typeof createArrivalTracker>;
  plan: DailyPlanBlock[];
  planAt: number;
  lastReflectedAt: number;
  highlights: EpisodicHighlight[];
  lastSeen: Perception | null;
  saveTimer?: ReturnType<typeof setTimeout>;
}

interface PendingSay {
  me: Perception;
  action: Extract<AgentAction, { type: 'say' }>;
  timer: ReturnType<typeof setTimeout>;
}

const agents = new Map<string, Agent>();
let engine: TextEngine | null = null;
let engineTier: 0 | 1 | 2 | 3 = 0;
/** P1-15: true while a local (non-bridge) engine is loaded — inference on it triggers the frame governor. */
let engineLocal = false;
let engineToken = 0;
let thoughtsPerMinute = DEFAULT_LOCAL_THOUGHTS_PER_MIN;
let plannerEnabled = true;
const computeBudget = createComputeBudget(() => thoughtsPerMinute);

// ---------- 统一引擎级互斥调度锁（PriorityQueue + Mutex） ----------
const schedulerQueue = createPriorityQueue(1);
/**
 * GPU-busy depth: in-flight generations PLUS model load/compile phases (and disposing a previous GPU engine).
 * The main thread runs its 30fps FrameGovernor (`inferring`) for the whole span, not only while tokens stream.
 */
let gpuBusyDepth = 0;
const markGpuBusy = (delta: 1 | -1) => {
  const before = gpuBusyDepth;
  gpuBusyDepth = Math.max(0, gpuBusyDepth + delta);
  if (before === 0 && gpuBusyDepth > 0) post({ type: 'inferring', isActive: true });
  else if (before > 0 && gpuBusyDepth === 0) post({ type: 'inferring', isActive: false });
};

const enqueueJob = (priority: number, _label: string, run: () => Promise<void>, boost = 0) => {
  void schedulerQueue.run(async () => {
    await run();
    if (schedulerQueue.pending() > 0 && priority === INFERENCE_PRIORITY.proxyService) {
      await new Promise((r) => setTimeout(r, PROXY_GAP_MS));
    }
  }, { priority, boost });
};

const enqueueGenerateResult = (
  priority: number,
  label: string,
  active: TextEngine,
  messages: ChatMessage[],
  maxTokens: number,
  options?: { jsonSchema?: Record<string, unknown>; tools?: unknown[] },
  boost = 0,
): Promise<GenerationResult> =>
  new Promise((resolve, reject) => {
    enqueueJob(
      priority,
      label,
      async () => {
        if (engine !== active) return reject(new Error('engine_replaced'));
        if (active.usesGpu || engineLocal) {
          markGpuBusy(1);
        }
        try {
          resolve(
            active.generateResult
              ? await active.generateResult(messages, maxTokens, options)
              : extractThinking(await active.generate(messages, maxTokens, options)),
          );
        } catch (err) {
          reject(err);
        } finally {
          if (active.usesGpu || engineLocal) {
            markGpuBusy(-1);
          }
        }
      },
      boost,
    );
  });

const enqueueGenerate = async (
  priority: number,
  label: string,
  active: TextEngine,
  messages: ChatMessage[],
  maxTokens: number,
  options?: { jsonSchema?: Record<string, unknown>; tools?: unknown[] },
  boost = 0,
): Promise<string> => (await enqueueGenerateResult(priority, label, active, messages, maxTokens, options, boost)).answer;

const post = (message: FromWorker) => self.postMessage(message);
const report = (r: EngineReport) => post({ type: 'engine', report: r });
const inboxTtl = () => (engineTier === 1 ? LOW_TIER_INBOX_TTL_MS : INBOX_TTL_MS);

/** 本项目自己抛出的错误是中文，可直接展示；第三方库的英文报错只进控制台 */
const describeFailure = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  if (/'Cache'|quota/i.test(message)) return t('浏览器存不下这个模型。无痕窗口放不了大模型，请换普通窗口，或清出磁盘空间后再试');
  return /\p{Script=Han}/u.test(message) ? message : t('模型没能加载，可能是网络中断或显存不足');
};

const createEngine = (config: Exclude<EngineConfig, { tier: 0 }>, onProgress: (p: number, s: string, phase?: EnginePhase) => void) =>
  config.backend === 'bridge'
    ? createBridgeEngine(config.baseUrl, config.model, config.apiKey, { enableThinking: config.enableThinking })
    : config.backend === 'webllm'
      ? createWebllmEngine(config.modelId, onProgress, config.source)
      : createTransformersEngine(config.modelId, onProgress, config.source);

// P1-15: cancellation must really stop background downloads. While a local engine is loading we
// wrap fetch so the in-flight weight requests carry an AbortSignal tied to the current load token.
let activeLoadAbort: AbortController | null = null;
let fetchGuardDepth = 0;
let originalFetch: typeof fetch | null = null;
const installFetchGuard = () => {
  fetchGuardDepth += 1;
  if (fetchGuardDepth > 1 || typeof globalThis.fetch !== 'function') return;
  originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const base = originalFetch!;
    const signal = activeLoadAbort?.signal;
    if (!signal) return base(input, init);
    if (init?.signal) {
      try {
        return base(input, { ...init, signal: AbortSignal.any([init.signal, signal]) });
      } catch {
        // Older runtimes: fall back to the load signal alone.
      }
    }
    return base(input, { ...init, signal });
  }) as typeof fetch;
};
const uninstallFetchGuard = () => {
  if (fetchGuardDepth <= 0) return;
  fetchGuardDepth -= 1;
  if (fetchGuardDepth === 0 && originalFetch) {
    globalThis.fetch = originalFetch;
    originalFetch = null;
  }
};
const beginLoadAbort = () => {
  activeLoadAbort?.abort();
  activeLoadAbort = new AbortController();
  installFetchGuard();
};
const endLoadAbort = () => {
  uninstallFetchGuard();
};
const abortActiveLoad = () => {
  activeLoadAbort?.abort();
  activeLoadAbort = null;
};

const switchEngine = async (config: EngineConfig) => {
  await switchEngineInner(config);
};

const switchEngineInner = async (config: EngineConfig) => {
  const token = ++engineToken;
  // P1-15: a new engine/cancel immediately aborts whatever the previous load was still fetching.
  abortActiveLoad();
  const previous = engine;
  engine = null;
  engineLocal = false;
  engineTier = 0;
  await previous?.dispose().catch((err: unknown) => console.warn('[agent] 释放引擎失败', err));
  if (config.tier === 0) return report({ tier: 0, state: 'ready', progress: 1, message: '', phase: 'ready' });
  report({ tier: config.tier, state: 'loading', progress: 0, message: t('正在连接'), phase: 'connect' });
  const localLoad = config.backend !== 'bridge';
  let compileBusy = false;
  const setCompileBusy = (on: boolean) => {
    if (on === compileBusy) return;
    compileBusy = on;
    markGpuBusy(on ? 1 : -1);
  };
  if (localLoad) beginLoadAbort();
  try {
    const next = await createEngine(config, (progress, message, phase) => {
      if (token !== engineToken) return;
      // P1-15: only compile (not weight download) slows rendering to 30fps.
      setCompileBusy(phase === 'compile');
      report({ tier: config.tier, state: 'loading', progress, message, ...(phase ? { phase } : {}) });
    });
    if (token !== engineToken) return void next.dispose();
    engine = next;
    engineTier = config.tier;
    engineLocal = localLoad;
    report({ tier: config.tier, state: 'ready', progress: 1, message: '', phase: 'ready' });
  } catch (err) {
    const stale = token !== engineToken;
    if (!stale && isAbortLikeError(err)) {
      // Cancelled by the user: stay quietly idle instead of surfacing an error.
      report({ tier: 0, state: 'idle', progress: 0, message: '', phase: 'ready' });
    } else if (!stale) {
      console.warn('[agent] 引擎加载失败', err);
      report({ tier: 0, state: 'error', progress: 0, message: describeFailure(err), phase: 'error' });
    }
  } finally {
    if (compileBusy) markGpuBusy(-1);
    if (localLoad) endLoadAbort();
  }
};

const agentOf = (id: string): Agent => {
  const existing = agents.get(id);
  if (existing) return existing;
  const agent: Agent = {
    mind: createMind(Date.now()),
    conversation: new ConversationManager(),
    memory: [],
    social: {},
    dialogues: new Map(),
    isBusy: false,
    pendingHumans: [],
    pendingSays: new Map(),
    inbox: [],
    minutesAt: 0,
    lastAffordanceAt: 0,
    arrival: createArrivalTracker(),
    plan: [],
    planAt: 0,
    lastReflectedAt: Date.now(),
    highlights: [],
    lastSeen: null,
  };
  agents.set(id, agent);
  const stableId = stableActorId(id);
  loadMemory(stableId).then(
    (stored) => { agent.memory = [...stored, ...agent.memory]; },
    (err: unknown) => console.warn('[agent] 记忆读取失败', err),
  );
  loadSocialLedger(stableId).then(
    (stored) => { agent.social = { ...stored, ...agent.social }; },
    (err: unknown) => console.warn('[agent] 关系账本读取失败', err),
  );
  loadWorkingState(stableId).then(
    (ws) => {
      if (!ws) return;
      if (!agent.plan.length && ws.plan.length) {
        agent.plan = ws.plan as DailyPlanBlock[];
        agent.planAt = ws.planAt;
      }
      for (const [k, turns] of Object.entries(ws.dialogues)) {
        if (!agent.dialogues.has(k)) agent.dialogues.set(k, turns);
      }
      agent.mind.greeted = { ...ws.greeted, ...agent.mind.greeted };
      agent.mind.readIds = [...new Set([...ws.readIds, ...(agent.mind.readIds ?? [])])].slice(-WORKING_DEDUP_LIMIT);
      agent.mind.answeredIds = [...new Set([...ws.answeredIds, ...(agent.mind.answeredIds ?? [])])].slice(-WORKING_DEDUP_LIMIT);
      agent.mind.restoredIds = [...new Set([...ws.restoredIds, ...(agent.mind.restoredIds ?? [])])].slice(-WORKING_DEDUP_LIMIT);
      agent.mind.echoedIds = [...new Set([...ws.echoedIds, ...(agent.mind.echoedIds ?? [])])].slice(-WORKING_DEDUP_LIMIT);
    },
    (err: unknown) => console.warn('[agent] 工作记忆读取失败', err),
  );
  return agent;
};

const snapshotWorkingState = (agent: Agent) => ({
  plan: agent.plan,
  planAt: agent.planAt,
  dialogues: Object.fromEntries(agent.dialogues.entries()),
  greeted: agent.mind.greeted,
  readIds: agent.mind.readIds,
  answeredIds: agent.mind.answeredIds,
  restoredIds: agent.mind.restoredIds ?? [],
  echoedIds: agent.mind.echoedIds ?? [],
  savedAt: Date.now(),
});

const scheduleSave = (id: string, agent: Agent) => {
  clearTimeout(agent.saveTimer);
  const stableId = stableActorId(id);
  agent.saveTimer = setTimeout(() => {
    saveMemory(stableId, agent.memory).catch((err: unknown) => console.warn('[agent] 记忆保存失败', err));
    saveSocialLedger(stableId, agent.social).catch((err: unknown) => console.warn('[agent] 关系账本保存失败', err));
    saveWorkingState(stableId, snapshotWorkingState(agent)).catch((err: unknown) => console.warn('[agent] 工作记忆保存失败', err));
  }, SAVE_DEBOUNCE_MS);
};

const record = (id: string, agent: Agent, episode: Omit<Episode, 'at'>) => {
  agent.memory = remember(agent.memory, { ...episode, at: Date.now() });
  scheduleSave(id, agent);
};

const pushDialogue = (agent: Agent, partnerKey: string, turn: DialogueTurn) => {
  const prev = agent.dialogues.get(partnerKey) ?? [];
  agent.dialogues.set(partnerKey, [...prev, turn].slice(-MAX_DIALOGUE_HISTORY));
};

let saySeq = 0;
/** Attach a correlation id and hold the proposed speech until the main thread confirms broadcast. */
const stampSays = (agent: Agent, me: Perception, actions: AgentAction[]) => {
  for (const action of actions) {
    if (action.type !== 'say') continue;
    const sayId = action.sayId ?? `say_${Date.now().toString(36)}_${++saySeq}`;
    action.sayId = sayId;
    const previous = agent.pendingSays.get(sayId);
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => {
      const current = agent.pendingSays.get(sayId);
      if (current?.timer === timer) agent.pendingSays.delete(sayId);
    }, SAY_ACK_TIMEOUT_MS);
    agent.pendingSays.set(sayId, { me, action: { ...action, sayId }, timer });
  }
};

const settleSayAck = (agentId: string, agent: Agent, sayId: string, ok: boolean) => {
  const pending = agent.pendingSays.get(sayId);
  if (!pending) return;
  clearTimeout(pending.timer);
  agent.pendingSays.delete(sayId);
  if (!ok) return;
  const episode = speechEpisode(pending.action, pending.me);
  if (episode) {
    record(agentId, agent, episode);
    addHighlight(agentId, agent, {
      kind: 'encounter', chunk: pending.me.chunk, pos: { ...pending.me.pos },
      ...(episode.who && { otherActorName: episode.who }), rawSummary: episode.text,
    });
  }
  if (pending.action.toId) {
    pushDialogue(agent, pending.action.toId, { role: 'self', name: pending.me.name, text: pending.action.text });
    const target = pending.me.nearby.find((n) => n.id === pending.action.toId);
    agent.conversation.sent(pending.action.toId, pending.action.text, Date.now(), target?.kind ?? 'agent');
  }
  scheduleSave(agentId, agent);
};

const clearPendingSays = (agent: Agent) => {
  for (const pending of agent.pendingSays.values()) clearTimeout(pending.timer);
  agent.pendingSays.clear();
};

const addHighlight = (id: string, agent: Agent, event: HighlightEvent) => {
  const highlight = toHighlight(event, Date.now());
  agent.highlights = keepHighlight(agent.highlights, highlight);
  if (highlight.salience >= SNAPSHOT_SALIENCE) post({ type: 'snapshot', agentId: id, highlight });
};

const noticeChats = (me: Perception, agent: Agent) => {
  for (const line of me.heard) {
    if (line.fromKind !== 'human' || !line.isAddressed) continue;
    const isRecent = agent.highlights.some((h) => h.kind === 'human_chat' && h.otherActorName === line.fromName && Date.now() - h.ts < CHAT_HIGHLIGHT_GAP_MS);
    if (!isRecent) addHighlight(me.agentId, agent, { kind: 'human_chat', chunk: me.chunk, pos: { ...me.pos }, otherActorName: line.fromName, rawSummary: quoteOf(line.text) });
  }
};

const justRead = (before: Mind['errand'], after: Mind): string | null =>
  before?.kind === 'read' && !after.errand ? before.note.title : null;

const noteReading = (me: Perception, agent: Agent, title: string) => {
  record(me.agentId, agent, { kind: 'read', text: title, chunk: me.chunk, pos: { ...me.pos }, importance: 4 });
  addHighlight(me.agentId, agent, { kind: 'encounter', chunk: me.chunk, pos: { ...me.pos }, rawSummary: title });
};

/** World changes enter memory only through the controller's result, never from a proposed action. */
const speechEpisode = (action: AgentAction, me: Perception): Omit<Episode, 'at'> | null => {
  if (action.type !== 'say') return null;
  const target = me.nearby.find(n => n.id === action.toId);
  return { kind: 'said', who: target?.name, entities: target?.peerId ? [target.peerId] : [], chunk: me.chunk, pos: { ...me.pos }, text: action.text };
};

/** 没说出来的话就不说；只有真人当面问起时，用一个问号表示“没听懂”，绝不拿套话顶替 */
const withoutSpeech = ({ actions, speech }: Decision): AgentAction[] =>
  actions.flatMap((action, i): AgentAction[] => {
    if (i !== speech?.actionIndex) return [action];
    return action.type === 'say' && action.replyTo ? [{ type: 'emote', symbol: '？' }] : [];
  });

const priorityForSpeech = (me: Perception, decision: Decision): number => {
  const { speech } = decision;
  if (!speech) return INFERENCE_PRIORITY.autonomous;
  if (speech.kind === 'reply') {
    const line = me.heard.find((h) => h.fromId === speech.toId);
    if (line?.fromKind === 'human') return INFERENCE_PRIORITY.humanDirect;
    return INFERENCE_PRIORITY.activeDialogue;
  }
  return INFERENCE_PRIORITY.autonomous;
};

const peerNamesOf = (me: Perception): Record<string, string> =>
  Object.fromEntries(me.nearby.flatMap((n) => (n.peerId ? [[n.peerId, n.name]] : [])));

/** 台词全部由模型写，统一经过引擎级互斥调度锁 */
const writeSpeech = async (me: Perception, agent: Agent, decision: Decision): Promise<{ actions: AgentAction[]; thought: string | null }> => {
  const { speech, actions } = decision;
  if (!speech) return { actions, thought: null };
  if (speech.kind === 'comment') return { actions: withoutSpeech(decision), thought: null };
  const active = engine;
  if (!active) return { actions: withoutSpeech(decision), thought: null };
  try {
    post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'think' }] });
    // P1-20: the addressed line is the current cue; don't count its history copy twice.
    const dialogue = dialogueHistoryWithoutCurrent(
      speech.toId ? agent.dialogues.get(speech.toId) : undefined,
      speech.kind === 'reply' ? speech.prompt : undefined,
    );
    const messages = buildPrompt(me, agent.memory, speech, { social: agent.social, dialogue, peerNames: peerNamesOf(me) });
    const result = await enqueueGenerateResult(priorityForSpeech(me, decision), `speech:${me.agentId}`, active, messages, MAX_TOKENS[speech.kind]);
    const clean = cleanOutput(result.answer, speech.kind);
    const text = speech.kind === 'answer' ? clean : matchGreetingToClock(clean, me.timeLabel);
    if (!text) return { actions: withoutSpeech(decision), thought: result.thought };
    return {
      thought: result.thought,
      actions: actions.map((action, i) => {
        if (i !== speech.actionIndex) return action;
        if (action.type === 'say') return { ...action, text };
        return action.type === 'answer' ? { ...action, body: text } : action;
      }),
    };
  } catch (err) {
    console.warn('[agent] 模型生成失败，这次不说话', err);
    return { actions: withoutSpeech(decision), thought: null };
  }
};

const runAffordance = async (me: Perception, agent: Agent, now: number): Promise<boolean> => {
  const active = engine;
  if (!active || me.isMoving || now < agent.mind.restUntil) return false;
  if (now - agent.lastAffordanceAt < AFFORDANCE_MIN_GAP_MS) return false;
  if (!computeBudget.canThink(me.agentId, now)) return false;
  const arrival = agent.arrival.observe(me.artifacts ?? [], me.pos, now);
  const options = buildRuntimeAffordances(
    { ...me, heard: [] },
    agent.mind,
    now,
    arrival
      ? { arrivedArtifact: arrival.artifact, arrivalReason: arrival.reason }
      : { planning: true },
  );
  if (!options.length) return false;
  const activeGoal = plannerEnabled ? activePlanBlock(agent.plan, me.timeLabel) : null;
  if (activeGoal) {
    options.sort((a, b) => Number(b.kind === activeGoal.preferredKind) - Number(a.kind === activeGoal.preferredKind));
    options.forEach((opt, i) => { opt.index = i; });
  }
  agent.lastAffordanceAt = now;
  computeBudget.noteThought(me.agentId, now);
  agent.isBusy = true;
  try {
    post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'think' }] });
    const focused = activeGoal ? { ...me, activity: me.activity || activeGoal.goal } : me;
    const messages = buildAffordancePrompt(focused, agent.memory, options, {
      social: agent.social,
      peerNames: peerNamesOf(me),
      now,
      ...(arrival ? { arrivalReason: arrival.reason } : {}),
    } as Parameters<typeof buildAffordancePrompt>[3]);
    const result = await enqueueGenerateResult(
      INFERENCE_PRIORITY.autonomous,
      `affordance:${me.agentId}`,
      active,
      messages,
      MAX_TOKENS.affordance,
      active.supportsStructured ? { jsonSchema: AFFORDANCE_SCHEMA } : undefined,
    );
    if (!agents.has(me.agentId)) return true;
    const picked = parseAffordanceOutput(result.answer, options.length - 1);
    if (agent.pendingHumans.length) return true;
    let option = picked ? options[picked.choiceIndex] : silentWorkFallback(options);
    if (option?.available === false) {
      // Keep the causal missing-prerequisite as memory even though execution falls back.
      record(me.agentId, agent, {
        kind: 'blocked',
        text: t('无法执行 {0}：{1}', option.label, option.reason ?? t('条件不足')).slice(0, 180),
        chunk: me.chunk,
        pos: { ...me.pos },
        importance: 5,
      });
      option = silentWorkFallback(options) ?? options.find((o) => o.kind === 'leave' && o.available !== false);
    }
    if (!option) return true;
    const words = picked?.speech ?? '';
    const speech = option.kind === 'greet' ? matchGreetingToClock(words, me.timeLabel) : words;
    const applied = applyAffordance(me, agent.mind, option, speech, now, Math.random, agent.conversation);
    // A menu choice is a proposal. Only a directed greeting may produce public speech.
    applied.actions = applied.actions.filter(a => a.type !== 'say' || (option.kind === 'greet' && !!a.toId));
    agent.mind = applied.mind;
    if (option.line) {
      agent.inbox = agent.inbox.filter((m) => m.line.id !== option.line!.id);
    }
    const cleanActionLabel = formatOptionForTrace(option);
    const actions: AgentAction[] = [
      ...applied.actions,
      {
        type: 'thought_trace',
        summary: clipAtSentence(result.thought || cleanActionLabel, TRACE_SUMMARY_LOCAL_CHARS),
        activeGoal: (me.activity || cleanActionLabel).slice(0, 140),
        choices: options.map(formatOptionForTrace),
      },
    ];
    // Proposed say actions stay pending until the main thread validates and broadcasts
    // them (say_ack ok:true); only then do memory/dialogues record the utterance.
    stampSays(agent, me, actions);
    scheduleSave(me.agentId, agent);
    post({ type: 'actions', agentId: me.agentId, actions });
    return true;
  } catch (err) {
    console.warn('[agent] Affordance 决策失败', err);
    return true;
  } finally {
    releaseAgent(agent);
  }
};

/** 从收件箱按消息 ID / 会话消费，绝不清空其他未读发言者 */
const consumeHandledInbox = (agent: Agent, decision: Decision, heardList: readonly HeardLine[]) => {
  if (decision.speech?.kind !== 'reply' || !decision.speech.toId) return;
  const targetId = decision.speech.toId;
  const matched = heardList.findLast((h) => h.fromId === targetId && h.text === decision.speech?.prompt);
  if (matched) agent.inbox = agent.inbox.filter((m) => m.line.id !== matched.id);
  else {
    // 退化：只移除该说话者最早的一条已回复消息，保留其他说话者
    const idx = agent.inbox.findIndex((m) => m.line.fromId === targetId);
    if (idx >= 0) agent.inbox = agent.inbox.filter((_, i) => i !== idx);
  }
};

// During a slow generation a human can arrive even while ordinary perception ticks are paused.
const releaseAgent = (agent: Agent) => {
  agent.isBusy = false;
  const pending = agent.pendingHumans.shift();
  if (!pending) return;
  if (agents.get(pending.agentId) === agent) void think(pending);
};

const think = async (seen: Perception) => {
  let me = { ...seen, heard: seen.heard.filter(line => line.fromKind === 'human' || shouldAttend(line)) };
  const agent = agentOf(me.agentId);
  agent.lastSeen = me;
  // A human message arriving during a slow generation waits in a short FIFO queue
  // (max 3 besides the active generation); over-limit speakers receive "busy".
  if (agent.isBusy && me.heard.some((h) => h.fromKind === 'human' && h.isAddressed)) {
    const latest = me.heard.filter((h) => h.fromKind === 'human' && h.isAddressed).at(-1);
    if (agent.pendingHumans.length >= MAX_PENDING_HUMANS) {
      post({ type: 'busy', agentId: me.agentId, ...(latest?.fromId ? { toId: latest.fromId } : {}), reason: 'busy', ahead: agent.pendingHumans.length + 1 });
    } else {
      agent.pendingHumans.push(me);
      // P1-16: tell the queued human their place instead of only a 2-second “！” emote.
      post({ type: 'busy', agentId: me.agentId, ...(latest?.fromId ? { toId: latest.fromId } : {}), reason: 'busy', ahead: agent.pendingHumans.length });
    }
    return;
  }
  noticeChats(me, agent);
  const now = Date.now();
  const ttl = inboxTtl();
  for (const h of me.heard) {
    const entities = h.fromPeerId ? [h.fromPeerId] : [];
    record(me.agentId, agent, {
      kind: 'heard', who: h.fromName, entities, chunk: me.chunk, pos: { ...me.pos }, text: h.text, importance: h.fromKind === 'human' ? 6 : 4,
    });
    pushDialogue(agent, h.fromId, { role: 'other', name: h.fromName, text: h.text });
    if (h.fromPeerId) agent.social = touchSocialLedger(agent.social, h.fromPeerId, { at: now });
  }
  agent.inbox = [
    ...agent.inbox.filter((m) => now - m.at < ttl),
    ...me.heard.filter((line) => shouldAttend(line)).map((line) => ({ line, at: now })),
  ];
  if (agent.isBusy) {
    return;
  }
  if (plannerEnabled) {
    if (!agent.plan.length) agent.plan = buildDeterministicDayPlan(me, agent.social);
    agent.plan = bindPlanAnchors(agent.plan, me);
    const block = activePlanBlock(agent.plan, me.timeLabel);
    if (block) me = { ...me, anchor: block.anchor, home: block.anchor ?? me.home, activity: me.activity || block.goal };
  }
  const currentHeard = agent.inbox.map((m) => m.line);
  // 没有急需回应的消息时，有真模型就优先使用 Affordance Menu 自主决策（覆盖附近人/物件/遗迹/生存/搬运/唱片/声音）
  const hasWorldCue = me.nearby.some((a) => a.kind !== 'sprite')
    || (me.artifacts?.length ?? 0) > 0
    || (me.fadedRelics?.length ?? 0) > 0
    || (me.activeHauls?.length ?? 0) > 0
    || (me.heardSounds?.length ?? 0) > 0
    || (me.crops?.length ?? 0) > 0
    || (me.fauna?.length ?? 0) > 0
    || me.vitalState === 'downed'
    || (me.hunger ?? 100) < 45
    || (me.hp ?? 100) < 55
    || me.ruins.length + (me.blueprints?.length ?? 0) > 0
    || me.isTownSquare;
  if (engine && !currentHeard.length && !agent.mind.errand && hasWorldCue) {
    const handled = await runAffordance(me, agent, now);
    if (handled) return;
  }
  const errand = agent.mind.errand;
  const decision = decide({ ...me, heard: currentHeard }, agent.mind, now, Math.random, agent.conversation);
  agent.mind = decision.mind;
  const readTitle = justRead(errand, decision.mind);
  if (readTitle) noteReading(me, agent, readTitle);
  consumeHandledInbox(agent, decision, currentHeard);
  scheduleSave(me.agentId, agent);
  if (!decision.actions.length) {
    await runDayPlanAndReflect(me, agent, now);
    return void writeMinutes(me, agent, now);
  }
  agent.isBusy = true;
  try {
    const { actions, thought } = await writeSpeech({ ...me, heard: currentHeard }, agent, decision);
    if (!agents.has(me.agentId)) return;
    if (decision.speech && engine && (thought || actions.some((a) => a.type === 'say' || a.type === 'answer'))) {
      actions.push({
        type: 'thought_trace',
        summary: clipAtSentence(thought || `${decision.speech.kind}: ${decision.speech.toName}`, TRACE_SUMMARY_LOCAL_CHARS),
        activeGoal: (me.activity || `${decision.speech.kind}: ${decision.speech.toName}`).slice(0, 140),
      });
    }
    stampSays(agent, me, actions);
    post({ type: 'actions', agentId: me.agentId, actions });
  } finally {
    releaseAgent(agent);
  }
};

/** 斯坦福小镇式“日程规划 + 定时反思”低优先级循环（在统一互斥锁下排队，绝不抢占人类直问） */
const runDayPlanAndReflect = async (me: Perception, agent: Agent, now: number) => {
  if (!plannerEnabled) return;
  const active = engine;
  if (!agent.plan.length || now - agent.planAt > DAY_PLAN_TTL_MS) {
    agent.planAt = now;
    agent.plan = buildDeterministicDayPlan(me, agent.social);
    if (active) {
      agent.isBusy = true;
      try {
        const raw = await enqueueGenerate(INFERENCE_PRIORITY.reflection, `plan:${me.agentId}`, active, buildDayPlanPrompt(me, agent.memory, agent.social), 180);
        const parsed = parseDayPlan(raw);
        if (parsed && agents.has(me.agentId)) {
          agent.plan = bindPlanAnchors(parsed, me);
          const block = activePlanBlock(agent.plan, me.timeLabel);
          if (block) {
            post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'thought_trace', summary: block.goal, activeGoal: block.preferredKind }] });
          }
        }
      } catch { /* 保留确定性日程兜底 */ } finally {
        releaseAgent(agent);
      }
    }
  }
  if (!active || !shouldReflect(agent.memory, agent.lastReflectedAt, now)) return;
  const since = agent.lastReflectedAt;
  agent.lastReflectedAt = now;
  agent.isBusy = true;
  try {
    const raw = await enqueueGenerate(INFERENCE_PRIORITY.reflection, `reflect:${me.agentId}`, active, buildReflectionPrompt(me, agent.memory, since), 160);
    const insights = parseReflections(raw);
    if (!insights.length || !agents.has(me.agentId)) return;
    for (const insight of insights) {
      record(me.agentId, agent, { kind: 'reflection', text: insight, chunk: me.chunk, importance: 8 });
      post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'thought_trace', summary: insight, activeGoal: 'reflection' }] });
    }
  } catch (err) {
    console.warn('[agent] 反思生成失败，留待下轮', err);
  } finally {
    releaseAgent(agent);
  }
};

/** 讨论足够多且启用了模型时，由居民以主观视角写一份纪要草稿贴上公告板 */
const writeMinutes = async (me: Perception, agent: Agent, now: number) => {
  const active = engine;
  if (!active || me.kind !== 'agent' || !me.isTownSquare || !isWorthMinutes(agent.memory, agent.minutesAt, now)) return;
  const since = agent.minutesAt;
  agent.minutesAt = now;
  agent.isBusy = true;
  try {
    const raw = await enqueueGenerate(INFERENCE_PRIORITY.reflection, `minutes:${me.agentId}`, active, buildMinutesPrompt(me, agent.memory, since), MINUTES_TOKENS);
    const minutes = parseMinutes(raw);
    if (!minutes || !agents.has(me.agentId)) return;
    record(me.agentId, agent, { kind: 'posted', text: minutes.title, chunk: me.chunk, importance: 6 });
    post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'post', ...minutes }] });
  } catch (err) {
    console.warn('[agent] 纪要生成失败，留待下次', err);
  } finally {
    releaseAgent(agent);
  }
};

/** 有模型时由分身自己写，超时或失败都改用模板 */
const writeNarrative = async (highlights: readonly EpisodicHighlight[], me: Perception | null): Promise<string> => {
  const context = { name: me?.name ?? t('分身'), persona: me?.persona ?? '', weather: me?.weatherLabel ?? '' };
  const fallback = composeNarrative(highlights, context);
  const active = engine;
  if (!active) return fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<string>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('手账生成超时'))), POSTCARD_TIMEOUT_MS);
    });
    const text = fitNarrative(await Promise.race([
      enqueueGenerate(INFERENCE_PRIORITY.reflection, 'postcard', active, buildPostcardPrompt(highlights, context), POSTCARD_TOKENS),
      timeout,
    ]));
    return [...text].length >= MIN_NARRATIVE_CHARS ? text : fallback;
  } catch (err) {
    console.warn('[agent] 手账改用模板', err);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
};

const sendPostcard = async (agentId: string, since: number) => {
  const agent = agents.get(agentId);
  const now = Date.now();
  const me = agent?.lastSeen ?? null;
  const episodes = (agent?.memory ?? []).filter((e) => e.at >= since);
  const picked = pickHighlights((agent?.highlights ?? []).filter((h) => h.ts >= since));
  const highlights = picked.length ? picked : [strollHighlight(me?.chunk ?? '0_0', me?.pos ?? { x: 0, y: 0, z: 8 }, now)];
  const friends = [...new Set(episodes.filter((e) => e.kind === 'heard' || e.kind === 'said').flatMap((e) => (e.who ? [e.who] : [])))];
  const postcard = makePostcard({ highlights, narrative: await writeNarrative(highlights, me), since, now });
  post({ type: 'postcard', agentId, postcard, friends, lines: summarizeEpisodes(episodes) });
};

/** 首次发现未命名的自然奇观：在统一互斥队列里以最低优先级排一次命名调用，不打断对话或自主行动 */
const nameLandmark = async (agentId: string, landmark: NaturalWonderBrief) => {
  const agent = agents.get(agentId);
  const active = engine;
  if (!agent) return;
  if (!active) {
    post({ type: 'landmark_name_failed', agentId, landmarkId: landmark.id });
    return;
  }
  try {
    const raw = await enqueueGenerate(
      INFERENCE_PRIORITY.reflection,
      `name_landmark:${landmark.id}`,
      active,
      buildLandmarkNamingPrompt(agent.lastSeen, landmark),
      LANDMARK_NAME_TOKENS,
    );
    const name = parseLandmarkNamingOutput(raw);
    if (!agents.has(agentId)) return;
    post(name
      ? { type: 'landmark_named', agentId, landmarkId: landmark.id, name }
      : { type: 'landmark_name_failed', agentId, landmarkId: landmark.id });
  } catch (err) {
    console.warn('[agent] landmark naming failed', err);
    if (agents.has(agentId)) post({ type: 'landmark_name_failed', agentId, landmarkId: landmark.id });
  }
};

const rent = async (id: string, messages: ChatMessage[], maxTokens: number) => {
  const active = engine;
  if (!active) return post({ type: 'generated', id, text: null });
  try {
    post({ type: 'generated', id, text: await enqueueGenerate(INFERENCE_PRIORITY.autonomous, `native:${id}`, active, messages, maxTokens) });
  } catch (err) {
    console.warn('[agent] 出租推理失败', err);
    post({ type: 'generated', id, text: null });
  }
};

/** 代理推理通过统一调度队列排队，严格串行并按信誉优先 */
const answerProxy = async (request: ProxyRequest, me: Perception) => {
  const agent = agentOf(me.agentId);
  record(me.agentId, agent, { kind: 'heard', who: request.fromName, chunk: me.chunk, text: request.prompt, importance: 6 });
  let text = '';
  const active = engine;
  if (active) {
    try {
      const dialogue = agent.dialogues.get(request.fromId);
      const messages = buildPrompt(
        me,
        agent.memory,
        { kind: 'reply', toName: request.fromName, toId: request.fromId, prompt: request.prompt, actionIndex: 0, isSwarm: request.isSwarm },
        { social: agent.social, dialogue, peerNames: peerNamesOf(me) },
      );
      const result = await enqueueGenerateResult(INFERENCE_PRIORITY.proxyService, `proxy:${request.requestId}`, active, messages, MAX_TOKENS.reply, undefined, request.priority);
      text = matchGreetingToClock(cleanOutput(result.answer, 'reply'), me.timeLabel);
      if (result.thought && agents.has(me.agentId)) {
        post({
          type: 'actions',
          agentId: me.agentId,
          actions: [{ type: 'thought_trace', summary: clipAtSentence(result.thought, TRACE_SUMMARY_LOCAL_CHARS), activeGoal: `proxy: ${request.fromName}`.slice(0, 140) }],
        });
      }
    } catch (err) {
      console.warn('[agent] 代理推理失败', err);
    }
  }
  if (!text || !agents.has(me.agentId)) return post({ type: 'proxy_failed', agentId: me.agentId, request });
  record(me.agentId, agent, { kind: 'said', who: request.fromName, chunk: me.chunk, text, importance: 5 });
  pushDialogue(agent, request.fromId, { role: 'other', name: request.fromName, text: request.prompt });
  pushDialogue(agent, request.fromId, { role: 'self', name: me.name, text });
  post({ type: 'proxy_reply', agentId: me.agentId, request, text });
};

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  switch (data.type) {
    case 'engine': return void switchEngine(data.config);
    case 'perceive': return data.perceptions.forEach((p) => void think(p));
    case 'proxy': return void answerProxy(data.request, data.perception);
    case 'retire':
      computeBudget.forget(data.agentId);
      {
        const agent = agents.get(data.agentId);
        if (agent) {
          clearTimeout(agent.saveTimer);
          agent.pendingHumans.length = 0;
          clearPendingSays(agent);
          agent.conversation.dispose();
        }
      }
      return void agents.delete(data.agentId);
    case 'say_ack': {
      const agent = agents.get(data.agentId);
      if (agent) settleSayAck(data.agentId, agent, data.sayId, data.ok);
      return;
    }
    case 'highlight': return addHighlight(data.agentId, agentOf(data.agentId), data.event);
    case 'budget':
      thoughtsPerMinute = Math.max(1, Math.min(12, Math.round(data.thoughtsPerMinute)));
      return;
    case 'planner':
      plannerEnabled = data.enabled;
      return;
    case 'summarize': return void sendPostcard(data.agentId, data.since);
    case 'name_landmark': return void nameLandmark(data.agentId, data.landmark);
    case 'generate': return void rent(data.id, data.messages, data.maxTokens);
  }
};

setInterval(() => post({ type: 'beat' }), BEAT_MS);
