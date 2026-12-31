import {
  DEFAULT_EPISODE_IMPORTANCE,
  MEMORY_CAPACITY,
  retrieveMemories,
  tokenize,
  touchSocialLedger,
  type RecallQuery,
  type ScoredMemory,
  type SocialLedger,
  type SocialRecord,
} from '../../packages/core/src/agent/memory';
import { kvGet, kvSet } from '../crypto/idb';
import type { PeerId } from '../types/protocol';
import type { Episode } from './types';
import { t } from '../i18n';

/**
 * 浏览器端零 Embedding 结构化情景记忆 + 人物关系账本（Social Ledger）：
 * 纯检索评分与 SocialLedger 更新复用 `tabtown-core`；本模块保留 IndexedDB 读写与本地化文案。
 */
export {
  MEMORY_CAPACITY,
  retrieveMemories,
  tokenize,
  touchSocialLedger,
  type RecallQuery,
  type ScoredMemory,
  type SocialLedger,
  type SocialRecord,
};
const COMPRESS_BATCH = 200;
const MAX_QUOTE = 28;

const quote = (text: string): string => (text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text);
const unique = (list: (string | undefined)[]): string[] => [...new Set(list.filter((v): v is string => !!v))];

const DEFAULT_IMPORTANCE = DEFAULT_EPISODE_IMPORTANCE;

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

export const recallText = (episodes: readonly Episode[], query: RecallQuery): string =>
  retrieveMemories(episodes, query).map(({ episode }) => formatEpisode(episode)).join('\n');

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
