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

const DAY: Omit<SkyKey, 'at'> = { top: '#4b93d8', horizon: '#bfdcef', sun: '#ffe6bd', fill: '#cfe1f8', sunIntensity: 2.8, ambient: 1.6, glow: 0.35 };
const DUSK: Omit<SkyKey, 'at'> = { top: '#7d78b8', horizon: '#ffcfa3', sun: '#ffbd85', fill: '#cfc2e6', sunIntensity: 2.2, ambient: 1.5, glow: 0.8 };
const NIGHT: Omit<SkyKey, 'at'> = { top: '#18295a', horizon: '#5f7fb4', sun: '#bccff6', fill: '#90a8e4', sunIntensity: 1, ambient: 1.15, glow: 1 };

export const SKY_KEYS: readonly SkyKey[] = [
  { at: 0, ...DAY },
  { at: 0.46, ...DAY },
  { at: 0.56, ...DUSK },
  { at: 0.66, ...NIGHT },
  { at: 0.87, ...NIGHT },
  { at: 0.94, ...DUSK },
  { at: 1, ...DAY },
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
