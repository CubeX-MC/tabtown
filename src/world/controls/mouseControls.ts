import { ITEM_SPECS, type ActorInventory } from '../../../packages/core/src/protocol/items';
import { isFavoriteFood, yieldReady } from '../../../packages/core/src/protocol/ecology';
import { evaluateCropStage } from '../../../packages/core/src/protocol/farming';
import type { HaulSession } from '../../app/haulRuntime';
import { isFountainArtifact, isLampArtifact, isPianoArtifact } from '../../../packages/core/src/protocol/commands';
import type { CrosshairTarget } from '../crosshairTarget';
import {
  findHeldRepairMaterial,
  findPeerHaul,
  isArtifactDamaged,
  isCustomInspectableArtifact,
  isPortalArtifact,
  type RepairMaterialId,
} from '../directActions';

export type McLmbAction =
  | { type: 'noop_hauling' }
  | { type: 'damage_artifact'; artifactId: string }
  | { type: 'gather_node'; nodeId: string }
  | { type: 'hunt_animal'; animalId: string }
  | { type: 'damage_container'; containerId: string }
  | { type: 'strike_actor'; actorId: string }
  | { type: 'pickup_ground'; groundItemId: string }
  | { type: 'swing_air' };

export type McRmbAction =
  | { type: 'finish_haul'; artifactId: string }
  | { type: 'rise_seat' }
  | { type: 'assist_haul'; artifactId: string }
  | { type: 'repair_artifact'; artifactId: string; itemId: RepairMaterialId }
  | { type: 'gramophone'; artifactId: string }
  | { type: 'sit' }
  | { type: 'toggle_lamp'; artifactId: string }
  | { type: 'wish_fountain'; artifactId: string }
  | { type: 'play_piano'; artifactId: string }
  | { type: 'open_archive_desk' }
  | { type: 'open_portal'; artifactId: string }
  | { type: 'open_media_station'; artifactId: string }
  | { type: 'open_station'; artifactId: string }
  | { type: 'inspect_artifact'; artifactId: string }
  | { type: 'pickup_relic'; artifactId: string }
  | { type: 'harvest_crop'; plotId: string }
  | { type: 'water_crop'; plotId: string }
  | { type: 'feed_animal'; animalId: string; itemId: string }
  | { type: 'collect_animal'; animalId: string }
  | { type: 'revive_actor'; actorId: string }
  | { type: 'inspect_actor'; actorId: string }
  | { type: 'open_container'; containerId: string }
  | { type: 'pickup_ground'; groundItemId?: string }
  | { type: 'consume_held' }
  | { type: 'open_held_relic'; relicId: string }
  | { type: 'place_held_relic'; slotIndex: number; x: number; z: number }
  | { type: 'place_held_artifact'; slotIndex: number; x: number; z: number }
  | { type: 'fallback_interact' }
  | { type: 'noop' };

/**
 * Pure decision function for MC Left-Click (Attack / Strike / Gather).
 * Haul safety: when leading a haul, LMB never strikes or damages anything.
 */
export const decideMcLmbAction = (input: {
  leadingHaulId: string | null;
  target: CrosshairTarget | null;
}): McLmbAction => {
  if (input.leadingHaulId) return { type: 'noop_hauling' };
  const target = input.target;
  if (!target) return { type: 'swing_air' };
  switch (target.kind) {
    case 'artifact':
      return { type: 'damage_artifact', artifactId: target.id };
    case 'node':
      return { type: 'gather_node', nodeId: target.id };
    case 'animal':
      return { type: 'hunt_animal', animalId: target.id };
    case 'container':
      return { type: 'damage_container', containerId: target.id };
    case 'actor':
      return { type: 'strike_actor', actorId: target.id };
    case 'ground_item':
      return { type: 'pickup_ground', groundItemId: target.id };
    default:
      return { type: 'swing_air' };
  }
};

/**
 * Pure decision function for MC Right-Click (Interact / Use / Repair / Assist Haul / Inspect Custom Artifact / Eat / Drop Haul).
 * Structural buildings and plain fences/planters stay RMB-silent unless damaged + holding repair material.
 */
