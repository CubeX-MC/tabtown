import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ChunkKey, PeerId, Weather } from '../types/protocol';
import { ARBITER_TIMEOUT_MS, DAY_LENGTH_S } from '../types/world';

export interface ArbiterCandidate {
  peerId: PeerId;
  /** 同一身份的两台设备各算一个候选，避免双方都以为自己当选 */
  device: string;
  lastSeen: number;
}

const TERM_MS = 3_600_000;
const MAX_CACHED_RANKS = 500;
const ranks = new Map<string, string>();

/** 每小时、每个区块重新洗牌：谁当选取决于哈希，而不是公钥本身的大小 */
export const rankOf = ({ peerId, device }: Pick<ArbiterCandidate, 'peerId' | 'device'>, chunk: ChunkKey, now: number): string => {
  const seed = `${peerId}:${device}:${chunk}:${Math.floor(now / TERM_MS)}`;
  const known = ranks.get(seed);
  if (known) return known;
  const rank = bytesToHex(sha256(utf8ToBytes(seed)));
  if (ranks.size >= MAX_CACHED_RANKS) ranks.clear();
  ranks.set(seed, rank);
  return rank;
};

/** 本小时哈希最小且 5 秒内活跃的节点即仲裁者；掉线者超时后自动顺位接管，无需投票。 */
export const electArbiter = <T extends ArbiterCandidate>(candidates: readonly T[], chunk: ChunkKey, now: number): T | null =>
  candidates
    .filter((c) => now - c.lastSeen <= ARBITER_TIMEOUT_MS)
    .reduce<T | null>((min, c) => (min === null || rankOf(c, chunk, now) < rankOf(min, chunk, now) ? c : min), null);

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
