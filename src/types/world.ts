import type { ChunkKey, PrefabId, Vec3 } from './protocol';
import { t } from '../i18n';

export const APP_ID = 'symbiotic-town-v2';
export const TOWN_SEED = 20260101;

// 区块：0_0 以世界原点为中心，覆盖 [-32, 32)
export const CHUNK_SIZE = 64;
/** 方块地块的边长，单位为格，一格一米 */
export const PLOT_SIZE = 16;
export const CHUNK_HYSTERESIS = 4;
export const WORLD_RADIUS_CHUNKS = 12;

// 移动
export const WALK_SPEED = 6;
export const AGENT_SPEED = 2.2;
/** Walk is the default cap; sprint may reach 1.45× when vitals allow it. */
export const MAX_ALLOWED_SPEED = WALK_SPEED;
export const SPRINT_SPEED = WALK_SPEED * 1.45;
export const SPEED_TOLERANCE = 2.5;

// 网络节奏
export const TRANSFORM_HZ = 15;
export const ACTOR_TIMEOUT_MS = 15_000;
export const ARBITER_TIMEOUT_MS = 5_000;
export const ARBITER_HEARTBEAT_MS = 2_000;
export const GLOBAL_PULSE_MS = 30_000;
export const OUT_OF_RANGE_LINK_MS = 15_000;
export const NAT_TIMEOUT_MS = 10_000;

// 昼夜
export const DAY_LENGTH_S = 600;

// 社交
import { CHAT_HEARING_LIMIT_M, CHAT_PROXIMITY_RADIUS_M } from '../../packages/core/src/protocol/salience';
/** 近场发言在此距离内清晰可闻，之后逐渐残缺，超过 HEARING_LIMIT 完全听不见 */
export const PROXIMITY_RADIUS = CHAT_PROXIMITY_RADIUS_M;
export const HEARING_LIMIT = CHAT_HEARING_LIMIT_M;
export const MAX_AGENT_BUBBLE = 100;
import { MAX_CHAT_LENGTH, MAX_LOG_PER_CHUNK, MAX_NOTES_PER_CHUNK } from '../../packages/core/src/protocol/constants';
export { MAX_CHAT_LENGTH, MAX_LOG_PER_CHUNK, MAX_NOTES_PER_CHUNK };
export const MAX_NAME_LENGTH = 20;
export const BUBBLE_MS = 7_000;

// CRDT 软上限
export const MAX_PROPS_PER_CHUNK = 300;
export const MAX_NOTE_TITLE = 60;
export const MAX_NOTE_BODY = 800;
export const MAX_PROP_LABEL = 24;
export const MAX_SIGN_TEXT = 80;
export const BUILDS_PER_MINUTE = 10;
/** 单区块建造配额：普通访客 / 灯塔节点。后者同时是接收端对任何人的硬上限 */
export const BUILD_QUOTA = 5;
export const LIGHTHOUSE_BUILD_QUOTA = 20;

// 共鸣竣工仪式
export const RITUAL_RADIUS = 4;
export const RITUAL_HOLD_MS = 5_000;
export const RESONATORS = 3;
/** 需要三人共鸣才能落成的公共设施 */
export const RITUAL_PREFABS: readonly PrefabId[] = ['portal_gate', 'lighthouse', 'sculpture', 'native_cradle'];
/** 可以被别人挪动的小摆件，以及离原位的最大距离 */
export const MOVABLE_PREFABS: readonly PrefabId[] = ['bench', 'lamp'];
export const MAX_NUDGE_M = 4;

// 广场钟楼
export const BELL_COOLDOWN_MS = 60_000;
export const MAX_BELL_TEXT = 80;

// 弹性居民
/** 浏览器端默认 AI 自主思考预算（次/分钟） */
export const DEFAULT_LOCAL_THOUGHTS_PER_MIN = 4;

export const PREFABS: Record<PrefabId, { name: string; defaultColor: string; radius: number; isExclusive?: boolean }> = {
  bench: { name: t('长椅'), defaultColor: '#a8683f', radius: 0.9 },
  lamp: { name: t('路灯'), defaultColor: '#3f4a4a', radius: 0.3 },
  tree: { name: t('树'), defaultColor: '#6d9a4f', radius: 0.5 },
  signpost: { name: t('告示牌'), defaultColor: '#b98a52', radius: 0.3 },
  stall: { name: t('摊位'), defaultColor: '#c8553d', radius: 1.4 },
  cube_block: { name: t('方块'), defaultColor: '#d9a441', radius: 0.6 },
  lighthouse: { name: t('灯塔'), defaultColor: '#c8553d', radius: 1.5, isExclusive: true },
  knowledge_pavilion: { name: t('知识亭'), defaultColor: '#4f8a8b', radius: 1.9, isExclusive: true },
  portal_gate: { name: t('传送门'), defaultColor: '#6fb7b0', radius: 1.5 },
  sculpture: { name: t('雕塑'), defaultColor: '#d9a441', radius: 1.5 },
  native_cradle: { name: t('原住民摇篮'), defaultColor: '#9a86ff', radius: 1.4 },
};

export const chunkKey = (cx: number, cz: number): ChunkKey => `${cx}_${cz}`;

export const parseChunkKey = (key: ChunkKey): [number, number] => {
  const [cx, cz] = key.split('_').map(Number);
  return [cx ?? 0, cz ?? 0];
};

export const isChunkKey = (value: unknown): value is ChunkKey => {
  if (typeof value !== 'string' || !/^-?\d{1,3}_-?\d{1,3}$/.test(value)) return false;
  return parseChunkKey(value as ChunkKey).every((n) => Math.abs(n) <= WORLD_RADIUS_CHUNKS);
};

export const chunkAt = (pos: Pick<Vec3, 'x' | 'z'>): ChunkKey =>
  chunkKey(Math.floor(pos.x / CHUNK_SIZE + 0.5), Math.floor(pos.z / CHUNK_SIZE + 0.5));

export const chunkCenter = (key: ChunkKey): Vec3 => {
  const [cx, cz] = parseChunkKey(key);
  return { x: cx * CHUNK_SIZE, y: 0, z: cz * CHUNK_SIZE };
};

/** 切比雪夫距离：0 = 同区块，1 = 相邻（含对角） */
export const chunkDistance = (a: ChunkKey, b: ChunkKey): number => {
  const [ax, az] = parseChunkKey(a);
  const [bx, bz] = parseChunkKey(b);
  return Math.max(Math.abs(ax - bx), Math.abs(az - bz));
};

export const WORLD_LIMIT = (WORLD_RADIUS_CHUNKS + 0.5) * CHUNK_SIZE - 1;
