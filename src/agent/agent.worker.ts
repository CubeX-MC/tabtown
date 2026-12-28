import { createBridgeEngine } from './engines/bridgeEngine';
import { createMind, decide, shouldAttend, type Decision, type Mind } from './engines/fsmEngine';
import { createTransformersEngine } from './engines/transformersEngine';
import { createWebllmEngine } from './engines/webllmEngine';
import { buildMinutesPrompt, isWorthMinutes, MINUTES_TOKENS, parseMinutes } from './minutes';
import { loadMemory, remember, saveMemory, summarizeEpisodes } from './memory';
import { buildPostcardPrompt, composeNarrative, fitNarrative, keepHighlight, makePostcard, pickHighlights, POSTCARD_TOKENS, quoteOf, SNAPSHOT_SALIENCE, strollHighlight, toHighlight } from './postcard';
import { buildPrompt, cleanOutput, MAX_TOKENS } from './prompt';
import { stableActorId } from '../net/validator';
import { createProxyQueue } from './proxyQueue';
import type { EpisodicHighlight } from '../types/protocol';
import type { AgentAction, EngineConfig, EngineReport, Episode, ChatMessage, FromWorker, HeardLine, HighlightEvent, Perception, ProxyRequest, TextEngine, ToWorker } from './types';
import { t } from '../i18n';

/**
 * 智能体运行时。感知、记忆、决策与推理全部在此线程完成，主线程只执行动作。
 * 同时提供稳定心跳：Worker 定时器在页面隐藏时不会像 rAF 那样停摆，AFK 分身得以继续活动。
 */
const BEAT_MS = 1000 / 15;
const SAVE_DEBOUNCE_MS = 3_000;
const INBOX_TTL_MS = 12_000;
/** 代理回复之间留出间隔：既不触发对方的聊天限频，也给 3D 渲染留出 GPU */
const PROXY_GAP_MS = 2_200;
const POSTCARD_TIMEOUT_MS = 15_000;
const MIN_NARRATIVE_CHARS = 20;
/** 同一个人短时间内多次搭话只算一件事 */
const CHAT_HIGHLIGHT_GAP_MS = 60_000;

interface Agent {
  mind: Mind;
  memory: Episode[];
  isBusy: boolean;
  /** 正忙或刚说完话时先收着，稍后再回 */
  inbox: { line: HeardLine; at: number }[];
  minutesAt: number;
  highlights: EpisodicHighlight[];
  lastSeen: Perception | null;
  saveTimer?: ReturnType<typeof setTimeout>;
}

const agents = new Map<string, Agent>();
let engine: TextEngine | null = null;
let engineToken = 0;

const post = (message: FromWorker) => self.postMessage(message);
const report = (r: EngineReport) => post({ type: 'engine', report: r });
/** 本项目自己抛出的错误是中文，可直接展示；第三方库的英文报错只进控制台 */
const describeFailure = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  if (/'Cache'|quota/i.test(message)) return t('浏览器存不下这个模型。无痕窗口放不了大模型，请换普通窗口，或清出磁盘空间后再试');
  return /\p{Script=Han}/u.test(message) ? message : t('模型没能加载，可能是网络中断或显存不足');
};

const createEngine = (config: Exclude<EngineConfig, { tier: 0 }>, onProgress: (p: number, t: string) => void) =>
  config.backend === 'bridge'
    ? createBridgeEngine(config.baseUrl, config.model)
    : config.backend === 'webllm'
      ? createWebllmEngine(config.modelId, onProgress, config.source)
      : createTransformersEngine(config.modelId, onProgress, config.source);

let activeGenerations = 0;
/** 统一的生成入口：占用 GPU 期间通知主线程把渲染降到 30 帧 */
const generate = async (active: TextEngine, messages: ChatMessage[], maxTokens: number): Promise<string> => {
  if (!active.usesGpu) return active.generate(messages, maxTokens);
  activeGenerations += 1;
  if (activeGenerations === 1) post({ type: 'inferring', isActive: true });
  try {
    return await active.generate(messages, maxTokens);
  } finally {
    activeGenerations -= 1;
    if (activeGenerations === 0) post({ type: 'inferring', isActive: false });
  }
};

