import { kvGet, kvSet } from '../crypto/idb';
import { isStartupWriteClosed } from '../crypto/writeGate';
import {
  BACKPACK_SLOTS,
  ITEM_SPECS,
  emptyInventory,
  isItemId,
  isItemSlot,
  type ActorInventory,
  type ItemSlot,
} from '../../packages/core/src/protocol/items';
import {
  isMediaRelicMeta,
  normalizeRelicForm,
  type MediaRelicMeta,
} from '../../packages/core/src/protocol/mediaRelic';
import {
  MAX_HP,
  MAX_HUNGER,
  defaultVitals,
  deriveVitalState,
  type ActorVitals,
  type DownedReason,
  type VitalState,
} from '../../packages/core/src/protocol/vitals';
import { chunkAt } from '../types/world';
import type { ChunkKey } from '../types/protocol';

export const PLAYER_STATE_VERSION = 1;
export const PLAYER_SAVE_DEBOUNCE_MS = 150;
const KEY_PREFIX = 'tabtown-player-v2';
const CHUNK_RE = /^-?\d{1,3}_-?\d{1,3}$/;
const MAX_COORD_ABS = 900;
const MIN_Y = -20;
const MAX_Y = 200;

export interface PersistedPlayerVitals {
  hp: number;
  hunger: number;
  state: VitalState;
  lastUpdatedAt: number;
  downedReason?: DownedReason;
}

export interface PersistedPlayerPos {
  x: number;
  y: number;
  z: number;
}

export interface PersistedPlayerStateV1 {
  schemaVersion: typeof PLAYER_STATE_VERSION;
  room: string;
  actorId: string;
  savedAt: number;
  inventory: ActorInventory;
  selectedSlot: number;
  vitals: PersistedPlayerVitals;
  pos: PersistedPlayerPos;
  chunkKey: ChunkKey;
  /** Items that neither the backpack nor the ground would take; returned when there is room. */
  held?: ItemSlot[];
}

export interface HydratedPlayerState {
  held?: ItemSlot[];
  inventory: ActorInventory;
  vitals: ActorVitals;
  pos: PersistedPlayerPos;
  chunkKey: ChunkKey;
  restoredFromSave: boolean;
}

import { normalizeRoomId } from '../../packages/core/src/net/relays';
export const normalizeRoomKey = (roomId?: string): string => normalizeRoomId(roomId);

export const playerStateKey = (roomId: string | undefined, stableActorId: string): string =>
  `${KEY_PREFIX}:${normalizeRoomKey(roomId)}:${stableActorId}`;

const clampNum = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

const isValidDownedReason = (v: unknown): v is DownedReason =>
  v === 'starvation' || v === 'combat' || v === 'hazard';

const isValidVitalState = (v: unknown): v is VitalState =>
  v === 'healthy' || v === 'weakened' || v === 'downed';

/**
 * Explicitly allowlist compact MediaRelicMeta fields so raw binary bytes
 * can never leak into inventory storage.
 */
const cloneRelicMeta = (relic: MediaRelicMeta): MediaRelicMeta => ({
  id: relic.id,
  chunkKey: relic.chunkKey,
  x: relic.x,
  z: relic.z,
  title: relic.title,
  kind: relic.kind,
  form: normalizeRelicForm(relic.form),
  ext: relic.ext,
  ...(relic.cid !== undefined && { cid: relic.cid }),
  byteLength: relic.byteLength,
  authorId: relic.authorId,
  authorName: relic.authorName,
  createdAt: relic.createdAt,
  lastTouchedAt: relic.lastTouchedAt,
  ...(relic.pointerUri !== undefined && { pointerUri: relic.pointerUri }),
  ...(relic.pointerVerifiedAt !== undefined && { pointerVerifiedAt: relic.pointerVerifiedAt }),
  ...(relic.copyOfId !== undefined && { copyOfId: relic.copyOfId }),
});

/**
 * Deep-clone an ItemSlot while stripping any unexpected properties (never raw bytes)
 * and enforcing non-stackable `qty: 1` for relic items.
 */
