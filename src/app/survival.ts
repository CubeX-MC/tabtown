import {
  addSlotToInventory,
  consumeItemCount,
  countItemInInventory,
  type ActorInventory,
  type ItemId,
} from '../../packages/core/src/protocol/items';
import {
  craftWorkbenchRecipe,
  insertSmelterSlot,
  settleArtifactStation,
  stationForCatalog,
  takeSmelterSlot,
} from '../../packages/core/src/protocol/stations';
import {
  applyConsume,
  applyDamage,
  computeDecayedVitals,
  defaultVitals,
  validateRevive,
  type ActorVitals,
} from '../../packages/core/src/protocol/vitals';
import { isNearCampfire } from '../../packages/core/src/protocol/smallvilleCatalog';
import type { SemanticArtifact } from '../types/protocol';

export const vitalsFromStore = (s: {
  hp: number;
  hunger: number;
  vitalState: ActorVitals['state'];
  lastVitalSyncAt: number;
  downedReason?: ActorVitals['downedReason'];
}): ActorVitals => ({
  hp: s.hp,
  hunger: s.hunger,
  state: s.vitalState,
  lastVitalSyncAt: s.lastVitalSyncAt,
  ...(s.vitalState === 'downed' && { downedReason: s.downedReason ?? 'hazard' }),
});

export const decaySelf = (
  vitals: ActorVitals,
  now: number,
  motion: { isMoving: boolean; isSprinting: boolean; isCrouching: boolean; isOnline: boolean },
  pos: { x: number; z: number },
  artifacts: readonly SemanticArtifact[],
): ActorVitals => computeDecayedVitals(vitals, now, { ...motion, nearCampfire: isNearCampfire(pos, artifacts) });

export const consumeFromPack = (
  inv: ActorInventory,
  vitals: ActorVitals,
  itemId: string,
  now: number,
): { ok: true; inventory: ActorInventory; vitals: ActorVitals } | { ok: false; error: string } => {
  if (countItemInInventory(inv, itemId as ItemId) < 1) return { ok: false, error: 'missing_item' };
  const used = applyConsume(vitals, itemId, now);
  if (!used.ok) return used;
  const next = consumeItemCount(inv, itemId as ItemId, 1);
  if (!next) return { ok: false, error: 'missing_item' };
  return { ok: true, inventory: next, vitals: used.vitals };
};

export const hurt = (vitals: ActorVitals, damage: number, now: number): ActorVitals =>
  applyDamage(vitals, damage, now, 'combat');

export const stationOf = (artifact: SemanticArtifact, now: number): SemanticArtifact =>
  settleArtifactStation(
    artifact.station ? artifact : { ...artifact, ...(stationForCatalog(artifact.catalogId, now) ? { station: stationForCatalog(artifact.catalogId, now) } : {}) },
    now,
  );

export { craftWorkbenchRecipe, defaultVitals, insertSmelterSlot, takeSmelterSlot, validateRevive, addSlotToInventory };
