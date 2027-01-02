import type { ChunkKey, PeerId } from '../adapters/index.js';
import { isPeerId } from './agentCard.js';
import { isMediaRelicMeta, type MediaRelicMeta } from './mediaRelic.js';
import { escapeUntrustedWorldText } from './v2_1.js';
import { WORLD_COORD_LIMIT } from './world.js';
import { MAX_GROUND_ITEMS_PER_CHUNK } from './limits.js';
import { REACH } from './reach.js';
import { isRecentOps } from './sharedOps.js';

export { MAX_GROUND_ITEMS_PER_CHUNK };

/**
 * TabTown v2.4: Tangible Physical Items, Backpack, Ground Drops, Containers
 * and Zero-Claim Spatial Territory Perception. Strictly zero-DOM.
 */

export const GATHERABLE_ITEM_IDS = [
  'timber',
  'stone',
  'clay',
  'prism_shard',
  'wild_pigment',
  'iron_scrap',
] as const;

export const CRAFTABLE_ITEM_IDS = [
  'lantern',
  'hammer',
  'crowbar',
  'sign_banner',
  'crate',
  'lockbox',
  'iron_key',
  'bearer_token',
] as const;

/** Foraged, cooked, medical, and workshop goods. Kept separate so the original craft list stays stable. */
export const SURVIVAL_ITEM_IDS = [
  'berry',
  'wheat',
  'wheat_seed',
  'herb',
  'herb_seed',
  'raw_meat',
  'egg',
  'wool',
  'flour',
  'bread',
  'cooked_meat',
  'cooked_egg',
  'herb_tea',
  'bandage',
  'charcoal',
  'stick',
  'cloth',
  'iron_ore',
  'iron_ingot',
  'campfire_kit',
  'stone_axe',
] as const;

/** Non-stackable instance media items carrying lightweight MediaRelicMeta pointers (never raw bytes). */
export const MEDIA_RELIC_ITEM_IDS = [
  'book_relic',
  'disc_relic',
  'floppy_relic',
] as const;

export const ITEM_IDS = [...GATHERABLE_ITEM_IDS, ...CRAFTABLE_ITEM_IDS, ...SURVIVAL_ITEM_IDS, ...MEDIA_RELIC_ITEM_IDS] as const;
export type GatherableItemId = (typeof GATHERABLE_ITEM_IDS)[number];
export type CraftableItemId = (typeof CRAFTABLE_ITEM_IDS)[number];
export type SurvivalItemId = (typeof SURVIVAL_ITEM_IDS)[number];
export type MediaRelicItemId = (typeof MEDIA_RELIC_ITEM_IDS)[number];
export type ItemId = (typeof ITEM_IDS)[number];

export type ItemCategory = 'resource' | 'tool' | 'light' | 'container' | 'token' | 'banner' | 'key' | 'food' | 'medical' | 'fuel' | 'material' | 'media';

export interface ItemSpec {
  id: ItemId;
  category: ItemCategory;
  maxStack: number;
  label: string;
  emissive?: boolean;
  foodValue?: number;
  healValue?: number;
  fuelMs?: number;
  canRevive?: boolean;
  nonStackable?: boolean;
}

export const BACKPACK_SLOTS = 8;
export const NATIVE_BACKPACK_SLOTS = 6;
export const MAX_RESOURCE_STACK = 16;
export const CONTAINER_MIN_CAPACITY = 8;
export const CONTAINER_MAX_CAPACITY = 12;
export const CONTAINER_BASE_DURABILITY = 100;
export const GATHER_RANGE_M = REACH.gather;
export const PICKUP_RANGE_M = REACH.pickup;
export const GIVE_RANGE_M = 3.0;
export const CONTAINER_RANGE_M = REACH.container;
export const RESOURCE_RESPAWN_MS = 90_000;
export const GROUND_ITEM_DECAY_MS = 30 * 60_000;

