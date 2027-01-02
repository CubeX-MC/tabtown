/**
 * Pure zero-popup direct world-action helpers for TabTown v3.10.1.
 * Shared across MC crosshair controls (`3d`/`1p`), keyboard direct actions (`G`/`E`/`Del`/`I`),
 * spectator `overview` free-fly bounds, and keyboard-driven `ArtifactStage`.
 */
import type { ActorInventory, ItemSlot } from '../../packages/core/src/protocol/items';
import { canPocketArtifact, resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { isFountainArtifact, isLampArtifact, isPianoArtifact } from '../../packages/core/src/protocol/commands';
import { resolveInteractionRadius } from '../../packages/core/src/protocol/traits';
import type { HaulSession } from '../app/haulRuntime';
import { t } from '../i18n';
import type { CameraMode } from '../state/cameraMode';
import { keyLabel } from '../state/keymap';
import type { SemanticArtifact } from '../types/protocol';
import type { CrosshairTarget } from './crosshairTarget';

export const REPAIR_MATERIALS = ['timber', 'stone', 'iron_ingot'] as const;
export type RepairMaterialId = (typeof REPAIR_MATERIALS)[number];

export const HEAVY_DISMANTLE_KG = 1000;
export const DISMANTLE_CONFIRM_MS = 2500;
export const OVERVIEW_Y_MIN = 10;
export const OVERVIEW_Y_MAX = 48;
export const OVERVIEW_PITCH_MIN = -0.25;
export const OVERVIEW_PITCH_MAX = 1.35;

export const isRepairMaterial = (itemId: string | null | undefined): itemId is RepairMaterialId =>
  itemId === 'timber' || itemId === 'stone' || itemId === 'iron_ingot';

export const findHeldRepairMaterial = (inv: ActorInventory): RepairMaterialId | null => {
  const held = inv.slots[inv.heldSlot];
  if (held?.kind === 'item' && isRepairMaterial(held.itemId) && held.qty > 0) return held.itemId;
  return null;
};

export const findAnyRepairMaterial = (inv: ActorInventory): RepairMaterialId | null => {
  const held = findHeldRepairMaterial(inv);
  if (held) return held;
  for (const id of REPAIR_MATERIALS) {
    if (inv.slots.some((slot) => slot?.kind === 'item' && slot.itemId === id && slot.qty > 0)) return id;
  }
  return null;
};

export const isArtifactDamaged = (art: SemanticArtifact): boolean => {
  if (art.dismantled) return false;
  const physics = resolveArtifactPhysics(art);
  return physics.durability > 0 && physics.durability < physics.maxDurability;
};

export const isArtifactOwner = (art: SemanticArtifact, peerId: string): boolean =>
  art.creatorPeerId === peerId || art.holderPeerId === peerId;

export const findPeerHaul = (
  activeHauls: readonly HaulSession[],
  artifactId: string,
  peerId: string,
): HaulSession | null =>
  activeHauls.find((h) => h.artifactId === artifactId && h.leaderId !== peerId) ?? null;

export const clampOverviewAltitude = (y: number, terrainY: number): number =>
  Math.min(OVERVIEW_Y_MAX, Math.max(Math.max(terrainY + 2, OVERVIEW_Y_MIN), y));

export const clampOverviewPitch = (pitch: number): number =>
  Math.min(OVERVIEW_PITCH_MAX, Math.max(OVERVIEW_PITCH_MIN, pitch));

const SPECIALIZED_PROP_KINDS = new Set([
  'bench', 'chair', 'stool', 'lamp', 'fountain', 'portal_arch',
  'board', 'turing_stall', 'stall', 'notebox', 'bell', 'fence', 'planter',
]);

/** 只收录右键另有专门动作的物件；没有专门动作的（咖啡机、投票箱、篝火、花圃……）必须落到「查看」，否则右键会毫无反应。 */
const SPECIALIZED_CATALOG_IDS = new Set([
  'gramophone', 'cooking_stove', 'craft_workbench', 'bookshelf', 'lectern',
  'archive_desk', 'bench', 'chair', 'stool',
  'street_lamp', 'upright_piano', 'piano', 'fountain',
  'portal_arch', 'board', 'turing_stall', 'notebox', 'bell',
  'fence', 'planter',
]);
/** 镇上固定设施：右键打开各自的面板（见 mouseControls 的 fixturePanelOf）。 */
const FIXTURE_PROP_KINDS = new Set(['board', 'bell', 'stall', 'notebox']);

/**
 * True for custom / agent-placed SemanticArtifacts (microGeo, totems, note stones, signs,
 * stateText/historyTail entries) without a specialized station/tactile verb.
 * Excludes structural buildings and decorative fences/planters.
 */
export const isCustomInspectableArtifact = (art: SemanticArtifact): boolean => {
  if (art.dismantled || art.relic || art.station || art.buildingKind) return false;
  if (art.propKind && SPECIALIZED_PROP_KINDS.has(art.propKind)) return false;
  if (art.catalogId && SPECIALIZED_CATALOG_IDS.has(art.catalogId)) return false;
  return true;
};

/** Canonical portal landmark recognizer shared across ALL chunks (0_0 and remote chunks). */
export const isPortalArtifact = (art: SemanticArtifact | null | undefined): boolean =>
  Boolean(
    art && (
      art.propKind === 'portal_arch'
      || art.propKind === 'portal'
      || art.propKind === 'portal_gate'
      || art.catalogId === 'portal_arch'
      || art.catalogId === 'portal_gate'
    ),
  );

/** Short localized verb for direct RMB interaction, or `null` for plain decorative/building artifacts. */
export const getPrimaryActionLabel = (art: SemanticArtifact, inv: ActorInventory): string | null => {
  if (art.station?.kind === 'gramophone' || art.catalogId === 'gramophone') {
    const loaded = art.station?.kind === 'gramophone' ? art.station.gramophone.disc : null;
    const held = inv.slots[inv.heldSlot];
    const heldDisc = held?.kind === 'item' && held.itemId === 'disc_relic' && held.relic?.kind === 'midi' ? held.relic : null;
    if (!loaded && heldDisc) return t('放唱片');
    if (loaded && heldDisc && heldDisc.id !== loaded.id) return t('换唱片');
    if (loaded) return t('弹唱片');
    return null;
  }
  if (art.station?.kind === 'archive_desk' || art.catalogId === 'archive_desk') return t('打开档案桌');
  if (art.station?.kind === 'lectern' || art.catalogId === 'lectern') return t('打开讲台');
  if (art.station?.kind === 'bookshelf' || art.catalogId === 'bookshelf') return t('打开书架');
  if (art.station?.kind === 'smelter' || art.catalogId === 'cooking_stove') return t('打开炉灶');
  if (art.station?.kind === 'workbench' || art.catalogId === 'craft_workbench') return t('打开工作台');
  if (art.relic) return t('拾取');
  if (isPortalArtifact(art)) return t('开启传送门');
  if (isLampArtifact(art)) return t('开关路灯');
  if (isFountainArtifact(art)) return t('许愿');
  if (isPianoArtifact(art)) return t('弹奏');
  if (
    art.propKind === 'bench'
    || art.propKind === 'chair'
    || art.propKind === 'stool'
    || art.catalogId === 'bench'
    || art.catalogId === 'chair'
    || art.catalogId === 'stool'
  ) {
    return t('坐下');
  }
  if (art.propKind && FIXTURE_PROP_KINDS.has(art.propKind)) return t('打开');
  if (isCustomInspectableArtifact(art)) return t('查看');
  return null;
};

/** Nearest grounded artifact within its unified reach (`interactionRadius ?? 2.8m`) for `2.5d` direct key actions. */
export const resolveNearestArtifactTarget = (input: {
  playerPos: { x: number; z: number };
  artifacts: readonly SemanticArtifact[];
  activeHauls: readonly HaulSession[];
}): SemanticArtifact | null => {
  let best: { artifact: SemanticArtifact; score: number } | null = null;
  for (const artifact of input.artifacts) {
    if (artifact.dismantled || artifact.parentKind !== 'chunk_ground' || !artifact.pos) continue;
    const haul = input.activeHauls.find((h) => h.artifactId === artifact.artifactId);
    const x = haul?.x ?? artifact.pos.x;
    const z = haul?.z ?? artifact.pos.z;
    const physics = resolveArtifactPhysics(artifact);
    if (physics.durability <= 0) continue;
    const dist = Math.hypot(x - input.playerPos.x, z - input.playerPos.z);
    // Same gate as validateWorldCommand: `artifact.interactionRadius ?? DEFAULT_REACH_M`.
    if (dist > resolveInteractionRadius(artifact)) continue;
    const score = dist - physics.footprintRadiusM * 0.25;
    if (!best || score < best.score) best = { artifact, score };
  }
  return best?.artifact ?? null;
};

/** Active target artifact: strict crosshair hit in `3d`/`1p`, nearest in `2.5d`, none in `overview`. */
export const resolveActiveTargetArtifact = (input: {
  cameraMode: CameraMode;
  crosshair: CrosshairTarget | null;
  playerPos: { x: number; z: number };
  artifacts: readonly SemanticArtifact[];
  activeHauls: readonly HaulSession[];
}): SemanticArtifact | null => {
  if (input.cameraMode === 'overview') return null;
  if (input.cameraMode === '3d' || input.cameraMode === '1p') {
    return input.crosshair?.kind === 'artifact' ? input.crosshair.artifact : null;
  }
  return resolveNearestArtifactTarget({
    playerPos: input.playerPos,
    artifacts: input.artifacts,
    activeHauls: input.activeHauls,
  });
};

export type HaulKeyDecision =
  | { type: 'finish_haul'; artifactId: string }
  | { type: 'assist_haul'; artifactId: string }
  | { type: 'pickup'; artifactId: string }
  | { type: 'start_haul'; artifactId: string }
  | { type: 'noop' };

export const decideHaulKeyAction = (input: {
  leadingHaulId: string | null;
  target: SemanticArtifact | null;
  activeHauls: readonly HaulSession[];
  peerId: string;
}): HaulKeyDecision => {
  if (input.leadingHaulId) return { type: 'finish_haul', artifactId: input.leadingHaulId };
  const target = input.target;
  if (!target || target.dismantled) return { type: 'noop' };
  const peerHaul = findPeerHaul(input.activeHauls, target.artifactId, input.peerId);
  if (peerHaul) return { type: 'assist_haul', artifactId: target.artifactId };
  if (canPocketArtifact(target)) return { type: 'pickup', artifactId: target.artifactId };
  return { type: 'start_haul', artifactId: target.artifactId };
};

export type DismantleDecision = 'ignore' | 'confirm' | 'dismantle';

export const createDismantleConfirmGuard = (windowMs = DISMANTLE_CONFIRM_MS) => {
  let pendingId: string | null = null;
  let pendingAt = 0;
  let released = false;
  const clear = () => {
    pendingId = null;
    pendingAt = 0;
    released = false;
  };
  return {
    check: (artifact: SemanticArtifact, peerId: string, now = Date.now()): DismantleDecision => {
      if (!isArtifactOwner(artifact, peerId)) return 'ignore';
      const physics = resolveArtifactPhysics(artifact);
      if (physics.massKg < HEAVY_DISMANTLE_KG) {
        clear();
        return 'dismantle';
      }
      const stillPending = pendingId === artifact.artifactId && now - pendingAt <= windowMs;
      if (!stillPending) {
        pendingId = artifact.artifactId;
        pendingAt = now;
        released = false;
        return 'confirm';
      }
      // P1-4：第一次按下后的长按自动重复不算第二次；必须真正松开再按。
      if (!released) return 'confirm';
      clear();
      return 'dismantle';
    },
    /** 按键（或指针）松开后调用，武装下一次确认。 */
    release: () => {
      if (pendingId !== null) released = true;
    },
    pendingId: () => pendingId,
    reset: () => {
      clear();
    },
  };
};
/** Context-aware single-line crosshair prompt for `3d` & `1p` (zero floating button card!). */
export const formatDirectArtifactHint = (input: {
  artifact: SemanticArtifact;
  title: string;
  inventory: ActorInventory;
  activeHauls: readonly HaulSession[];
  peerId: string;
}): string => {
  const { artifact, title, inventory, activeHauls, peerId } = input;
  const physics = resolveArtifactPhysics(artifact);
  const peerHaul = findPeerHaul(activeHauls, artifact.artifactId, peerId);
  if (peerHaul) {
    return t('{0} 搬运中 · [{1} / {2}] 搭把手合搬', title, keyLabel('haul'), keyLabel('pointerSecondary'));
  }
  const heldRepair = findHeldRepairMaterial(inventory);
  if (isArtifactDamaged(artifact) && heldRepair) {
    return t(
      '{0} ({1}/{2}) · [{3}] 修复 · [{4}] 搬运',
      title,
      Math.round(physics.durability),
      Math.round(physics.maxDurability),
      keyLabel('pointerSecondary'),
      keyLabel('haul'),
    );
  }
  const isOwner = isArtifactOwner(artifact, peerId);
  const ownerSuffix = isOwner ? t(' · [{0}] 拆除', keyLabel('dismantle')) : '';
  const actionLabel = getPrimaryActionLabel(artifact, inventory);
  const massKg = Math.round(physics.massKg);
  if (actionLabel) {
    return `${t('{0} ({1}kg) · [{2}] {3} · [{4}] 搬运 · [{5}] 敲击', title, massKg, keyLabel('pointerSecondary'), actionLabel, keyLabel('haul'), keyLabel('pointerPrimary'))}${ownerSuffix}`;
  }
  return `${t('{0} ({1}kg) · [{2}] 搬运 · [{3}] 敲击', title, massKg, keyLabel('haul'), keyLabel('pointerPrimary'))}${ownerSuffix}`;
};

export const isArtifactStageInputElement = (target: EventTarget | null): boolean => {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
};

export type ArtifactStageKeyAction = 'haul' | 'primary' | 'repair' | 'damage' | 'dismantle' | 'hide' | 'close' | 'noop';

export const decideArtifactStageKey = (
  code: string,
  ctx: {
    isTyping: boolean;
    canHaul: boolean;
    canPrimary: boolean;
    canRepair: boolean;
    isOwner: boolean;
    canHide: boolean;
    canDamage?: boolean;
  },
): ArtifactStageKeyAction => {
  if (ctx.isTyping) return 'noop';
  switch (code) {
    case 'KeyG':
      return ctx.canHaul ? 'haul' : 'noop';
    case 'KeyE':
      return ctx.canPrimary ? 'primary' : 'close';
    case 'KeyR':
      return ctx.canRepair ? 'repair' : 'noop';
    case 'KeyK':
      return ctx.canDamage ? 'damage' : 'noop';
    case 'Delete':
    case 'Backspace':
      return ctx.isOwner ? 'dismantle' : 'noop';
    case 'KeyH':
      return ctx.canHide ? 'hide' : 'noop';
    case 'Escape':
      return 'close';
    default:
      return 'noop';
  }
};

export interface HudPanelOpenState {
  panel: string;
  stationModalId: string | null;
  mediaStationId: string | null;
  containerModalId?: string | null;
  inspectedArtifactId: string | null;
  inspectedRelicId: string | null;
  inspectedId: string | null;
  isArchiveMintOpen: boolean;
  isChronicleOpen: boolean;
  isChatSheetOpen: boolean;
  isPoseMenuOpen: boolean;
  isCraftOpen: boolean;
  postcard: unknown;
}

/** True whenever any modal, station panel, drawer, or overlay sheet is intentionally open. */
export const isAnyHudPanelOpen = (s: HudPanelOpenState): boolean =>
  (s.panel !== 'none' && s.panel !== 'debug')
  || !!s.stationModalId
  || !!s.mediaStationId
  || !!s.containerModalId
  || !!s.inspectedArtifactId
  || !!s.inspectedRelicId
  || !!s.inspectedId
  || s.isArchiveMintOpen
  || s.isChronicleOpen
  || s.isChatSheetOpen
  || s.isPoseMenuOpen
  || s.isCraftOpen
  || !!s.postcard;

import { BAKE_BREAD_RECIPE } from '../../packages/core/src/protocol/production';
import { isSmelterFuelItem, isSmelterInputItem } from '../../packages/core/src/protocol/stations';

export const classifySmelterInsert = (
  itemId: string,
  opts?: { altKey?: boolean },
): 'input' | 'fuel' | null => {
  const fuel = isSmelterFuelItem(itemId);
  const input = isSmelterInputItem(itemId);
  if (fuel && !input) return 'fuel';
  if (input && itemId !== 'timber') return 'input';
  if (itemId === 'timber') return opts?.altKey ? 'input' : 'fuel';
  return null;
};

/**
 * What a backpack slot does inside the stove panel: the deterministic bake recipe input (flour),
 * a plain smelter slot insert, or nothing. Smelter-native items keep their existing shortcuts.
 */
export type StationInsertPlan = { type: 'bake' } | { type: 'slot'; slot: 'input' | 'fuel' } | null;

export const planStationInsert = (itemId: string, opts?: { altKey?: boolean }): StationInsertPlan => {
  const slot = classifySmelterInsert(itemId, opts);
  if (slot) return { type: 'slot', slot };
  if (itemId === BAKE_BREAD_RECIPE.input.itemId) return { type: 'bake' };
  return null;
};

export type StationModalKeyAction =
  | { type: 'noop' }
  | { type: 'close' }
  | { type: 'slot'; slotIndex: number }
  | { type: 'collect_output' };

export const decideStationModalKey = (
  code: string,
  ctx: { isTyping: boolean; slotCount?: number },
): StationModalKeyAction => {
  if (ctx.isTyping) return { type: 'noop' };
  if (code === 'Escape' || code === 'KeyE') return { type: 'close' };
  if (code === 'Space' || code === 'Enter' || code === 'KeyF') return { type: 'collect_output' };
  const digit = /^Digit([1-9])$/.exec(code)?.[1];
  if (digit) {
    const idx = Number(digit) - 1;
    const max = ctx.slotCount ?? 8;
    if (idx >= 0 && idx < max) return { type: 'slot', slotIndex: idx };
  }
  return { type: 'noop' };
};

export const decideMediaStationKey = (
  code: string,
  isTyping: boolean,
): 'close' | 'noop' => {
  if (isTyping) return 'noop';
  return code === 'Escape' || code === 'KeyE' ? 'close' : 'noop';
};

export type CarriedArtifactDropDecision =
  | { type: 'not_artifact' }
  | { type: 'clear_orphan'; reason: 'missing' | 'dismantled' | 'already_grounded' }
  | { type: 'place_ground'; artifact: SemanticArtifact; useLegacyForceGround: boolean };

/** Classify a carried `3D` inventory slot for safe placement or zombie-slot recovery. */
export const resolveCarriedArtifactPlacement = (
  slot: ItemSlot | null | undefined,
  artifacts: readonly SemanticArtifact[],
): CarriedArtifactDropDecision => {
  if (!slot || slot.kind !== 'artifact') return { type: 'not_artifact' };
  const art = artifacts.find((a) => a.artifactId === slot.artifactId);
  if (!art) return { type: 'clear_orphan', reason: 'missing' };
  if (art.dismantled) return { type: 'clear_orphan', reason: 'dismantled' };
  if (art.parentKind !== 'actor_inventory') return { type: 'clear_orphan', reason: 'already_grounded' };
  return { type: 'place_ground', artifact: art, useLegacyForceGround: !art.portable };
};

export type DropKeyDecision =
  | { type: 'noop' }
  | { type: 'place_carried_artifact'; slotIndex: number }
  | { type: 'place_relic'; slotIndex: number }
  | { type: 'drop_item'; slotIndex: number; qty: number };

/** Pure `Q` / `Shift+Q` drop-or-place decision when NOT actively leading a haul. */
export const decideDropKeyAction = (input: {
  isLeadingHaul: boolean;
  isDowned: boolean;
  inventory: ActorInventory;
  wholeStack: boolean;
}): DropKeyDecision => {
  if (input.isLeadingHaul || input.isDowned) return { type: 'noop' };
  const idx = input.inventory.heldSlot;
  const slot = input.inventory.slots[idx];
  if (!slot) return { type: 'noop' };
  if (slot.kind === 'artifact') return { type: 'place_carried_artifact', slotIndex: idx };
  if (slot.relic) return { type: 'place_relic', slotIndex: idx };
  return { type: 'drop_item', slotIndex: idx, qty: input.wholeStack ? slot.qty : 1 };
};

export type GlobalKeyEDecision = 'close_craft' | 'finish_haul' | 'open_craft';

/** MC-aligned `E`: close Inventory/Craft, finish active haul, or open Inventory/Craft. */
export const decideGlobalKeyEAction = (input: {
  isCraftOpen: boolean;
  isLeadingHaul: boolean;
}): GlobalKeyEDecision => {
  if (input.isCraftOpen) return 'close_craft';
  if (input.isLeadingHaul) return 'finish_haul';
  return 'open_craft';
};

export type GlobalKeyFDecision = 'noop_hauling' | 'interact' | 'consume_held';

/** `F`: cardinal snap while hauling; interact with nearby/targeted object otherwise, else consume held item. */
export const decideGlobalKeyFAction = (input: {
  isLeadingHaul: boolean;
  hasInteractTarget: boolean;
}): GlobalKeyFDecision => {
  if (input.isLeadingHaul) return 'noop_hauling';
  return input.hasInteractTarget ? 'interact' : 'consume_held';
};
