import { kvGet, kvSet } from '../crypto/idb';
import type { ChunkKey, PeerId, Vec3 } from '../types/protocol';
import type { Episode } from './types';
import { t } from '../i18n';

/**
 * 浏览器端零 Embedding 结构化情景记忆 + 人物关系账本（Social Ledger）：
 * - IndexedDB 持久化，默认保留最近 1,000 条，超限按日压缩为摘要节点；
 * - 检索采用确定性混合评分：Score = 0.35 * Recency + 0.30 * Importance + 0.35 * BM25AndEntityOverlap；
 * - 严禁在浏览器内加载额外向量 Embedding 模型，保证零安装体验与显存安全。
 */

export const MEMORY_CAPACITY = 1_000;
const COMPRESS_BATCH = 200;
const MAX_QUOTE = 28;
const RECENCY_HALF_LIFE_H = 24;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const SOCIAL_LIMIT = 200;

export interface SocialRecord {
  lastSeenAt: number;
  interactionCount: number;
  impressionSummary: string;
  fulfilledClaims: number;
  defaultedClaims: number;
}

export type SocialLedger = Record<PeerId, SocialRecord>;

const quote = (text: string): string => (text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text);
const unique = (list: (string | undefined)[]): string[] => [...new Set(list.filter((v): v is string => !!v))];

const DEFAULT_IMPORTANCE: Record<Episode['kind'], number> = {
  reflection: 8,
  summary: 6,
  answered: 7,
  posted: 6,
  built: 5,
  restored: 7,
  echoed: 4,
  said: 4,
  heard: 4,
  read: 3,
};

/** 确定性中英混合分词：ASCII 按词，CJK 按单字+二元组，无需外部模型 */
export const tokenize = (text: string): string[] => {
  const lower = text.toLowerCase();
  const ascii = lower.match(/[a-z0-9_]{2,}/g) ?? [];
  const hanRuns = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  const hanTokens: string[] = [];
  for (const run of hanRuns) {
    if (run.length === 1) hanTokens.push(run);
    else {
      for (let i = 0; i < run.length - 1; i += 1) hanTokens.push(run.slice(i, i + 2));
    }
  }
  return [...ascii, ...hanTokens];
};

/** 把一段经历归纳为几句人能读懂的话 */
export const summarizeEpisodes = (episodes: readonly Episode[]): string[] => {
  const of = (kind: Episode['kind']) => episodes.filter((e) => e.kind === kind);
  const talks = episodes.filter((e) => (e.kind === 'heard' || e.kind === 'said') && e.who);
  const conversations = unique(talks.map((x) => x.who)).map((who) => {
    const withWho = talks.filter((x) => x.who === who);
    const last = withWho.filter((x) => x.kind === 'heard').at(-1);
    return last ? t('和{0}聊了 {1} 句，对方说：“{2}”', who, withWho.length, quote(last.text)) : t('向{0}打了招呼', who);
  });
  const reads = unique(of('read').map((e) => e.text));
  const restored = of('restored');
  return [
    ...of('summary').map((e) => e.text),
    ...conversations,
    ...(reads.length ? [t('读了公告：{0}{1}', reads.slice(-3).map((x) => `《${quote(x)}》`).join('、'), reads.length > 3 ? t(' 等 {0} 条', reads.length) : '')] : []),
    ...of('answered').map((e) => t('在图书馆回答了“{0}”', quote(e.text))),
    ...of('posted').map((e) => t('贴出了《{0}》', quote(e.text))),
    ...of('built').map((e) => t('在草地上摆了{0}', e.text)),
    ...(restored.length ? [t('铭记了 {0} 处褪色遗迹', restored.length)] : []),
  ];
};

/** 补齐结构化元信息，保证旧记录与新记录统一格式 */
export const normalizeEpisode = (episode: Episode): Episode => ({
  ...episode,
  id: episode.id ?? `m-${episode.at}-${Math.random().toString(36).slice(2, 7)}`,
  importance: Math.min(10, Math.max(1, episode.importance ?? DEFAULT_IMPORTANCE[episode.kind] ?? 3)),
  entities: episode.entities ?? [],
  tags: episode.tags ?? [],
});

const dayBucket = (ts: number): string => new Date(ts).toISOString().slice(0, 10);