export const decideMcRmbAction = (input: {
  leadingHaulId: string | null;
  isSeated: boolean;
  target: CrosshairTarget | null;
  inventory: ActorInventory;
  hp: number;
  hunger: number;
  hasNearby: boolean;
  groundHit?: { x: number; z: number } | null;
  playerPos: { x: number; z: number };
  activeHauls?: readonly HaulSession[];
  peerId?: string;
  now?: number;
}): McRmbAction => {
  if (input.leadingHaulId) return { type: 'finish_haul', artifactId: input.leadingHaulId };
  if (input.isSeated) return { type: 'rise_seat' };

  const now = input.now ?? Date.now();
  const held = input.inventory.slots[input.inventory.heldSlot];
  const heldItemId = held?.kind === 'item' ? held.itemId : undefined;
  const target = input.target;

  const targetAction = resolveTargetAction(target, input.inventory, heldItemId, now, input);
  // P1-5：目标没有可执行动作（如普通建筑/栅栏、还没产出的动物）时，
  // 继续尝试吃食物、读书或放置手持物，而不是直接吞掉右键。
  if (targetAction) return targetAction;

  // Empty/non-interactive aim: consume food/medicine, read held book/floppy, or place held relic / carried 3D artifact on clear ground
  if (held?.kind === 'artifact' && input.groundHit) {
    const dist = Math.hypot(input.groundHit.x - input.playerPos.x, input.groundHit.z - input.playerPos.z);
    if (dist <= 4.0) {
      return { type: 'place_held_artifact', slotIndex: input.inventory.heldSlot, x: input.groundHit.x, z: input.groundHit.z };
    }
  }
  if (held?.kind === 'item') {
    const spec = ITEM_SPECS[held.itemId];
    if ((spec.foodValue !== undefined || spec.healValue !== undefined) && (input.hunger < 100 || input.hp < 100)) {
      return { type: 'consume_held' };
    }
    if ((held.itemId === 'book_relic' || held.itemId === 'floppy_relic') && held.relic) {
      return { type: 'open_held_relic', relicId: held.relic.id };
    }
    if (held.relic && input.groundHit) {
      const dist = Math.hypot(input.groundHit.x - input.playerPos.x, input.groundHit.z - input.playerPos.z);
      if (dist <= 4.0) {
        return { type: 'place_held_relic', slotIndex: input.inventory.heldSlot, x: input.groundHit.x, z: input.groundHit.z };
      }
    }
  }

  return input.hasNearby ? { type: 'fallback_interact' } : { type: 'noop' };
};

const resolveTargetAction = (
  target: CrosshairTarget | null,
  inventory: ActorInventory,
  heldItemId: string | undefined,
  now: number,
  input: { activeHauls?: readonly HaulSession[]; peerId?: string },
): McRmbAction | null => {
  if (!target) return null;
  switch (target.kind) {
    case 'artifact': {
      const a = target.artifact;
      if (input.activeHauls && input.peerId && findPeerHaul(input.activeHauls, a.artifactId, input.peerId)) {
        return { type: 'assist_haul', artifactId: a.artifactId };
      }
      const repairMat = findHeldRepairMaterial(inventory);
      if (isArtifactDamaged(a) && repairMat) {
        return { type: 'repair_artifact', artifactId: a.artifactId, itemId: repairMat };
      }
      if (a.station?.kind === 'gramophone' || a.catalogId === 'gramophone') {
        return { type: 'gramophone', artifactId: a.artifactId };
      }
      if (a.station?.kind === 'archive_desk' || a.catalogId === 'archive_desk') {
        return { type: 'open_archive_desk' };
      }
      if (isPortalArtifact(a)) {
        return { type: 'open_portal', artifactId: a.artifactId };
      }
      if (a.station?.kind === 'lectern' || a.station?.kind === 'bookshelf' || a.catalogId === 'lectern' || a.catalogId === 'bookshelf') {
        return { type: 'open_media_station', artifactId: a.artifactId };
      }
      if (a.station?.kind === 'smelter' || a.station?.kind === 'workbench' || a.catalogId === 'cooking_stove' || a.catalogId === 'craft_workbench') {
        return { type: 'open_station', artifactId: a.artifactId };
      }
      if (a.relic) return { type: 'pickup_relic', artifactId: a.artifactId };
      if (isLampArtifact(a)) return { type: 'toggle_lamp', artifactId: a.artifactId };
      if (isFountainArtifact(a)) return { type: 'wish_fountain', artifactId: a.artifactId };
      if (isPianoArtifact(a)) return { type: 'play_piano', artifactId: a.artifactId };
      if (a.propKind === 'bench' || a.propKind === 'chair' || a.catalogId === 'bench' || a.catalogId === 'chair' || a.catalogId === 'stool') {
        return { type: 'sit' };
      }
      if (isCustomInspectableArtifact(a)) {
        return { type: 'inspect_artifact', artifactId: a.artifactId };
      }
      return null;
    }
    case 'crop':
      return evaluateCropStage(target.crop, now).isRipe
        ? { type: 'harvest_crop', plotId: target.id }
        : { type: 'water_crop', plotId: target.id };
    case 'animal':
      if (heldItemId && isFavoriteFood(target.animal.species, heldItemId)) {
        return { type: 'feed_animal', animalId: target.id, itemId: heldItemId };
      }
      if (yieldReady(target.animal, now)) {
        return { type: 'collect_animal', animalId: target.id };
      }
      return null;
    case 'actor':
      return target.isDowned
        ? { type: 'revive_actor', actorId: target.id }
        : { type: 'inspect_actor', actorId: target.id };
    case 'container':
      return { type: 'open_container', containerId: target.id };
    case 'ground_item':
      return { type: 'pickup_ground', groundItemId: target.id };
    default:
      return null;
  }
};