const sanitizeItemSlot = (raw: unknown): ItemSlot | null => {
  if (!isItemSlot(raw)) return null;
  if (raw.kind === 'artifact') {
    return {
      kind: 'artifact',
      artifactId: raw.artifactId,
      name: raw.name,
    };
  }
  const spec = ITEM_SPECS[raw.itemId];
  const nonStackable = spec.nonStackable === true || raw.relic !== undefined;
  const qty = nonStackable ? 1 : Math.max(1, Math.min(spec.maxStack, Math.floor(raw.qty)));
  if (raw.relic !== undefined && !isMediaRelicMeta(raw.relic)) return null;
  return {
    kind: 'item',
    itemId: raw.itemId,
    qty,
    ...(raw.label !== undefined && { label: raw.label }),
    ...(raw.boundContainerId !== undefined && { boundContainerId: raw.boundContainerId }),
    ...(raw.claimRef !== undefined && { claimRef: raw.claimRef }),
    ...(raw.relic !== undefined && { relic: cloneRelicMeta(raw.relic) }),
  };
};

const isValidPos = (v: unknown): v is PersistedPlayerPos => {
  const p = v as Partial<PersistedPlayerPos> | null;
  return !!p &&
    typeof p.x === 'number' && Number.isFinite(p.x) && Math.abs(p.x) <= MAX_COORD_ABS &&
    typeof p.y === 'number' && Number.isFinite(p.y) && p.y >= MIN_Y && p.y <= MAX_Y &&
    typeof p.z === 'number' && Number.isFinite(p.z) && Math.abs(p.z) <= MAX_COORD_ABS;
};

const sanitizeHeld = (raw: unknown): { held?: ItemSlot[] } => {
  const held = Array.isArray(raw) ? raw.map(sanitizeItemSlot).filter((s): s is ItemSlot => s !== null) : [];
  return held.length ? { held } : {};
};

/**
 * Clone an ActorInventory preserving every slot index and relic metadata field,
 * never merging non-stackable slots and never carrying raw bytes.
 */
export const sanitizeInventory = (raw: unknown, fallbackCapacity = BACKPACK_SLOTS): ActorInventory => {
  const obj = raw as Partial<ActorInventory> | null;
  const capacity = obj && typeof obj.capacity === 'number' && Number.isInteger(obj.capacity) && obj.capacity >= 1 && obj.capacity <= 32
    ? obj.capacity
    : fallbackCapacity;
  const srcSlots = Array.isArray(obj?.slots) ? obj.slots : [];
  const slots: Array<ItemSlot | null> = Array.from({ length: capacity }, (_, idx) => {
    const slot = srcSlots[idx];
    return slot === null || slot === undefined ? null : sanitizeItemSlot(slot);
  });
  const rawHeld = typeof obj?.heldSlot === 'number' && Number.isInteger(obj.heldSlot) ? obj.heldSlot : 0;
  return {
    capacity,
    heldSlot: clampNum(rawHeld, 0, capacity - 1),
    slots,
  };
};

export const buildPlayerSnapshot = (input: {
  roomId?: string;
  actorId: string;
  inventory: ActorInventory;
  selectedSlot?: number;
  vitals: {
    hp: number;
    hunger: number;
    state: VitalState;
    lastUpdatedAt: number;
    downedReason?: DownedReason;
  };
  pos: PersistedPlayerPos;
  chunkKey?: ChunkKey;
  savedAt?: number;
  held?: readonly ItemSlot[];
}): PersistedPlayerStateV1 => {
  const room = normalizeRoomKey(input.roomId);
  const inventory = sanitizeInventory(input.inventory, input.inventory.capacity || BACKPACK_SLOTS);
  const selectedSlot = clampNum(
    Number.isInteger(input.selectedSlot) ? input.selectedSlot! : inventory.heldSlot,
    0,
    inventory.capacity - 1,
  );
  inventory.heldSlot = selectedSlot;
  const hp = clampNum(Number.isFinite(input.vitals.hp) ? input.vitals.hp : MAX_HP, 0, MAX_HP);
  const hunger = clampNum(Number.isFinite(input.vitals.hunger) ? input.vitals.hunger : MAX_HUNGER, 0, MAX_HUNGER);
  const state = deriveVitalState(hp, hunger);
  const lastUpdatedAt = Number.isFinite(input.vitals.lastUpdatedAt) ? input.vitals.lastUpdatedAt : Date.now();
  const pos: PersistedPlayerPos = isValidPos(input.pos)
    ? { x: input.pos.x, y: input.pos.y, z: input.pos.z }
    : { x: 0, y: 0, z: 0 };
  const chunkKey: ChunkKey = input.chunkKey && CHUNK_RE.test(input.chunkKey)
    ? input.chunkKey
    : chunkAt(pos);
  const savedAt = Number.isFinite(input.savedAt) ? input.savedAt! : Date.now();
  return {
    schemaVersion: PLAYER_STATE_VERSION,
    room,
    actorId: input.actorId,
    savedAt,
    inventory,
    selectedSlot,
    vitals: {
      hp,
      hunger,
      state,
      lastUpdatedAt,
      ...(state === 'downed' && isValidDownedReason(input.vitals.downedReason) && { downedReason: input.vitals.downedReason }),
    },
    pos,
    chunkKey,
    ...sanitizeHeld(input.held),
  };
};