/** 追加一段经历；超出容量时按日压缩最旧的一批为摘要节点 */
export const remember = (episodes: readonly Episode[], next: Episode): Episode[] => {
  const all = [...episodes, normalizeEpisode(next)];
  if (all.length <= MEMORY_CAPACITY) return all;
  const old = all.slice(0, COMPRESS_BATCH);
  const byDay = new Map<string, Episode[]>();
  for (const e of old) {
    const day = dayBucket(e.at);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const summaries: Episode[] = [...byDay.entries()].map(([day, group]) => normalizeEpisode({
    at: group.at(-1)!.at,
    kind: 'summary',
    importance: Math.min(9, Math.max(5, Math.round(group.reduce((s, e) => s + (e.importance ?? 4), 0) / group.length) + 1)),
    entities: unique(group.flatMap((e) => e.entities ?? [])).slice(0, 12),
    tags: [`day:${day}`, ...unique(group.flatMap((e) => e.tags ?? [])).slice(0, 8)],
    text: summarizeEpisodes(group).slice(-4).join('；'),
  }));
  return [...summaries, ...all.slice(COMPRESS_BATCH)];
};

const formatEpisode = (e: Episode): string => {
  if (e.kind === 'heard') return t('{0}说：{1}', e.who, e.text);
  if (e.kind === 'said') return t('你说：{0}', e.text);
  return e.text;
};

/** 兼容简化调用：返回最近 limit 条可读记忆 */
export const recall = (episodes: readonly Episode[], limit = 6): string =>
  episodes.slice(-limit).map(formatEpisode).join('\n');

export interface RecallQuery {
  text: string;
  nearbyPeerIds?: readonly PeerId[];
  chunk?: ChunkKey;
  pos?: Vec3;
  now?: number;
  limit?: number;
}

export interface ScoredMemory {
  episode: Episode;
  score: number;
}

/**
 * 确定性混合检索（零 Embedding）：
 * Score = 0.35 * Recency + 0.30 * Importance + 0.35 * BM25AndEntityOverlap
 */
export const retrieveMemories = (episodes: readonly Episode[], query: RecallQuery): ScoredMemory[] => {
  const limit = query.limit ?? 6;
  if (!episodes.length || limit <= 0) return [];
  const now = query.now ?? Date.now();
  const qTokens = unique(tokenize(query.text));
  const entitySet = new Set(query.nearbyPeerIds ?? []);

  const docs = episodes.map((e) => {
    const tokens = tokenize(`${e.who ?? ''} ${e.text} ${(e.tags ?? []).join(' ')}`);
    const tf = new Map<string, number>();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    return { e, tokens, tf, len: Math.max(1, tokens.length) };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const df = new Map<string, number>();
  for (const tok of qTokens) {
    df.set(tok, docs.reduce((s, d) => s + Number(d.tf.has(tok)), 0));
  }
  const bm25Scores = docs.map((d) => {
    if (!qTokens.length) return 0;
    let sum = 0;
    for (const tok of qTokens) {
      const f = d.tf.get(tok) ?? 0;
      if (!f) continue;
      const docFreq = df.get(tok) ?? 0;
      const idf = Math.log(1 + (docs.length - docFreq + 0.5) / (docFreq + 0.5));
      sum += idf * ((f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + BM25_B * (d.len / avgLen))));
    }
    return sum;
  });
  const maxBm25 = Math.max(0.0001, ...bm25Scores);

  return docs
    .map((d, i) => {
      const ageH = Math.max(0, (now - d.e.at) / 3_600_000);
      const recency = Math.exp((-Math.LN2 * ageH) / RECENCY_HALF_LIFE_H);
      const importance = Math.min(1, Math.max(0.1, (d.e.importance ?? DEFAULT_IMPORTANCE[d.e.kind] ?? 3) / 10));
      const bm25Norm = qTokens.length ? (bm25Scores[i] ?? 0) / maxBm25 : 0;
      const entityHit = entitySet.size > 0 && (d.e.entities ?? []).some((id) => entitySet.has(id)) ? 1 : 0;
      const chunkHit = query.chunk && d.e.chunk === query.chunk ? 0.15 : 0;
      const relevance = Math.min(1, (qTokens.length && entitySet.size ? bm25Norm * 0.65 + entityHit * 0.35 : Math.max(bm25Norm, entityHit)) + chunkHit);
      return { episode: d.e, score: 0.35 * recency + 0.30 * importance + 0.35 * relevance };
    })
    .sort((a, b) => b.score - a.score || b.episode.at - a.episode.at)
    .slice(0, limit);
};

export const recallText = (episodes: readonly Episode[], query: RecallQuery): string =>
  retrieveMemories(episodes, query).map(({ episode }) => formatEpisode(episode)).join('\n');

/** 更新人物关系账本（Social Ledger），按最近交互时间保留至多 200 位 */
export const touchSocialLedger = (
  ledger: SocialLedger,
  peerId: PeerId,
  patch: { at: number; note?: string; fulfilledDelta?: number; defaultedDelta?: number; bump?: boolean },
): SocialLedger => {
  const prev = ledger[peerId] ?? { lastSeenAt: 0, interactionCount: 0, impressionSummary: '', fulfilledClaims: 0, defaultedClaims: 0 };
  const next: SocialLedger = {
    ...ledger,
    [peerId]: {
      lastSeenAt: Math.max(prev.lastSeenAt, patch.at),
      interactionCount: prev.interactionCount + (patch.bump === false ? 0 : 1),
      impressionSummary: patch.note ? patch.note.slice(0, 120) : prev.impressionSummary,
      fulfilledClaims: Math.max(0, prev.fulfilledClaims + (patch.fulfilledDelta ?? 0)),
      defaultedClaims: Math.max(0, prev.defaultedClaims + (patch.defaultedDelta ?? 0)),
    },
  };
  const keys = Object.keys(next);
  if (keys.length <= SOCIAL_LIMIT) return next;
  const keep = keys.sort((a, b) => (next[b]?.lastSeenAt ?? 0) - (next[a]?.lastSeenAt ?? 0)).slice(0, SOCIAL_LIMIT);
  return Object.fromEntries(keep.map((k) => [k, next[k]!]));
};

export const formatSocialContext = (ledger: SocialLedger, peerIds: readonly PeerId[], names: Readonly<Record<string, string>> = {}): string =>
  unique([...peerIds])
    .filter((id) => ledger[id])
    .slice(0, 4)
    .map((id) => {
      const r = ledger[id]!;
      const label = names[id] ?? id.slice(0, 8);
      const trust = r.fulfilledClaims || r.defaultedClaims ? t('，守约{0}/失信{1}', r.fulfilledClaims, r.defaultedClaims) : '';
      return t('{0}（互动 {1} 次{2}{3}）', label, r.interactionCount, trust, r.impressionSummary ? t('，印象：{0}', r.impressionSummary) : '');
    })
    .join('\n');

export const WORKING_DEDUP_LIMIT = 200;

export interface WorkingDialogueTurn {
  role: 'self' | 'other';
  name: string;
  text: string;
}

export interface WorkingPlanBlock {
  startHour: number;
  endHour: number;
  goal: string;
  preferredKind: string;
  targetName?: string;
}

export interface WorkingStateSnapshot {
  plan: WorkingPlanBlock[];
  planAt: number;
  dialogues: Record<string, WorkingDialogueTurn[]>;
  greeted: Record<string, number>;
  readIds: string[];
  answeredIds: string[];
  restoredIds: string[];
  echoedIds: string[];
  savedAt: number;
}

export const trimWorkingState = (raw: WorkingStateSnapshot): WorkingStateSnapshot => {
  const greetedEntries = Object.entries(raw.greeted ?? {})
    .sort(([, a], [, b]) => b - a)
    .slice(0, WORKING_DEDUP_LIMIT);
  const dialogueEntries = Object.entries(raw.dialogues ?? {})
    .slice(-40)
    .map(([k, turns]) => [k, (turns ?? []).slice(-6)] as const);
  return {
    plan: (raw.plan ?? []).slice(0, 6),
    planAt: Number(raw.planAt) || 0,
    dialogues: Object.fromEntries(dialogueEntries),
    greeted: Object.fromEntries(greetedEntries),
    readIds: (raw.readIds ?? []).slice(-WORKING_DEDUP_LIMIT),
    answeredIds: (raw.answeredIds ?? []).slice(-WORKING_DEDUP_LIMIT),
    restoredIds: (raw.restoredIds ?? []).slice(-WORKING_DEDUP_LIMIT),
    echoedIds: (raw.echoedIds ?? []).slice(-WORKING_DEDUP_LIMIT),
    savedAt: Number(raw.savedAt) || Date.now(),
  };
};

const keyOf = (agentId: string) => `memory:${agentId}`;
const socialKeyOf = (agentId: string) => `social:${agentId}`;
const workingKeyOf = (agentId: string) => `working:${agentId}`;
/** 传入的 agentId 须先去掉设备段，否则换一次会话就认不出自己的记忆 */
export const loadMemory = async (agentId: string): Promise<Episode[]> => (await kvGet<Episode[]>(keyOf(agentId))) ?? [];
export const saveMemory = (agentId: string, episodes: Episode[]) => kvSet(keyOf(agentId), episodes);
export const loadSocialLedger = async (agentId: string): Promise<SocialLedger> => (await kvGet<SocialLedger>(socialKeyOf(agentId))) ?? {};
export const saveSocialLedger = (agentId: string, ledger: SocialLedger) => kvSet(socialKeyOf(agentId), ledger);
export const loadWorkingState = async (agentId: string): Promise<WorkingStateSnapshot | null> => {
  const raw = await kvGet<WorkingStateSnapshot>(workingKeyOf(agentId));
  return raw && typeof raw === 'object' ? trimWorkingState(raw) : null;
};
export const saveWorkingState = (agentId: string, snapshot: WorkingStateSnapshot) =>
  kvSet(workingKeyOf(agentId), trimWorkingState(snapshot));
