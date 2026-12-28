import type { PeerId, Weather } from '../types/protocol';
import { ARBITER_TIMEOUT_MS, DAY_LENGTH_S } from '../types/world';

export interface ArbiterCandidate {
  peerId: PeerId;
  lastSeen: number;
}

/** 字典序最小且 5 秒内活跃的节点即仲裁者；掉线者超时后自动顺位接管，无需投票。 */
export const electArbiter = (candidates: readonly ArbiterCandidate[], now: number): PeerId | null =>
  candidates
    .filter((c) => now - c.lastSeen <= ARBITER_TIMEOUT_MS)
    .reduce<PeerId | null>((min, c) => (min === null || c.peerId < min ? c.peerId : min), null);

const DUSK_START = 0.5;
const NIGHT_START = 0.62;
const DAWN_START = 0.9;
const RAIN_SLOT_S = 150;
const RAIN_CHANCE = 0.18;

/** 一天从早晨开始：白天 50% / 黄昏 12% / 夜晚 28% / 黎明 10% */
export const dayFraction = (worldTimeSeconds: number): number => (worldTimeSeconds % DAY_LENGTH_S) / DAY_LENGTH_S;

const slotNoise = (slot: number): number => {
  const x = Math.sin(slot * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const weatherAt = (worldTimeSeconds: number): Weather => {
  if (slotNoise(Math.floor(worldTimeSeconds / RAIN_SLOT_S)) < RAIN_CHANCE) return 'rain';
  const f = dayFraction(worldTimeSeconds);
  if (f >= NIGHT_START && f < DAWN_START) return 'night';
  return f >= DUSK_START ? 'dusk' : 'sunny';
};

/**
 * 世界时钟：初值取自真实时间，因此孤立节点之间天然接近；
 * 之后只跟随当选仲裁者的心跳，接管时从当前进度继续，不会跳变。
 */
export const createWorldClock = (now: () => number = Date.now) => {
  let base = (now() / 1000) % (DAY_LENGTH_S * 1000);
  let baseAt = now();
  let weather: Weather | null = null;
  const seconds = () => base + (now() - baseAt) / 1000;
  return {
    seconds,
    weather: (): Weather => weather ?? weatherAt(seconds()),
    follow: (worldTimeSeconds: number, nextWeather: Weather) => {
      base = worldTimeSeconds;
      baseAt = now();
      weather = nextWeather;
    },
    /** 自己成为仲裁者时，天气重新由时钟推导 */
    lead: () => {
      weather = null;
    },
  };
};