export const parsePlayerSnapshot = (
  raw: unknown,
  roomId: string | undefined,
  stableActorId: string,
): PersistedPlayerStateV1 | null => {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<PersistedPlayerStateV1>;
  const expectedRoom = normalizeRoomKey(roomId);
  if (data.schemaVersion !== PLAYER_STATE_VERSION) return null;
  if (data.room !== expectedRoom || data.actorId !== stableActorId) return null;
  if (typeof data.savedAt !== 'number' || !Number.isFinite(data.savedAt)) return null;
  if (!data.inventory || typeof data.inventory !== 'object' || !Array.isArray(data.inventory.slots)) return null;
  if (!data.vitals || typeof data.vitals !== 'object') return null;
  if (typeof data.vitals.hp !== 'number' || !Number.isFinite(data.vitals.hp)) return null;
  if (typeof data.vitals.hunger !== 'number' || !Number.isFinite(data.vitals.hunger)) return null;
  if (!isValidVitalState(data.vitals.state)) return null;
  if (typeof data.vitals.lastUpdatedAt !== 'number' || !Number.isFinite(data.vitals.lastUpdatedAt)) return null;
  if (!isValidPos(data.pos)) return null;

  const inventory = sanitizeInventory(data.inventory, BACKPACK_SLOTS);
  const rawSelected = typeof data.selectedSlot === 'number' && Number.isInteger(data.selectedSlot)
    ? data.selectedSlot
    : inventory.heldSlot;
  const selectedSlot = clampNum(rawSelected, 0, inventory.capacity - 1);
  inventory.heldSlot = selectedSlot;
  const hp = clampNum(data.vitals.hp, 0, MAX_HP);
  const hunger = clampNum(data.vitals.hunger, 0, MAX_HUNGER);
  const state = deriveVitalState(hp, hunger);
  const chunkKey: ChunkKey = typeof data.chunkKey === 'string' && CHUNK_RE.test(data.chunkKey)
    ? data.chunkKey as ChunkKey
    : chunkAt(data.pos);

  return {
    schemaVersion: PLAYER_STATE_VERSION,
    room: expectedRoom,
    actorId: stableActorId,
    savedAt: data.savedAt,
    inventory,
    selectedSlot,
    vitals: {
      hp,
      hunger,
      state,
      lastUpdatedAt: data.vitals.lastUpdatedAt,
      ...(state === 'downed' && isValidDownedReason(data.vitals.downedReason) && { downedReason: data.vitals.downedReason }),
    },
    pos: { x: data.pos.x, y: data.pos.y, z: data.pos.z },
    chunkKey,
    ...sanitizeHeld(data.held),
  };
};

/**
 * Hydrate persisted personal state BEFORE any starter-pack initialization.
 * Offline vitals freeze: `lastVitalSyncAt` is reset to `now` on resume so
 * time spent away never drains hunger or kills a returning player.
 */
export const hydratePlayerState = (
  persisted: PersistedPlayerStateV1 | null,
  now = Date.now(),
  defaults?: {
    inventory?: () => ActorInventory;
    vitals?: () => ActorVitals;
    pos?: () => PersistedPlayerPos;
  },
): HydratedPlayerState => {
  if (persisted) {
    const inventory = sanitizeInventory(persisted.inventory, persisted.inventory.capacity);
    const heldSlot = clampNum(persisted.selectedSlot, 0, inventory.capacity - 1);
    inventory.heldSlot = heldSlot;
    const vitals: ActorVitals = {
      hp: clampNum(persisted.vitals.hp, 0, MAX_HP),
      hunger: clampNum(persisted.vitals.hunger, 0, MAX_HUNGER),
      state: deriveVitalState(persisted.vitals.hp, persisted.vitals.hunger),
      // Freeze offline decay: elapsed offline time must never starve the player on return.
      lastVitalSyncAt: now,
      ...(persisted.vitals.state === 'downed' && {
        downedAt: persisted.vitals.lastUpdatedAt,
        downedReason: persisted.vitals.downedReason ?? 'hazard',
      }),
    };
    return {
      inventory,
      vitals,
      pos: { x: persisted.pos.x, y: persisted.pos.y, z: persisted.pos.z },
      chunkKey: persisted.chunkKey,
      restoredFromSave: true,
      ...sanitizeHeld(persisted.held),
    };
  }

  const pos = defaults?.pos ? defaults.pos() : { x: 0, y: 0, z: 0 };
  const inventory = defaults?.inventory ? sanitizeInventory(defaults.inventory(), BACKPACK_SLOTS) : emptyInventory(BACKPACK_SLOTS);
  const vitals = defaults?.vitals ? defaults.vitals() : defaultVitals(now);
  return {
    inventory,
    vitals,
    pos,
    chunkKey: chunkAt(pos),
    restoredFromSave: false,
  };
};

