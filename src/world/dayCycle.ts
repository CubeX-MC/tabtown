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

const DAY: Omit<SkyKey, 'at'> = { top: '#3f8fd6', horizon: '#d3e6e6', sun: '#ffeccb', fill: '#cfe3f5', sunIntensity: 2.9, ambient: 1.5, glow: 0.35 };
const DUSK: Omit<SkyKey, 'at'> = { top: '#4a5597', horizon: '#ffbf94', sun: '#ffb27a', fill: '#b9b4dc', sunIntensity: 2.3, ambient: 1.2, glow: 0.8 };
const NIGHT: Omit<SkyKey, 'at'> = { top: '#101c40', horizon: '#3a4f7d', sun: '#a9c2f2', fill: '#7f98d8', sunIntensity: 0.95, ambient: 0.95, glow: 1 };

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
