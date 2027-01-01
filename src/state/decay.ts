/**
 * 记忆熵增：衰变程度只由“距离上次被铭记多久”在本地实时算出，从不写回 Y.Doc。
 *
 * 开发调试时可以快进虚拟时间。快进只影响本机的观感：
 * 虚拟时钟是真实时间的分段线性函数，因此快进之后发生的铭记仍会被正确视为“刚刚”。
 */
import { computeFade, FADE_HALF_LIFE } from '../../packages/core/src/protocol/fading';
import { t } from '../i18n';
export const HOUR_MS = 3_600_000;
const FRESH_MS = 24 * HOUR_MS;
const PHANTOM_MS = 72 * HOUR_MS;
const FORGOTTEN_MS = 168 * HOUR_MS;
/** 同一目标两次铭记写入的最短间隔，避免写入风暴 */
export const WITNESS_INTERVAL_MS = 10 * 60_000;

export type DecayStage = 'fresh' | 'weathered' | 'phantom' | 'forgotten';
export const STAGE_LABEL: Record<DecayStage, string> = { fresh: t('鲜活'), weathered: t('风化'), phantom: t('虚影'), forgotten: t('已被遗忘') };

interface Segment {
  at: number;
  offset: number;
  rate: number;
}

let segments: readonly Segment[] = [];

const offsetIn = (s: Segment, t: number) => s.offset + (t - s.at) * (s.rate - 1);
export const toVirtual = (t: number): number => {
  const segment = segments.findLast((s) => s.at <= t);
  return segment ? t + offsetIn(segment, t) : t;
};
export const virtualNow = (): number => toVirtual(Date.now());

const push = (skipMs: number, rate: number) => {
  const now = Date.now();
  segments = [...segments.filter((s) => s.at < now), { at: now, offset: virtualNow() - now + skipMs, rate }];
};
export const timeWarp = {
  rate: (): number => segments.at(-1)?.rate ?? 1,
  aheadMs: (): number => virtualNow() - Date.now(),
  setRate: (rate: number) => push(0, rate),
  skip: (ms: number) => push(ms, timeWarp.rate()),
  reset: () => {
    segments = [];
  },
};

export interface Perishable {
  createdAt: number;
  lastWitnessedAt?: number;
  /** Timeless virtual seed props stay fresh; only player-built/mutated objects decay. */
  immortal?: boolean;
}

export const ageOf = (item: Perishable, now = virtualNow()): number =>
  item.immortal ? 0 : Math.max(0, now - toVirtual(Math.max(item.createdAt, item.lastWitnessedAt ?? 0)));

export const stageAt = (ageMs: number): DecayStage => {
  if (ageMs < FRESH_MS) return 'fresh';
  if (ageMs < PHANTOM_MS) return 'weathered';
  return ageMs < FORGOTTEN_MS ? 'phantom' : 'forgotten';
};
export const stageOf = (item: Perishable, now?: number): DecayStage => stageAt(ageOf(item, now));

/** 风化程度：统一复用纯时间戳衰减引擎（与 Lost Media 归档共享公式） */
export const wearAt = (ageMs: number): number => {
  if (ageMs <= FRESH_MS) return 0;
  return computeFade(0, ageMs - FRESH_MS, FADE_HALF_LIFE.environment).fade01;
};

export const environmentFadeOf = (item: Perishable, now = virtualNow()) =>
  computeFade(toVirtual(Math.max(item.createdAt, item.lastWitnessedAt ?? 0)), now, FADE_HALF_LIFE.environment);

export const canWitness = (item: Perishable): boolean => ageOf(item) >= WITNESS_INTERVAL_MS;
