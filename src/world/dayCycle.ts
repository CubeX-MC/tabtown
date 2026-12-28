import type { Weather } from '../types/protocol';
import { DAY_LENGTH_S } from '../types/world';

export interface SkyKey {
  at: number;
  top: string;
  horizon: string;
  sun: string;
  sunIntensity: number;
  ambient: number;
  /** 窗户与路灯的亮度 0..1 */
  glow: number;
}

const DAY: Omit<SkyKey, 'at'> = { top: '#4f9fd8', horizon: '#e8f0dc', sun: '#fff1cf', sunIntensity: 2.7, ambient: 1.15, glow: 0.35 };
const DUSK: Omit<SkyKey, 'at'> = { top: '#46548c', horizon: '#ffb37c', sun: '#ff9a55', sunIntensity: 2.0, ambient: 1.0, glow: 1 };
const NIGHT: Omit<SkyKey, 'at'> = { top: '#0d152e', horizon: '#2b3d63', sun: '#a9c2f2', sunIntensity: 0.55, ambient: 0.62, glow: 1 };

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

export const WEATHER_LABEL: Record<Weather, string> = { sunny: '晴', dusk: '黄昏', night: '夜晚', rain: '小雨' };

/** 以清晨 6 点为一天起点的钟面时间 */
export const clockLabel = (worldTimeSeconds: number): string => {
  const minutes = Math.floor(((worldTimeSeconds % DAY_LENGTH_S) / DAY_LENGTH_S) * 1440 + 360) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