const switchEngine = async (config: EngineConfig) => {
  const token = ++engineToken;
  const previous = engine;
  engine = null;
  await previous?.dispose().catch((err: unknown) => console.warn('[agent] 释放引擎失败', err));
  if (config.tier === 0) return report({ tier: 0, state: 'ready', progress: 1, message: '' });
  report({ tier: config.tier, state: 'loading', progress: 0, message: t('正在连接') });
  try {
    const next = await createEngine(config, (progress, message) => {
      if (token === engineToken) report({ tier: config.tier, state: 'loading', progress, message });
    });
    if (token !== engineToken) return void next.dispose(); // 加载期间用户又切换了引擎
    engine = next;
    report({ tier: config.tier, state: 'ready', progress: 1, message: '' });
  } catch (err) {
    console.warn('[agent] 引擎加载失败', err);
    if (token === engineToken) report({ tier: 0, state: 'error', progress: 0, message: describeFailure(err) });
  }
};

const agentOf = (id: string): Agent => {
  const existing = agents.get(id);
  if (existing) return existing;
  const agent: Agent = { mind: createMind(Date.now()), memory: [], isBusy: false, inbox: [], minutesAt: 0, highlights: [], lastSeen: null };
  agents.set(id, agent);
  loadMemory(stableActorId(id)).then(
    (stored) => {
      agent.memory = [...stored, ...agent.memory];
    },
    (err: unknown) => console.warn('[agent] 记忆读取失败', err),
  );
  return agent;
};

const record = (id: string, agent: Agent, episode: Omit<Episode, 'at'>) => {
  agent.memory = remember(agent.memory, { ...episode, at: Date.now() });
  clearTimeout(agent.saveTimer);
  agent.saveTimer = setTimeout(() => {
    saveMemory(stableActorId(id), agent.memory).catch((err: unknown) => console.warn('[agent] 记忆保存失败', err));
  }, SAVE_DEBOUNCE_MS);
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

/** 刚读完的公告。静默观察时不会开口评论，但读过就是读过，记忆不能跟着台词一起丢 */
const justRead = (before: Mind['errand'], after: Mind): string | null =>
  before?.kind === 'read' && !after.errand ? before.note.title : null;

const noteReading = (me: Perception, agent: Agent, title: string) => {
  record(me.agentId, agent, { kind: 'read', text: title });
  addHighlight(me.agentId, agent, { kind: 'encounter', chunk: me.chunk, pos: { ...me.pos }, rawSummary: title });
};

const episodeOf = (action: AgentAction, me: Perception, hasRead: boolean): Omit<Episode, 'at'> | null => {
  switch (action.type) {
    case 'say': {
      if (hasRead && !action.toId) return null; // 读后感，已由 noteReading 记下
      return { kind: 'said', who: me.nearby.find((n) => n.id === action.toId)?.name, text: action.text };
    }
    case 'answer': return { kind: 'answered', text: action.title };
    case 'post': return { kind: 'posted', text: action.title };
    case 'build': return { kind: 'built', text: action.prefabId === 'tree' ? t('一棵树') : t('一张长椅') };
    default: return null;
  }
};

/** 没说出来的话就不说；只有真人当面问起时，用一个问号表示“没听懂”，绝不拿套话顶替 */
const withoutSpeech = ({ actions, speech }: Decision): AgentAction[] =>
  actions.flatMap((action, i): AgentAction[] => {
    if (i !== speech?.actionIndex) return [action];
    return action.type === 'say' && action.replyTo ? [{ type: 'emote', symbol: '？' }] : [];
  });

/** 台词全部由模型写 */
const writeSpeech = async (me: Perception, agent: Agent, decision: Decision): Promise<AgentAction[]> => {
  const { speech, actions } = decision;
  if (!speech) return actions;
  if (!engine) return withoutSpeech(decision);
  try {
    post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'think' }] });
    const text = cleanOutput(await generate(engine, buildPrompt(me, agent.memory, speech), MAX_TOKENS[speech.kind]), speech.kind);
    if (!text) return withoutSpeech(decision);
    return actions.map((action, i) => {
      if (i !== speech.actionIndex) return action;
      if (action.type === 'say') return { ...action, text };
      return action.type === 'answer' ? { ...action, body: text } : action;
    });
  } catch (err) {
    console.warn('[agent] 模型生成失败，这次不说话', err);
    return withoutSpeech(decision);
  }
};