const readLocalSnapshot = (key: string): unknown => {
  try {
    const text = globalThis.localStorage?.getItem(key);
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

const writeLocalSnapshot = (key: string, snapshot: PersistedPlayerStateV1): void => {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(snapshot));
  } catch {
    /* 隐私模式或空间已满时仍依赖 IndexedDB */
  }
};

export const loadPlayerState = async (
  roomId: string | undefined,
  stableActorId: string,
): Promise<PersistedPlayerStateV1 | null> => {
  const key = playerStateKey(roomId, stableActorId);
  let idbRaw: unknown;
  let idbFailure: { error: unknown } | null = null;
  try {
    idbRaw = await kvGet<unknown>(key);
  } catch (error) {
    idbFailure = { error };
  }
  const localRaw = readLocalSnapshot(key);
  const fromIdb = parsePlayerSnapshot(idbRaw, roomId, stableActorId);
  const fromLocal = parsePlayerSnapshot(localRaw, roomId, stableActorId);
  if (fromIdb && fromLocal) return fromLocal.savedAt >= fromIdb.savedAt ? fromLocal : fromIdb;
  // 读取失败不等于“没有存档”：抛出去让调用方关掉保存，否则新手背包会盖住旧档。
  if (!fromLocal && idbFailure) throw idbFailure.error;
  return fromLocal ?? fromIdb;
};

export const savePlayerStateNow = (
  snapshot: PersistedPlayerStateV1,
): Promise<void> => {
  // P3-10：启动时角色快照读取失败，本会话禁止把内存态回写覆盖原 localStorage/IndexedDB 旧档。
  if (isStartupWriteClosed('playerState')) return Promise.resolve();
  const key = playerStateKey(snapshot.room, snapshot.actorId);
  writeLocalSnapshot(key, snapshot);
  return kvSet(key, snapshot)
    .then(() => undefined)
    .catch((err: unknown) => {
      console.warn('[playerPersistence] IndexedDB 保存失败', err);
    });
};

export const createPlayerPersistence = (opts: {
  roomId?: string;
  actorId: string;
  debounceMs?: number;
}) => {
  const debounceMs = opts.debounceMs ?? PLAYER_SAVE_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: PersistedPlayerStateV1 | null = null;
  let closed = false;
  let active = true;

  const commit = (snapshot: PersistedPlayerStateV1): Promise<void> => {
    pending = null;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    return savePlayerStateNow(snapshot);
  };

  return {
    key: playerStateKey(opts.roomId, opts.actorId),
    schedule: (snapshot: PersistedPlayerStateV1): void => {
      if (closed || !active) return;
      pending = snapshot;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (pending) void commit(pending);
      }, debounceMs);
    },
    flushNow: (snapshot?: PersistedPlayerStateV1): Promise<void> => {
      if (closed || !active) return Promise.resolve();
      const next = snapshot ?? pending;
      if (!next) return Promise.resolve();
      return commit(next);
    },
    dispose: (snapshot?: PersistedPlayerStateV1): Promise<void> => {
      if (!active) {
        if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
        pending = null;
        closed = true;
        return Promise.resolve();
      }
      const done = snapshot || pending ? commit(snapshot ?? pending!) : Promise.resolve();
      closed = true;
      return done;
    },
    /** Stop all persistence immediately (observer/conflict tab); cancels queued writes. */
    pause: (): void => {
      active = false;
      pending = null;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
    resume: (): void => {
      if (closed) return;
      active = true;
    },
    isPaused: (): boolean => !active,
  };
};

export { isItemId };
