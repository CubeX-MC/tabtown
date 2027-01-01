import { ITEM_SPECS, isItemId, type ItemId } from './items.js';
import { REACH } from './reach.js';

/**
 * Survival vitals. Hunger, starvation, and regen are derived from timestamps
 * so the wire only carries discrete transitions. Zero DOM.
 */

export type VitalState = 'healthy' | 'weakened' | 'downed';
export type DownedReason = 'starvation' | 'combat' | 'hazard';
export type MovementPosture = 'stand' | 'sprint' | 'crouch' | 'weakened' | 'downed';

export interface ActorVitals {
  hp: number;
  hunger: number;
  state: VitalState;
  lastVitalSyncAt: number;
  downedAt?: number;
  downedReason?: DownedReason;
}

export interface VitalMotion {
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  isOnline: boolean;
  nearCampfire?: boolean;
}

export interface MovementIntent {
  sprint: boolean;
  crouch: boolean;
}

export interface MovementModifiers {
  speedMultiplier: number;
  canMove: boolean;
  canSprint: boolean;
  posture: MovementPosture;
  noiseRadius: number;
}

export const MAX_HP = 100;
export const MAX_HUNGER = 100;
export const SPRINT_LOCK = 30;
export const WEAK_HP = 20;
export const REVIVE_RANGE_M = REACH.revive;
export const REVIVE_RANGE_SLACK_M = REACH.revive;
import { DISTRESS_CALL_RADIUS_M } from './salience.js';

export const DISTRESS_RANGE_M = DISTRESS_CALL_RADIUS_M;
export const DISTRESS_COOLDOWN_MS = 6_000;

const HUNGER_IDLE = 1.8;
const HUNGER_WALK = 2.6;
const HUNGER_SPRINT = 5.5;
const HUNGER_CROUCH = 2.0;
const HP_REGEN = 1.5;
const HP_REGEN_CAMPFIRE = 4;
const STARVE_HP = 3;

const clamp = (n: number, max: number): number => Math.max(0, Math.min(max, n));

export const defaultVitals = (nowMs = 0): ActorVitals => ({
  hp: MAX_HP,
  hunger: MAX_HUNGER,
  state: 'healthy',
  lastVitalSyncAt: nowMs,
});

export const deriveVitalState = (hp: number, hunger: number): VitalState => {
  if (hp <= 0) return 'downed';
  if (hp < WEAK_HP || hunger <= 0) return 'weakened';
  return 'healthy';
};

const hungerRate = (motion: VitalMotion): number => {
  if (motion.isSprinting) return HUNGER_SPRINT;
  if (motion.isCrouching) return HUNGER_CROUCH;
  if (motion.isMoving) return HUNGER_WALK;
  return HUNGER_IDLE;
};

const withState = (vitals: ActorVitals, hp: number, hunger: number, nowMs: number, reason?: DownedReason): ActorVitals => {
  const nextHp = clamp(hp, MAX_HP);
  const nextHunger = clamp(hunger, MAX_HUNGER);
  const state = deriveVitalState(nextHp, nextHunger);
  const next: ActorVitals = {
    hp: nextHp,
    hunger: nextHunger,
    state,
    lastVitalSyncAt: nowMs,
  };
  if (state === 'downed') {
    next.downedAt = vitals.downedAt ?? nowMs;
    next.downedReason = vitals.downedReason ?? reason ?? 'hazard';
  }
  return next;
};

/**
 * Deterministic online decay. Offline actors and downed actors freeze.
 * A downed actor stays downed: this function never restores HP from zero.
 */
export const computeDecayedVitals = (vitals: ActorVitals, nowMs: number, motion: VitalMotion): ActorVitals => {
  if (!motion.isOnline || vitals.state === 'downed' || vitals.hp <= 0) {
    if (vitals.hp <= 0 && vitals.state !== 'downed') {
      return withState(vitals, 0, vitals.hunger, vitals.lastVitalSyncAt, vitals.downedReason ?? 'hazard');
    }
    return vitals;
  }
  const elapsedMs = Math.max(0, nowMs - vitals.lastVitalSyncAt);
  if (elapsedMs < 1) return { ...vitals, lastVitalSyncAt: nowMs };

  let hp = vitals.hp;
  let hunger = vitals.hunger;
  let leftMin = elapsedMs / 60_000;
  const rate = hungerRate(motion);
  const regen = motion.nearCampfire ? HP_REGEN_CAMPFIRE : HP_REGEN;

  // Drain until hunger crosses the regen floor, empty, or time runs out.
  while (leftMin > 1e-9 && hp > 0) {
    if (hunger > 0) {
      const floor = hunger > 75 ? 75 : 0;
      const minsToFloor = (hunger - floor) / rate;
      const step = Math.min(leftMin, minsToFloor);
      hunger -= rate * step;
      if (hunger >= 75 && hp < MAX_HP) hp = Math.min(MAX_HP, hp + regen * step);
      leftMin -= step;
      if (hunger <= floor + 1e-9) hunger = floor;
      continue;
    }
    hp -= STARVE_HP * leftMin;
    leftMin = 0;
  }

  if (hp <= 0) return withState(vitals, 0, 0, nowMs, 'starvation');
  return withState(vitals, hp, hunger, nowMs);
};