const think = async (me: Perception) => {
  const agent = agentOf(me.agentId);
  agent.lastSeen = me;
  noticeChats(me, agent);
  me.heard.forEach((h) => record(me.agentId, agent, { kind: 'heard', who: h.fromName, text: h.text }));
  const now = Date.now();
  agent.inbox = [
    ...agent.inbox.filter((m) => now - m.at < INBOX_TTL_MS),
    ...me.heard.filter((line) => shouldAttend(line)).map((line) => ({ line, at: now })),
  ];
  if (agent.isBusy) return;
  const errand = agent.mind.errand;
  const decision = decide({ ...me, heard: agent.inbox.map((m) => m.line) }, agent.mind, now);
  agent.mind = decision.mind;
  const readTitle = justRead(errand, decision.mind);
  if (readTitle) noteReading(me, agent, readTitle);
  if (decision.speech?.kind === 'reply') agent.inbox = [];
  if (!decision.actions.length) return void writeMinutes(me, agent, now);
  agent.isBusy = true;
  try {
    const actions = await writeSpeech(me, agent, decision);
    if (!agents.has(me.agentId)) return; // 生成期间已退场
    actions.forEach((action) => {
      const episode = episodeOf(action, me, !!readTitle);
      if (episode) record(me.agentId, agent, episode);
      if (episode?.kind === 'said') {
        addHighlight(me.agentId, agent, { kind: 'encounter', chunk: me.chunk, pos: { ...me.pos }, ...(episode.who && { otherActorName: episode.who }), rawSummary: episode.text });
      }
    });
    post({ type: 'actions', agentId: me.agentId, actions });
  } finally {
    agent.isBusy = false;
  }
};

/** 讨论足够多且启用了模型时，由居民以主观视角写一份纪要草稿贴上公告板 */
const writeMinutes = async (me: Perception, agent: Agent, now: number) => {
  if (!engine || me.kind !== 'agent' || !me.isTownSquare || !isWorthMinutes(agent.memory, agent.minutesAt, now)) return;
  const since = agent.minutesAt;
  agent.minutesAt = now;
  agent.isBusy = true;
  try {
    const minutes = parseMinutes(await generate(engine, buildMinutesPrompt(me, agent.memory, since), MINUTES_TOKENS));
    if (!minutes || !agents.has(me.agentId)) return;
    record(me.agentId, agent, { kind: 'posted', text: minutes.title });
    post({ type: 'actions', agentId: me.agentId, actions: [{ type: 'post', ...minutes }] });
  } catch (err) {
    console.warn('[agent] 纪要生成失败，留待下次', err);
  } finally {
    agent.isBusy = false;
  }
};

/** 有模型时由分身自己写，超时或失败都改用模板 */
const writeNarrative = async (highlights: readonly EpisodicHighlight[], me: Perception | null): Promise<string> => {
  const context = { name: me?.name ?? t('分身'), persona: me?.persona ?? '', weather: me?.weatherLabel ?? '' };
  const fallback = composeNarrative(highlights, context);
  if (!engine) return fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<string>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('手账生成超时'))), POSTCARD_TIMEOUT_MS);
    });
    const text = fitNarrative(await Promise.race([generate(engine, buildPostcardPrompt(highlights, context), POSTCARD_TOKENS), timeout]));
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

const queue = createProxyQueue<{ request: ProxyRequest; perception: Perception }>();
let isServing = false;

const answerProxy = async ({ request, perception: me }: { request: ProxyRequest; perception: Perception }) => {
  const agent = agentOf(me.agentId);
  record(me.agentId, agent, { kind: 'heard', who: request.fromName, text: request.prompt });
  let text = '';
  if (engine) {
    try {
      const messages = buildPrompt(me, agent.memory, { kind: 'reply', toName: request.fromName, prompt: request.prompt, actionIndex: 0, isSwarm: request.isSwarm });
      text = cleanOutput(await generate(engine, messages, MAX_TOKENS.reply), 'reply');
    } catch (err) {
      console.warn('[agent] 代理推理失败', err);
    }
  }
  if (!text || !agents.has(me.agentId)) return post({ type: 'proxy_failed', agentId: me.agentId, request });
  record(me.agentId, agent, { kind: 'said', who: request.fromName, text });
  post({ type: 'proxy_reply', agentId: me.agentId, request, text });
};

const serveQueue = async () => {
  if (isServing) return;
  isServing = true;
  try {
    for (let next = queue.take(Date.now()); next; next = queue.take(Date.now())) {
      await answerProxy(next);
      if (queue.size()) await new Promise((r) => setTimeout(r, PROXY_GAP_MS));
    }
  } finally {
    isServing = false;
  }
};

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  switch (data.type) {
    case 'engine': return void switchEngine(data.config);
    case 'perceive': return data.perceptions.forEach((p) => void think(p));
    case 'proxy':
      queue.push({ request: data.request, perception: data.perception }, data.request.priority, Date.now());
      return void serveQueue();
    case 'retire': return void agents.delete(data.agentId);
    case 'highlight': return addHighlight(data.agentId, agentOf(data.agentId), data.event);
    case 'summarize': return void sendPostcard(data.agentId, data.since);
  }
};

setInterval(() => post({ type: 'beat' }), BEAT_MS);
