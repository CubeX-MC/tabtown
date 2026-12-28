import { kvGet, kvSet } from '../crypto/idb';
import type { Episode } from './types';
import { t } from '../i18n';

/** 本地情景记忆：环形缓冲 + 旧片段压缩。仅存在自己的浏览器里，从不经网络广播。 */

export const MEMORY_CAPACITY = 60;
const COMPRESS_BATCH = 20;
const MAX_QUOTE = 24;

const quote = (text: string): string => (text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text);

const unique = (list: (string | undefined)[]): string[] => [...new Set(list.filter((v): v is string => !!v))];

/** 把一段经历归纳为几句人能读懂的话 */
export const summarizeEpisodes = (episodes: readonly Episode[]): string[] => {
  const of = (kind: Episode['kind']) => episodes.filter((e) => e.kind === kind);
  const talks = episodes.filter((e) => (e.kind === 'heard' || e.kind === 'said') && e.who);
  const conversations = unique(talks.map((t) => t.who)).map((who) => {
    const withWho = talks.filter((t) => t.who === who);
    const last = withWho.filter((t) => t.kind === 'heard').at(-1);
    return last ? t('和{0}聊了 {1} 句，对方说：“{2}”', who, withWho.length, quote(last.text)) : t('向{0}打了招呼', who);
  });
  const reads = unique(of('read').map((e) => e.text));
  return [
    ...of('summary').map((e) => e.text),
    ...conversations,
    ...(reads.length ? [t('读了公告：{0}{1}', reads.slice(-3).map((t) => `《${quote(t)}》`).join('、'), reads.length > 3 ? t(' 等 {0} 条', reads.length) : '')] : []),
    ...of('answered').map((e) => t('在图书馆回答了“{0}”', quote(e.text))),
    ...of('posted').map((e) => t('贴出了《{0}》', quote(e.text))),
    ...of('built').map((e) => t('在草地上摆了{0}', e.text)),
  ];
};

/** 追加一段经历；超出容量时把最旧的一批压缩成一条摘要 */
export const remember = (episodes: readonly Episode[], next: Episode): Episode[] => {
  const all = [...episodes, next];
  if (all.length <= MEMORY_CAPACITY) return all;
  const old = all.slice(0, COMPRESS_BATCH);
  const text = summarizeEpisodes(old).slice(-4).join('；');
  return [{ at: old.at(-1)!.at, kind: 'summary', text }, ...all.slice(COMPRESS_BATCH)];
};

/** 供大模型提示词使用的近期记忆 */
export const recall = (episodes: readonly Episode[], limit = 6): string =>
  episodes.slice(-limit).map((e) => {
    if (e.kind === 'heard') return t('{0}说：{1}', e.who, e.text);
    if (e.kind === 'said') return t('你说：{0}', e.text);
    return e.text;
  }).join('\n');

const keyOf = (agentId: string) => `memory:${agentId}`;
/** 传入的 agentId 须先去掉设备段，否则换一次会话就认不出自己的记忆 */
export const loadMemory = async (agentId: string): Promise<Episode[]> => (await kvGet<Episode[]>(keyOf(agentId))) ?? [];
export const saveMemory = (agentId: string, episodes: Episode[]) => kvSet(keyOf(agentId), episodes);