export const computeMovementModifiers = (vitals: ActorVitals, intent: MovementIntent): MovementModifiers => {
  if (vitals.state === 'downed' || vitals.hp <= 0) {
    return { speedMultiplier: 0, canMove: false, canSprint: false, posture: 'downed', noiseRadius: 0 };
  }
  const canSprint = vitals.hp >= SPRINT_LOCK && vitals.hunger >= SPRINT_LOCK && !intent.crouch;
  const weakened = vitals.hp < WEAK_HP || vitals.hunger <= 0;
  if (intent.crouch) {
    return {
      speedMultiplier: weakened ? 0.35 : 0.45,
      canMove: true,
      canSprint: false,
      posture: 'crouch',
      noiseRadius: 3.5,
    };
  }
  if (intent.sprint && canSprint) {
    return { speedMultiplier: 1.45, canMove: true, canSprint: true, posture: 'sprint', noiseRadius: 14 };
  }
  if (weakened) {
    return { speedMultiplier: 0.65, canMove: true, canSprint: false, posture: 'weakened', noiseRadius: 8 };
  }
  return { speedMultiplier: 1, canMove: true, canSprint, posture: 'stand', noiseRadius: 8 };
};

export const canReviveItem = (itemId: unknown): itemId is ItemId =>
  isItemId(itemId) && ITEM_SPECS[itemId].canRevive === true;

export interface ReviveActor {
  id: string;
  vitals: ActorVitals;
  pos: { x: number; z: number };
}

export const validateRevive = (
  rescuer: ReviveActor,
  target: ReviveActor,
  itemId: string,
): { ok: true; next: ActorVitals } | { ok: false; error: string } => {
  if (rescuer.id === target.id) return { ok: false, error: 'self_revive' };
  if (rescuer.vitals.state === 'downed' || rescuer.vitals.hp <= 0) return { ok: false, error: 'rescuer_downed' };
  if (target.vitals.state !== 'downed' && target.vitals.hp > 0) return { ok: false, error: 'target_not_downed' };
  const dist = Math.hypot(rescuer.pos.x - target.pos.x, rescuer.pos.z - target.pos.z);
  if (dist > REVIVE_RANGE_M) return { ok: false, error: 'too_far' };
  if (!canReviveItem(itemId)) return { ok: false, error: 'invalid_revive_item' };
  const hungerFloor = itemId === 'bandage' ? 20 : 35;
  const hp = itemId === 'bandage' ? 40 : 25;
  return {
    ok: true,
    next: {
      hp,
      hunger: Math.max(target.vitals.hunger, hungerFloor),
      state: 'healthy',
      lastVitalSyncAt: target.vitals.lastVitalSyncAt,
    },
  };
};

export const applyConsume = (
  vitals: ActorVitals,
  itemId: string,
  nowMs: number,
): { ok: true; vitals: ActorVitals } | { ok: false; error: string } => {
  if (vitals.state === 'downed' || vitals.hp <= 0) return { ok: false, error: 'downed' };
  if (!isItemId(itemId)) return { ok: false, error: 'invalid_item' };
  const spec = ITEM_SPECS[itemId];
  if (spec.foodValue === undefined && spec.healValue === undefined) return { ok: false, error: 'not_consumable' };
  const hunger = clamp(vitals.hunger + (spec.foodValue ?? 0), MAX_HUNGER);
  const hp = clamp(vitals.hp + (spec.healValue ?? 0), MAX_HP);
  if (hp <= 0) return { ok: true, vitals: withState(vitals, 0, hunger, nowMs, 'hazard') };
  return { ok: true, vitals: withState({ ...vitals, downedAt: undefined, downedReason: undefined }, hp, hunger, nowMs) };
};

export const applyDamage = (vitals: ActorVitals, damage: number, nowMs: number, reason: DownedReason = 'combat'): ActorVitals => {
  if (vitals.state === 'downed' || vitals.hp <= 0) return vitals;
  const hp = vitals.hp - Math.max(0, damage);
  if (hp <= 0) return withState(vitals, 0, vitals.hunger, nowMs, reason);
  return withState(vitals, hp, vitals.hunger, nowMs);
};

export const isActorVitals = (v: unknown): v is ActorVitals => {
  const a = v as Partial<ActorVitals> | null;
  return !!a && typeof a.hp === 'number' && a.hp >= 0 && a.hp <= MAX_HP &&
    typeof a.hunger === 'number' && a.hunger >= 0 && a.hunger <= MAX_HUNGER &&
    (a.state === 'healthy' || a.state === 'weakened' || a.state === 'downed') &&
    typeof a.lastVitalSyncAt === 'number' && Number.isFinite(a.lastVitalSyncAt);
};
