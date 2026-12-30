import type { Weather } from '../types/protocol';
import { DAY_LENGTH_S } from '../types/world';
import { t } from '../i18n';

export interface SkyKey {
  at: number;
  top: string;
  horizon: string;
  sun: string;
  /** 天光颜色 */
  fill: string;
  sunIntensity: number;
  ambient: number;
  /** 窗户与路灯的亮度 0..1 */
  glow: number;
}

const DAWN: Omit<SkyKey, 'at'> = { top: '#6d82bd', horizon: '#f7bda9', sun: '#ffd8ba', fill: '#e8d0ee', sunIntensity: 2.15, ambient: 1.1, glow: 0.72 };
const DAY: Omit<SkyKey, 'at'> = { top: '#4e93d8', horizon: '#d4eafc', sun: '#fff5e2', fill: '#d2e9ff', sunIntensity: 2.95, ambient: 1.34, glow: 0.18 };
const GOLDEN: Omit<SkyKey, 'at'> = { top: '#68649e', horizon: '#ffbb82', sun: '#ffc07a', fill: '#d8c3e8', sunIntensity: 2.6, ambient: 1.16, glow: 0.76 };
const DUSK: Omit<SkyKey, 'at'> = { top: '#3c437a', horizon: '#e6987e', sun: '#ffa870', fill: '#9f9ad0', sunIntensity: 1.85, ambient: 0.98, glow: 0.92 };
const NIGHT: Omit<SkyKey, 'at'> = { top: '#162244', horizon: '#2f4575', sun: '#bacbf7', fill: '#7c94cc', sunIntensity: 1.08, ambient: 0.86, glow: 1.0 };

export const SKY_KEYS: readonly SkyKey[] = [
  { at: 0, ...DAWN },
  { at: 0.08, ...DAY },
  { at: 0.42, ...DAY },
  { at: 0.49, ...GOLDEN },
  { at: 0.56, ...DUSK },
  { at: 0.64, ...NIGHT },
  { at: 0.88, ...NIGHT },
  { at: 0.95, ...DAWN },
  { at: 1, ...DAWN },
];

export interface SkyBlend {
  from: SkyKey;
  to: SkyKey;
  k: number;
}

export const skyAt = (worldTimeSeconds: number): SkyBlend => {
  const f = (worldTimeSeconds % DAY_LENGTH_S) / DAY_LENGTH_S;
  const next = Math.max(1, SKY_KEYS.findIndex((key) => key.at > f));
  const from = SKY_KEYS[next - 1]!;
  const to = SKY_KEYS[next]!;
  return { from, to, k: (f - from.at) / (to.at - from.at) };
};

export const WEATHER_LABEL: Record<Weather, string> = { sunny: t('晴'), dusk: t('黄昏'), night: t('夜晚'), rain: t('小雨') };

/** 以清晨 6 点为一天起点的钟面时间 */
export const clockLabel = (worldTimeSeconds: number): string => {
  const minutes = Math.floor(((worldTimeSeconds % DAY_LENGTH_S) / DAY_LENGTH_S) * 1440 + 360) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
