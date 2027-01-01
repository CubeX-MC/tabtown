import { readRoomStorage, writeRoomStorage } from '../state/roomStorage';
import { isStartupWriteClosed } from '../crypto/writeGate';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { t } from '../i18n';

/**
 * 建材：搭方块要用的东西，靠在镇上活动得来，也能凭承诺函在人与人之间兑付。余额只记在本机，小镇不替它定价。
 * 改过代码的客户端可以凭空给自己加建材，所以它的价值取决于你信不信签函的人；搭建仍受全网一致的格数与频率上限约束。
 */
export const START_BLOCKS = 256;
export const MAX_BLOCKS = 1024;
export const GAINS = {
  daily: { amount: 64, reason: t('新的一天') },
  explore: { amount: 24, reason: t('走到了一片新的街区') },
  remember: { amount: 16, reason: t('照看了褪色的东西') },
  ritual: { amount: 48, reason: t('一起点亮了建筑') },
  thanks: { amount: 12, reason: t('收到了邻居的感谢') },
} as const;
export type Gain = keyof typeof GAINS;

export interface MaterialState {
  blocks: number;
  day: string;
  /** 今天已经探索过的区块 */
  visited: ChunkKey[];
}
const KEY = 'materials';
const dayOf = (now: number): string => new Date(now).toLocaleDateString('sv');
const clamp = (n: number) => Math.min(MAX_BLOCKS, Math.max(0, Math.floor(n)));

export const parseMaterials = (raw: unknown, now: number): MaterialState => {
  const s = raw as Partial<MaterialState> | null | undefined;
  if (!s || typeof s.blocks !== 'number' || !Number.isFinite(s.blocks)) return { blocks: START_BLOCKS, day: dayOf(now), visited: [] };
  return { blocks: clamp(s.blocks), day: typeof s.day === 'string' ? s.day : '', visited: Array.isArray(s.visited) ? s.visited.slice(0, 700) : [] };
};
export const earn = (s: MaterialState, amount: number): MaterialState => ({ ...s, blocks: clamp(s.blocks + amount) });
export const spend = (s: MaterialState, amount: number): MaterialState | null => (amount > s.blocks ? null : { ...s, blocks: s.blocks - amount });
export const newDay = (s: MaterialState, now: number): MaterialState =>
  (s.day === dayOf(now) ? s : earn({ ...s, day: dayOf(now), visited: [] }, GAINS.daily.amount));
export const visit = (s: MaterialState, chunk: ChunkKey): MaterialState =>
  (s.visited.includes(chunk) ? s : earn({ ...s, visited: [...s.visited, chunk] }, GAINS.explore.amount));

export const createMaterials = (stored: unknown, now: () => number = Date.now, roomId?: string) => {
  let state = parseMaterials(stored, now());
  const commit = (next: MaterialState) => {
    if (next === state) return;
    state = next;
    patchTown({ blocks: state.blocks });
    // P3-10：启动读取失败后本次会话内存生效，但不回写覆盖原存档。
    if (isStartupWriteClosed('materials')) return;
    writeRoomStorage(KEY, roomId, state).catch((err: unknown) => console.warn('[materials] 保存失败', err));
  };
  const gain = (next: MaterialState, kind: Gain) => {
    const got = next.blocks - state.blocks;
    commit(next);
    // 建材只是顺带的消息，不能盖掉正在显示的提示（例如“旅人带回了记忆”）
    if (got > 0 && !useTownStore.getState().toast) showToast(t('{0}，建材 +{1}', GAINS[kind].reason, got));
  };
  patchTown({ blocks: state.blocks });
  return {
    blocks: () => state.blocks,
    earn: (kind: Exclude<Gain, 'daily' | 'explore'>) => gain(earn(state, GAINS[kind].amount), kind),
    /** 进入区块：每天头一次到访某处都有收获，出生点除外 */
    enter: (chunk: ChunkKey, isHome: boolean) => {
      gain(newDay(state, now()), 'daily');
      if (!isHome) gain(visit(state, chunk), 'explore');
    },
    /** 正数为花费，负数为退回；不够时返回 false 且不扣 */
    settle: (cost: number): boolean => {
      const next = cost > 0 ? spend(state, cost) : earn(state, -cost);
      if (next) commit(next);
      return next !== null;
    },
  };
};
export const loadMaterials = (roomId?: string) => readRoomStorage<unknown>(KEY, roomId);
export type Materials = ReturnType<typeof createMaterials>;