export const ITEM_SPECS: Record<ItemId, ItemSpec> = {
  timber: { id: 'timber', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Timber', fuelMs: 30_000 },
  stone: { id: 'stone', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Stone' },
  clay: { id: 'clay', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Clay' },
  prism_shard: { id: 'prism_shard', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Prism Shard', emissive: true },
  wild_pigment: { id: 'wild_pigment', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Wild Pigment' },
  iron_scrap: { id: 'iron_scrap', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Iron Scrap' },
  lantern: { id: 'lantern', category: 'light', maxStack: 1, label: 'Lantern', emissive: true },
  hammer: { id: 'hammer', category: 'tool', maxStack: 1, label: 'Hammer' },
  crowbar: { id: 'crowbar', category: 'tool', maxStack: 1, label: 'Crowbar' },
  sign_banner: { id: 'sign_banner', category: 'banner', maxStack: 1, label: 'Sign Banner' },
  crate: { id: 'crate', category: 'container', maxStack: 1, label: 'Crate' },
  lockbox: { id: 'lockbox', category: 'container', maxStack: 1, label: 'Lockbox' },
  iron_key: { id: 'iron_key', category: 'key', maxStack: 1, label: 'Iron Key' },
  bearer_token: { id: 'bearer_token', category: 'token', maxStack: 1, label: 'Bearer Token' },
  berry: { id: 'berry', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Berry', foodValue: 12, healValue: 2 },
  wheat: { id: 'wheat', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Wheat' },
  wheat_seed: { id: 'wheat_seed', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Wheat Seed' },
  herb: { id: 'herb', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Herb' },
  herb_seed: { id: 'herb_seed', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Herb Seed' },
  raw_meat: { id: 'raw_meat', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Raw Meat', foodValue: 10, healValue: -5 },
  egg: { id: 'egg', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Egg' },
  wool: { id: 'wool', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Wool' },
  flour: { id: 'flour', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Flour' },
  bread: { id: 'bread', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Bread', foodValue: 35, healValue: 10, canRevive: true },
  cooked_meat: { id: 'cooked_meat', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Cooked Meat', foodValue: 50, healValue: 25, canRevive: true },
  cooked_egg: { id: 'cooked_egg', category: 'food', maxStack: MAX_RESOURCE_STACK, label: 'Cooked Egg', foodValue: 25, healValue: 8, canRevive: true },
  herb_tea: { id: 'herb_tea', category: 'medical', maxStack: MAX_RESOURCE_STACK, label: 'Herb Tea', foodValue: 15, healValue: 30, canRevive: true },
  bandage: { id: 'bandage', category: 'medical', maxStack: MAX_RESOURCE_STACK, label: 'Bandage', foodValue: 0, healValue: 45, canRevive: true },
  charcoal: { id: 'charcoal', category: 'fuel', maxStack: MAX_RESOURCE_STACK, label: 'Charcoal', fuelMs: 80_000 },
  stick: { id: 'stick', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Stick', fuelMs: 12_000 },
  cloth: { id: 'cloth', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Cloth' },
  iron_ore: { id: 'iron_ore', category: 'resource', maxStack: MAX_RESOURCE_STACK, label: 'Iron Ore' },
  iron_ingot: { id: 'iron_ingot', category: 'material', maxStack: MAX_RESOURCE_STACK, label: 'Iron Ingot' },
  campfire_kit: { id: 'campfire_kit', category: 'tool', maxStack: 4, label: 'Campfire Kit' },
  stone_axe: { id: 'stone_axe', category: 'tool', maxStack: 1, label: 'Stone Axe' },
  book_relic: { id: 'book_relic', category: 'media', maxStack: 1, label: 'Book', nonStackable: true },
  disc_relic: { id: 'disc_relic', category: 'media', maxStack: 1, label: 'Vinyl Disc', nonStackable: true },
  floppy_relic: { id: 'floppy_relic', category: 'media', maxStack: 1, label: 'Floppy Disk', nonStackable: true },
};

export const itemIdForRelicForm = (form: 'book' | 'disc' | 'floppy'): MediaRelicItemId => {
  if (form === 'disc') return 'disc_relic';
  if (form === 'floppy') return 'floppy_relic';
  return 'book_relic';
};

export interface CraftRecipe {
  output: CraftableItemId;
  ingredients: Partial<Record<GatherableItemId, number>>;
}

export const CRAFT_RECIPES: Record<CraftableItemId, CraftRecipe> = {
  lantern: { output: 'lantern', ingredients: { timber: 1, prism_shard: 1 } },
  hammer: { output: 'hammer', ingredients: { timber: 2, stone: 1, iron_scrap: 1 } },
  crowbar: { output: 'crowbar', ingredients: { iron_scrap: 2, timber: 1 } },
  sign_banner: { output: 'sign_banner', ingredients: { timber: 2, wild_pigment: 1 } },
  crate: { output: 'crate', ingredients: { timber: 3 } },
  lockbox: { output: 'lockbox', ingredients: { timber: 2, iron_scrap: 2 } },
  iron_key: { output: 'iron_key', ingredients: { iron_scrap: 1 } },
  bearer_token: { output: 'bearer_token', ingredients: { clay: 1, wild_pigment: 1 } },
};

export type ItemSlot =
  | {
      kind: 'item';
      itemId: ItemId;
      qty: number;
      label?: string;
      boundContainerId?: string;
      claimRef?: string;
      /** Lightweight Lost Media metadata pointer (NEVER raw file bytes). */
      relic?: MediaRelicMeta;
    }
  | {
      kind: 'artifact';
      artifactId: string;
      name: string;
    };

export interface ActorInventory {
  capacity: number;
  heldSlot: number;
  slots: Array<ItemSlot | null>;
}

export interface GroundItemRecord {
  id: string;
  chunk: ChunkKey;
  pos: { x: number; y: number; z: number };
  slot: ItemSlot;
  droppedByPeerId: PeerId;
  reason?: 'drop' | 'harvest' | 'ko_drop' | 'spill';
  createdAt: number;
}

export type ContainerLockKind = 'unlocked' | 'key_locked' | 'claim_gated' | 'trust_gated';
export type ContainerKind = 'crate' | 'chest' | 'lockbox';

export interface PhysicalContainer {
  id: string;
  kind: ContainerKind;
  chunk: ChunkKey;
  pos: { x: number; y: number; z: number };
  rotY: number;
  creatorPeerId: PeerId;
  label?: string;
  capacity: number;
  durability: number;
  maxDurability: number;
  lockKind: ContainerLockKind;
  boundKeyId?: string;
  gateIssuerPeerId?: PeerId;
  slots: Array<ItemSlot | null>;
  createdAt: number;
  lastMutatedAt: number;
  /** Receipts of the latest writes (see sharedOps.ts). */
  recentOps?: string[];
}

export interface ResourceNode {
  nodeId: string;
  chunk: ChunkKey;
  itemId: ItemId;
  pos: { x: number; y: number; z: number };
  yieldQty: number;
}

export const FORAGE_ITEM_IDS = ['berry', 'herb', 'wheat', 'raw_meat', 'egg', 'wool', 'iron_ore'] as const;

export const isItemId = (v: unknown): v is ItemId =>
  typeof v === 'string' && (ITEM_IDS as readonly string[]).includes(v);

export const isGatherableItemId = (v: unknown): v is GatherableItemId =>
  typeof v === 'string' && (GATHERABLE_ITEM_IDS as readonly string[]).includes(v);

export const isCraftableItemId = (v: unknown): v is CraftableItemId =>
  typeof v === 'string' && (CRAFTABLE_ITEM_IDS as readonly string[]).includes(v);

const isVec3 = (v: unknown): v is { x: number; y: number; z: number } => {
  const p = v as Record<string, unknown> | null;
  return !!p &&
    typeof p.x === 'number' && Number.isFinite(p.x) && Math.abs(p.x) <= WORLD_COORD_LIMIT &&
    typeof p.y === 'number' && Number.isFinite(p.y) &&
    typeof p.z === 'number' && Number.isFinite(p.z) && Math.abs(p.z) <= WORLD_COORD_LIMIT;
};

const isId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 96 && !/[\s\0]/.test(v);
const isChunk = (v: unknown): v is ChunkKey => typeof v === 'string' && /^-?\d{1,3}_-?\d{1,3}$/.test(v);

export const isItemSlot = (v: unknown): v is ItemSlot => {
  const s = v as Record<string, unknown> | null;
  if (!s || typeof s !== 'object') return false;
  if (s.kind === 'item') {
    if (!isItemId(s.itemId)) return false;
    const maxStack = ITEM_SPECS[s.itemId].maxStack;
    if (typeof s.qty !== 'number' || !Number.isInteger(s.qty) || s.qty < 1 || s.qty > maxStack) return false;
    if (s.label !== undefined && (typeof s.label !== 'string' || s.label.length > 32)) return false;
    if (s.boundContainerId !== undefined && !isId(s.boundContainerId)) return false;
    if (s.claimRef !== undefined && !isId(s.claimRef)) return false;
    if ((s as { relic?: unknown }).relic !== undefined && !isMediaRelicMeta((s as { relic?: unknown }).relic)) return false;
    return true;
  }
  if (s.kind === 'artifact') {
    return isId(s.artifactId) && typeof s.name === 'string' && s.name.length >= 1 && s.name.length <= 32;
  }
  return false;
};

export const isGroundItemRecord = (v: unknown): v is GroundItemRecord => {
  const g = v as Partial<GroundItemRecord> | null;
  return !!g && isId(g.id) && isChunk(g.chunk) && isVec3(g.pos) && isItemSlot(g.slot) &&
    isPeerId(g.droppedByPeerId) && typeof g.createdAt === 'number' && Number.isFinite(g.createdAt);
};

export const isPhysicalContainer = (v: unknown): v is PhysicalContainer => {
  const c = v as Partial<PhysicalContainer> | null;
  return !!c && isId(c.id) &&
    (c.kind === 'crate' || c.kind === 'chest' || c.kind === 'lockbox') &&
    isChunk(c.chunk) && isVec3(c.pos) && typeof c.rotY === 'number' && Number.isFinite(c.rotY) &&
    isPeerId(c.creatorPeerId) &&
    typeof c.capacity === 'number' && Number.isInteger(c.capacity) && c.capacity >= CONTAINER_MIN_CAPACITY && c.capacity <= CONTAINER_MAX_CAPACITY &&
    typeof c.durability === 'number' && Number.isFinite(c.durability) && c.durability >= 0 &&
    typeof c.maxDurability === 'number' && Number.isFinite(c.maxDurability) && c.maxDurability > 0 &&
    (c.lockKind === 'unlocked' || c.lockKind === 'key_locked' || c.lockKind === 'claim_gated' || c.lockKind === 'trust_gated') &&
    Array.isArray(c.slots) && c.slots.length === c.capacity &&
    c.slots.every((s) => s === null || isItemSlot(s)) &&
    typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) &&
    typeof c.lastMutatedAt === 'number' && Number.isFinite(c.lastMutatedAt) &&
    isRecentOps(c.recentOps);
};

export const emptyInventory = (capacity = BACKPACK_SLOTS): ActorInventory => ({
  capacity,
  heldSlot: 0,
  slots: Array.from({ length: capacity }, () => null),
});

export const cloneInventory = (inv: ActorInventory): ActorInventory => ({
  capacity: inv.capacity,
  heldSlot: Math.max(0, Math.min(inv.capacity - 1, inv.heldSlot)),
  slots: inv.slots.map((s) => (s ? { ...s } : null)),
});

export const heldItemOf = (inv: ActorInventory): ItemSlot | null =>
  inv.slots[Math.max(0, Math.min(inv.capacity - 1, inv.heldSlot))] ?? null;

export const heldItemIdOf = (inv: ActorInventory): ItemId | undefined => {
  const held = heldItemOf(inv);
  return held?.kind === 'item' ? held.itemId : undefined;
};

/** Add an ItemSlot respecting slot caps and stack limits. Returns remaining unplaced qty (0 if fully stored). */
export const addSlotToInventory = (
  inv: ActorInventory,
  incoming: ItemSlot,
): { ok: boolean; inventory: ActorInventory; slotIndex: number; remainder: number } => {
  const next = cloneInventory(inv);
  if (incoming.kind === 'artifact') {
    const emptyIdx = next.slots.findIndex((s) => s === null);
    if (emptyIdx < 0) return { ok: false, inventory: inv, slotIndex: -1, remainder: 1 };
    next.slots[emptyIdx] = { ...incoming };
    return { ok: true, inventory: next, slotIndex: emptyIdx, remainder: 0 };
  }

  const spec = ITEM_SPECS[incoming.itemId];
  const maxStack = spec.nonStackable || incoming.relic ? 1 : spec.maxStack;
  let remaining = maxStack === 1 ? 1 : Math.max(1, Math.floor(incoming.qty));
  let firstIdx = -1;

  if (maxStack > 1) {
    for (let i = 0; i < next.slots.length && remaining > 0; i += 1) {
      const slot = next.slots[i];
      if (slot?.kind === 'item' && slot.itemId === incoming.itemId && !slot.boundContainerId && !slot.claimRef && !slot.relic && slot.qty < maxStack) {
        const take = Math.min(maxStack - slot.qty, remaining);
        slot.qty += take;
        remaining -= take;
        if (firstIdx < 0) firstIdx = i;
      }
    }
  }

  for (let i = 0; i < next.slots.length && remaining > 0; i += 1) {
    if (next.slots[i] === null) {
      const take = Math.min(maxStack, remaining);
      next.slots[i] = { ...incoming, qty: take };
      remaining -= take;
      if (firstIdx < 0) firstIdx = i;
    }
  }

  if (firstIdx < 0) return { ok: false, inventory: inv, slotIndex: -1, remainder: remaining };
  return { ok: remaining === 0, inventory: next, slotIndex: firstIdx, remainder: remaining };
};

/**
 * Put slots into the backpack, offer what does not fit to `drop`, and hand back what that refused.
 * The caller keeps `held` and offers it again later, so a full chunk never destroys an item.
 */
export const stowOrDrop = (
  inventory: ActorInventory,
  slots: readonly ItemSlot[],
  drop: (rest: ItemSlot) => boolean,
): { inventory: ActorInventory; held: ItemSlot[] } => {
  let next = inventory;
  const held: ItemSlot[] = [];
  for (const slot of slots) {
    const added = addSlotToInventory(next, slot);
    next = added.inventory;
    if (added.remainder <= 0) continue;
    const rest: ItemSlot = slot.kind === 'item' ? { ...slot, qty: added.remainder } : slot;
    if (!drop(rest)) held.push(rest);
  }
  return { inventory: next, held };
};

export const countItemInInventory = (inv: ActorInventory, itemId: ItemId): number =>
  inv.slots.reduce((sum, s) => sum + (s?.kind === 'item' && s.itemId === itemId ? s.qty : 0), 0);

export const removeSlotFromInventory = (
  inv: ActorInventory,
  slotIndex: number,
  qty?: number,
): { ok: boolean; inventory: ActorInventory; removed: ItemSlot | null } => {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= inv.slots.length) {
    return { ok: false, inventory: inv, removed: null };
  }
  const slot = inv.slots[slotIndex];
  if (!slot) return { ok: false, inventory: inv, removed: null };
  const next = cloneInventory(inv);
  if (slot.kind === 'artifact') {
    next.slots[slotIndex] = null;
    return { ok: true, inventory: next, removed: { ...slot } };
  }
  const take = qty === undefined ? slot.qty : Math.min(slot.qty, Math.max(1, Math.floor(qty)));
  const removed: ItemSlot = { ...slot, qty: take };
  if (take >= slot.qty) next.slots[slotIndex] = null;
  else (next.slots[slotIndex] as Extract<ItemSlot, { kind: 'item' }>).qty -= take;
  return { ok: true, inventory: next, removed };
};

export const consumeItemCount = (inv: ActorInventory, itemId: ItemId, qty: number): ActorInventory | null => {
  if (countItemInInventory(inv, itemId) < qty) return null;
  const next = cloneInventory(inv);
  let need = qty;
  for (let i = 0; i < next.slots.length && need > 0; i += 1) {
    const slot = next.slots[i];
    if (slot?.kind === 'item' && slot.itemId === itemId) {
      const take = Math.min(slot.qty, need);
      slot.qty -= take;
      need -= take;
      if (slot.qty <= 0) next.slots[i] = null;
    }
  }
  return next;
};

export const equipInventorySlot = (inv: ActorInventory, slotIndex: number): { ok: boolean; inventory: ActorInventory } => {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= inv.capacity) {
    return { ok: false, inventory: inv };
  }
  const next = cloneInventory(inv);
  next.heldSlot = slotIndex;
  return { ok: true, inventory: next };
};

export const canCraftItem = (inv: ActorInventory, itemId: CraftableItemId): boolean => {
  const recipe = CRAFT_RECIPES[itemId];
  return Object.entries(recipe.ingredients).every(([id, count]) => countItemInInventory(inv, id as ItemId) >= (count ?? 0));
};

export const craftItemInInventory = (
  inv: ActorInventory,
  itemId: CraftableItemId,
  meta?: { label?: string; boundContainerId?: string; claimRef?: string },
): { ok: boolean; inventory: ActorInventory; error?: string; slotIndex?: number } => {
  const recipe = CRAFT_RECIPES[itemId];
  let working: ActorInventory | null = cloneInventory(inv);
  for (const [id, count] of Object.entries(recipe.ingredients)) {
    working = consumeItemCount(working, id as ItemId, count ?? 0);
    if (!working) return { ok: false, inventory: inv, error: 'insufficient_materials' };
  }
  const craftedSlot: ItemSlot = {
    kind: 'item',
    itemId,
    qty: 1,
    ...(meta?.label && { label: meta.label.slice(0, 32) }),
    ...(meta?.boundContainerId && { boundContainerId: meta.boundContainerId }),
    ...(meta?.claimRef && { claimRef: meta.claimRef }),
  };
  const added = addSlotToInventory(working, craftedSlot);
  if (!added.ok) return { ok: false, inventory: inv, error: 'backpack_full' };
  return { ok: true, inventory: added.inventory, slotIndex: added.slotIndex };
};

const KO_DROP_PREFERENCE = (slot: ItemSlot): number => {
  if (slot.kind === 'item') {
    if (slot.itemId === 'bearer_token') return 0;
    if (ITEM_SPECS[slot.itemId].category === 'resource') return 1;
    if (slot.itemId === 'iron_key') return 2;
    return 3;
  }
  return 2;
};

/** KO drop selector: held item + up to 2 additional non-empty slots (preferring loose resources / bearer_token / portable items). */
export const pickKoDrops = (inv: ActorInventory): { inventory: ActorInventory; dropped: ItemSlot[] } => {
  const next = cloneInventory(inv);
  const dropped: ItemSlot[] = [];
  const dropIndices: number[] = [];

  if (next.slots[next.heldSlot]) dropIndices.push(next.heldSlot);

  const candidates = next.slots
    .map((slot, index) => ({ slot, index }))
    .filter((e): e is { slot: ItemSlot; index: number } => e.slot !== null && e.index !== next.heldSlot)
    .sort((a, b) => KO_DROP_PREFERENCE(a.slot) - KO_DROP_PREFERENCE(b.slot) || a.index - b.index);

  for (const c of candidates.slice(0, 2)) dropIndices.push(c.index);

  for (const idx of dropIndices) {
    const slot = next.slots[idx];
    if (slot) {
      dropped.push({ ...slot });
      next.slots[idx] = null;
    }
  }
  return { inventory: next, dropped };
};

export const canOpenContainer = (
  container: PhysicalContainer,
  actorPeerId: PeerId,
  actorInv: ActorInventory,
  opts?: { hasValidClaim?: boolean; hasPositiveTrust?: boolean },
): boolean => {
  if (container.durability <= 0 || container.lockKind === 'unlocked') return true;
  if (actorPeerId === container.creatorPeerId && container.lockKind !== 'key_locked') return true;
  if (container.lockKind === 'key_locked') {
    const keyTarget = container.boundKeyId ?? container.id;
    return actorInv.slots.some(
      (s) => s?.kind === 'item' && s.itemId === 'iron_key' && (s.boundContainerId === keyTarget || s.boundContainerId === container.id),
    );
  }
  if (container.lockKind === 'claim_gated') return Boolean(opts?.hasValidClaim);
  if (container.lockKind === 'trust_gated') return Boolean(opts?.hasPositiveTrust);
  return false;
};

export const spillContainerSlots = (container: PhysicalContainer): ItemSlot[] =>
  container.slots.filter((s): s is ItemSlot => s !== null).map((s) => ({ ...s }));

/** A break whose drops were refused does not finish: the crate stays at 1 durability holding what is left, so it can be struck again. */
export const retainUnspilledSlots = (container: PhysicalContainer, unspilled: readonly ItemSlot[]): PhysicalContainer => ({
  ...container,
  durability: 1,
  slots: Array.from({ length: container.capacity }, (_, i) => unspilled[i] ?? null),
});

/** Cap ground items per chunk at MAX_GROUND_ITEMS_PER_CHUNK, evicting oldest loose resources first. */
export const evictOverflowGroundItems = (items: readonly GroundItemRecord[]): string[] => {
  if (items.length <= MAX_GROUND_ITEMS_PER_CHUNK) return [];
  const score = (g: GroundItemRecord) => (g.slot.kind === 'item' && ITEM_SPECS[g.slot.itemId].category === 'resource' ? 0 : 1);
  return [...items]
    .sort((a, b) => score(a) - score(b) || a.createdAt - b.createdAt)
    .slice(0, items.length - MAX_GROUND_ITEMS_PER_CHUNK)
    .map((g) => g.id);
};

// Deterministic resource node spawning per chunk (pure integer hash, zero DOM).
const hashInt = (seed: number, a: number, b: number, c: number): number => {
  let h = (seed ^ Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const NODE_RING_MIN = 11;
const NODE_RING_MAX = 28;
const NODES_PER_CHUNK = 12;

export const resourceNodesForChunk = (chunk: ChunkKey, worldSeed = 20260101): ResourceNode[] => {
  const [cxRaw, czRaw] = chunk.split('_').map(Number);
  const cx = cxRaw ?? 0;
  const cz = czRaw ?? 0;
  const centerX = cx * 64;
  const centerZ = cz * 64;
  const nodes: ResourceNode[] = [];
  for (let i = 0; i < NODES_PER_CHUNK; i += 1) {
    const angle = hashInt(worldSeed, cx, cz, i * 3 + 1) * Math.PI * 2;
    const dist = NODE_RING_MIN + hashInt(worldSeed, cx, cz, i * 3 + 2) * (NODE_RING_MAX - NODE_RING_MIN);
    const kindIdx = Math.floor(hashInt(worldSeed, cx, cz, i * 3 + 3) * GATHERABLE_ITEM_IDS.length);
    const itemId = GATHERABLE_ITEM_IDS[kindIdx] ?? 'timber';
    const x = Math.round((centerX + Math.cos(angle) * dist) * 10) / 10;
    const z = Math.round((centerZ + Math.sin(angle) * dist) * 10) / 10;
    nodes.push({
      nodeId: `${chunk}:node:${i}:${itemId}`,
      chunk,
      itemId,
      pos: { x, y: 0, z },
      yieldQty: itemId === 'prism_shard' ? 1 : 2,
    });
  }
  // Extra forage so the workshop loop is playable before the ecology pass. Original 12 node ids stay stable.
  for (let i = 0; i < FORAGE_ITEM_IDS.length; i += 1) {
    const angle = hashInt(worldSeed, cx, cz, 80 + i * 3) * Math.PI * 2;
    const dist = NODE_RING_MIN + hashInt(worldSeed, cx, cz, 81 + i * 3) * (NODE_RING_MAX - NODE_RING_MIN);
    const itemId = FORAGE_ITEM_IDS[i] ?? 'berry';
    const x = Math.round((centerX + Math.cos(angle) * dist) * 10) / 10;
    const z = Math.round((centerZ + Math.sin(angle) * dist) * 10) / 10;
    nodes.push({
      nodeId: `${chunk}:forage:${i}:${itemId}`,
      chunk,
      itemId,
      pos: { x, y: 0, z },
      yieldQty: itemId === 'raw_meat' || itemId === 'iron_ore' ? 1 : 2,
    });
  }
  return nodes;
};

// ---------- Emergent Territory Spatial Context (NO Hardcoded Land Claims) ----------

export interface SpatialStructureInput {
  id: string;
  prefabId: string;
  pos: { x: number; y: number; z: number };
  creatorPeerId: PeerId;
  coBuilders?: readonly PeerId[];
  label?: string;
  text?: string;
  structuralIntegrity: number;
}

export interface SpatialContext {
  chunk: ChunkKey;
  pos: { x: number; y: number; z: number };
  isInsideEnclosure: boolean;
  nearestStructures: Array<{
    id: string;
    prefabId: string;
    dist: number;
    creatorPeerId: PeerId;
    coBuilders: PeerId[];
    nearbySignTexts: string[];
    structuralIntegrity: number;
  }>;
  containers: Array<{
    id: string;
    kind: ContainerKind;
    dist: number;
    lockKind: ContainerLockKind;
    durability: number;
    maxDurability: number;
    isDamaged: boolean;
    slotCountUsed: number;
  }>;
  frequentActorsNearby: Array<{ peerId: PeerId; score: number }>;
  nearbyDroppedItems: Array<{ id: string; dist: number; slot: ItemSlot; pos: { x: number; y: number; z: number } }>;
  nearbyResourceNodes: Array<{ nodeId: string; itemId: ItemId; dist: number; pos: { x: number; y: number; z: number }; ready: boolean }>;
}

export const computeSpatialContext = (input: {
  chunk: ChunkKey;
  pos: { x: number; y: number; z: number };
  structures: readonly SpatialStructureInput[];
  containers: readonly PhysicalContainer[];
  groundItems: readonly GroundItemRecord[];
  resourceNodes: readonly ResourceNode[];
  nodeReadyAt?: ReadonlyMap<string, number>;
  presenceScores?: ReadonlyMap<PeerId, number>;
  hasVoxelRoof?: boolean;
  now?: number;
  radiusM?: number;
}): SpatialContext => {
  const radius = input.radiusM ?? 20;
  const now = input.now ?? Date.now();
  const distTo = (p: { x: number; z: number }) => Math.round(Math.hypot(p.x - input.pos.x, p.z - input.pos.z) * 10) / 10;

  // Enclosure emerges purely from surrounding physical walls/structures or a voxel roof — never from ownership flags.
  const quadrants = new Set<number>();
  for (const s of input.structures) {
    const d = Math.hypot(s.pos.x - input.pos.x, s.pos.z - input.pos.z);
    if (d <= 6.5) {
      const dx = s.pos.x - input.pos.x;
      const dz = s.pos.z - input.pos.z;
      quadrants.add((dx >= 0 ? 1 : 0) | (dz >= 0 ? 2 : 0));
    }
  }
  const isInsideEnclosure = Boolean(input.hasVoxelRoof) || quadrants.size >= 3;

  const signTexts = input.structures
    .filter((s) => (s.text || s.label) && Math.hypot(s.pos.x - input.pos.x, s.pos.z - input.pos.z) <= radius)
    .map((s) => escapeUntrustedWorldText(String(s.text || s.label || ''), 80));

  const nearestStructures = input.structures
    .map((s) => ({ s, dist: distTo(s.pos) }))
    .filter((x) => x.dist <= radius)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8)
    .map(({ s, dist }) => ({
      id: s.id,
      prefabId: s.prefabId,
      dist,
      creatorPeerId: s.creatorPeerId,
      coBuilders: [...new Set(s.coBuilders ?? [])].slice(0, 6),
      nearbySignTexts: s.text || s.label
        ? [escapeUntrustedWorldText(String(s.text || s.label || ''), 80)]
        : signTexts.slice(0, 2),
      structuralIntegrity: Math.max(0, Math.round(s.structuralIntegrity)),
    }));

  const containers = input.containers
    .map((c) => ({ c, dist: distTo(c.pos) }))
    .filter((x) => x.dist <= radius)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8)
    .map(({ c, dist }) => ({
      id: c.id,
      kind: c.kind,
      dist,
      lockKind: c.lockKind,
      durability: Math.round(c.durability),
      maxDurability: Math.round(c.maxDurability),
      isDamaged: c.durability < c.maxDurability,
      slotCountUsed: c.slots.filter(Boolean).length,
    }));

  const nearbyDroppedItems = input.groundItems
    .map((g) => ({ id: g.id, dist: distTo(g.pos), slot: g.slot, pos: g.pos }))
    .filter((x) => x.dist <= radius)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 16);

  const nearbyResourceNodes = input.resourceNodes
    .map((n) => ({
      nodeId: n.nodeId,
      itemId: n.itemId,
      dist: distTo(n.pos),
      pos: n.pos,
      ready: (input.nodeReadyAt?.get(n.nodeId) ?? 0) <= now,
    }))
    .filter((x) => x.dist <= radius)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 12);

  const frequentActorsNearby = [...(input.presenceScores?.entries() ?? [])]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([peerId, score]) => ({ peerId, score }));

  return {
    chunk: input.chunk,
    pos: input.pos,
    isInsideEnclosure,
    nearestStructures,
    containers,
    frequentActorsNearby,
    nearbyDroppedItems,
    nearbyResourceNodes,
  };
};
