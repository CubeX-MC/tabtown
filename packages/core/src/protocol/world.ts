import type { ChunkKey, PeerId, Vec3 } from '../adapters/index.js';
import { MAX_CHAT_LENGTH, MAX_LOG_PER_CHUNK, MAX_NOTES_PER_CHUNK, MAX_PROPS_PER_CHUNK } from './constants.js';
import { CHAT_HEARING_LIMIT_M, CHAT_PROXIMITY_RADIUS_M } from './salience.js';
import { REACH } from './reach.js';

/**
 * Canonical pure world constants, bounds, reach radii, and chunk coordinate math.
 * Strictly zero DOM, i18n, React, Three.js, or Node-only dependencies.
 */
/** Default relay/signaling app namespace. Defined here (protocol/ is the lowest layer); `net/relays.ts` re-exports it. */
export const DEFAULT_APP_ID = 'symbiotic-town-v2';
export const APP_ID = DEFAULT_APP_ID;
/** Wire/CRDT protocol revision carried in node hello handshakes and signaling namespace. */
export const PROTOCOL_VERSION = 2;
export const SYSTEM_PEER: PeerId = '0'.repeat(64);
export const TOWN_SEED = 20260101;

// Chunks: 0_0 is centered at origin, covering [-32, 32)
export const CHUNK_SIZE = 64;
/** Voxel plot side length in 1m cells. */
export const PLOT_SIZE = 16;
export const CHUNK_HYSTERESIS = 4;
export const WORLD_RADIUS_CHUNKS = 12;
export const WORLD_LIMIT = (WORLD_RADIUS_CHUNKS + 0.5) * CHUNK_SIZE - 1;
/** Wire coordinate envelope limit (includes 1m edge tolerance over WORLD_LIMIT). */
export const WORLD_COORD_LIMIT = WORLD_LIMIT + 1;
/** Canonical half-width of chunk cardinal roads (shared by layout & haul surface physics). */
export const ROAD_HALF_WIDTH = 2.6;

// Movement
export const WALK_SPEED = 6;
export const AGENT_SPEED = 2.2;
/** Walk is the default cap; sprint may reach 1.45× when vitals allow it. */
export const MAX_ALLOWED_SPEED = WALK_SPEED;
export const SPRINT_SPEED = WALK_SPEED * 1.45;
export const SPEED_TOLERANCE = 2.5;

// Network cadence
export const TRANSFORM_HZ = 15;
export const ACTOR_TIMEOUT_MS = 15_000;
export const ARBITER_TIMEOUT_MS = 5_000;
export const ARBITER_HEARTBEAT_MS = 2_000;
export const GLOBAL_PULSE_MS = 30_000;
export const OUT_OF_RANGE_LINK_MS = 15_000;
export const NAT_TIMEOUT_MS = 10_000;

// Day cycle
export const DAY_LENGTH_S = 600;

// Social
export const PROXIMITY_RADIUS = CHAT_PROXIMITY_RADIUS_M;
export const HEARING_LIMIT = CHAT_HEARING_LIMIT_M;
export const MAX_AGENT_BUBBLE = 100;
export { MAX_CHAT_LENGTH, MAX_LOG_PER_CHUNK, MAX_NOTES_PER_CHUNK, MAX_PROPS_PER_CHUNK };
export const MAX_NAME_LENGTH = 20;
export const BUBBLE_MS = 7_000;

// CRDT soft limits & build quotas
export const MAX_NOTE_TITLE = 60;
export const MAX_NOTE_BODY = 800;
export const MAX_PROP_LABEL = 24;
export const MAX_SIGN_TEXT = 80;
export const BUILDS_PER_MINUTE = 10;
export const BUILD_QUOTA = 5;
export const LIGHTHOUSE_BUILD_QUOTA = 20;

// Resonance rituals
export const RITUAL_RADIUS = 4;
export const RITUAL_HOLD_MS = 5_000;
export const RESONATORS = 3;
import type { PrefabId } from './types.js';
export const RITUAL_PREFABS: readonly PrefabId[] = ['portal_gate', 'lighthouse', 'sculpture', 'native_cradle'];
export const MOVABLE_PREFABS: readonly PrefabId[] = ['bench', 'lamp'];
export const MAX_NUDGE_M = 4;

// Town bell
export const BELL_COOLDOWN_MS = 60_000;
export const MAX_BELL_TEXT = 80;
export const BELL_REACH_M = REACH.interact;
export const BELL_SLACK_M = 4;

// Canonical interaction reach radii shared across browser & daemon
export const INTERACT_REACH_M = REACH.interact;
export const SIGN_REACH_M = REACH.sign;
export const STATION_REACH_M = REACH.artifact;
export const PORTAL_REACH_M = 6;
export const PORTAL_INTERACT_REACH_M = REACH.portal;
export const HAUL_ASSIST_REACH_M = REACH.assist;
export const SEAT_REACH_M = REACH.seat;

// Elastic residents
export const DEFAULT_LOCAL_THOUGHTS_PER_MIN = 4;

export const PREFAB_IDS = [
  'bench',
  'lamp',
  'tree',
  'signpost',
  'stall',
  'cube_block',
  'lighthouse',
  'knowledge_pavilion',
  'portal_gate',
  'sculpture',
  'native_cradle',
] as const;

export const isCoordInWorld = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= WORLD_COORD_LIMIT;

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

/** Chebyshev chunk distance: 0 = same chunk, 1 = adjacent (including diagonals). */
export const chunkDistance = (a: ChunkKey, b: ChunkKey): number => {
  const [ax, az] = parseChunkKey(a);
  const [bx, bz] = parseChunkKey(b);
  return Math.max(Math.abs(ax - bx), Math.abs(az - bz));
};
