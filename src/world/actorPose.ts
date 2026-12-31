import type * as THREE from 'three';
import type { ActorRuntime } from '../state/actors';
import { FRAME_SCALE, HIP_Y } from './avatar';
import { wrapAngle } from './interpolation';

/** 角色的骨架动作：每帧由实际位移速度 + 姿态直接算出目标姿态，再平滑过渡过去。 */
export interface Limbs {
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  shinL: THREE.Object3D | null;
  shinR: THREE.Object3D | null;
  foreL: THREE.Object3D | null;
  foreR: THREE.Object3D | null;
  cape: THREE.Object3D | null;
}

export interface HaulAnimState {
  isHauling: boolean;
  strain01: number;
}

/** 持久化的步态状态：跨帧追踪真实水平速度、连续步态相位、转弯内倾与落地压缩。 */
export interface Gait {
  heading: number;
  lean: number;
  squash: number;
  isAirborne: boolean;
  prevX: number;
  prevZ: number;
  hasPrev: boolean;
  speed: number;
  walkPhase: number;
  isHauling: boolean;
  haulStrain01: number;
}

export const createGait = (): Gait => ({
  heading: 0,
  lean: 0,
  squash: 0,
  isAirborne: false,
  prevX: 0,
  prevZ: 0,
  hasPrev: false,
  speed: 0,
  walkPhase: 0,
  isHauling: false,
  haulStrain01: 0,
});

type Rig = { [K in keyof Limbs]: THREE.Object3D } & { torso: THREE.Object3D };

const IDLE_SPEED_THRESHOLD = 0.12;
const HAUL_STEP_THRESHOLD = 0.08;
const SPRINT_SPEED_THRESHOLD = 6.5;
const TELEPORT_SNAP_M = 2.5;
const POSE_RATE = 14;
const CAPE_RATE = 5;
const QUARTER = Math.PI / 2;
const SINK_M = HIP_Y * FRAME_SCALE - 0.56;

import { WEAK_HP } from '../../packages/core/src/protocol/vitals';
const isWeakened = (actor: ActorRuntime): boolean =>
  actor.pose === 'weakened' || actor.vitalState === 'weakened' || (actor.hp !== undefined && actor.hp < WEAK_HP) || (actor.hunger !== undefined && actor.hunger <= 0);

/**
 * 每帧从真实世界位移 (dx, dz) / dt 估算水平速度并推进持久化 walkPhase，
 * 确保本地玩家、WebRTC 远端玩家与 AI 智能体在任何输入源下都有稳定流畅的步态。
 */
export const updateGaitMotion = (
  gait: Gait,
  actor: ActorRuntime,
  dtRaw: number,
  haul?: HaulAnimState,
): { speed: number; isMoving: boolean; isSprinting: boolean; walkPhase: number } => {
  const dt = Math.max(0.001, Math.min(0.1, dtRaw));
  if (!gait.hasPrev) {
    gait.prevX = actor.pos.x;
    gait.prevZ = actor.pos.z;
    gait.hasPrev = true;
  }
  const dist = Math.hypot(actor.pos.x - gait.prevX, actor.pos.z - gait.prevZ);
  gait.prevX = actor.pos.x;
  gait.prevZ = actor.pos.z;

  if (dist > TELEPORT_SNAP_M) {
    gait.speed = 0;
  } else {
    const instSpeed = dist / dt;
    const smooth = 1 - Math.exp(-dt * 12);
    gait.speed += (instSpeed - gait.speed) * smooth;
  }

  gait.isHauling = !!haul?.isHauling;
  gait.haulStrain01 = haul?.strain01 ?? 0;

  const movingByAnim = actor.anim === 'walk' && actor.pose !== 'sit' && actor.pose !== 'down' && actor.pose !== 'lie' && actor.pose !== 'belly';
  const threshold = gait.isHauling ? HAUL_STEP_THRESHOLD : IDLE_SPEED_THRESHOLD;
  const isMoving = gait.speed >= threshold || (movingByAnim && gait.speed < 0.01);
  const effectiveSpeed = Math.max(gait.speed, movingByAnim ? 2.6 : 0);
  const isSprinting = actor.pose === 'run' || (isMoving && actor.pose === 'none' && effectiveSpeed >= SPRINT_SPEED_THRESHOLD);

  if (isMoving) {
    const cadence = actor.pose === 'crouch'
      ? Math.max(5.5, effectiveSpeed * 2.6)
      : isWeakened(actor)
        ? Math.max(4.5, effectiveSpeed * 2.0)
        : gait.isHauling
          ? Math.max(5.2, effectiveSpeed * 2.4)
          : isSprinting
            ? Math.max(11.5, effectiveSpeed * 1.9)
            : Math.max(7.2, effectiveSpeed * 2.1);
    gait.walkPhase = (gait.walkPhase + dt * cadence) % (Math.PI * 200);
  }

  return { speed: effectiveSpeed, isMoving, isSprinting, walkPhase: gait.walkPhase };
};

const elbows = ({ foreL, foreR }: Rig, left: number, right: number) => {
  foreL.rotation.x = left;
  foreR.rotation.x = right;
};

const legs = (
  { legL, legR, shinL, shinR }: Rig,
  [hipL, hipR, kneeL, kneeR]: readonly [number, number, number, number],
  spread = 0,
) => {
  legL.rotation.set(hipL, 0, -spread);
  legR.rotation.set(hipR, 0, spread);
  shinL.rotation.x = kneeL;
  shinR.rotation.x = kneeR;
};

const seat = (rig: Rig, y: number) => {
  legs(rig, [-1.45, -1.45, 1.45, 1.45], 0.05);
  rig.armL.rotation.set(-0.55, 0, -0.08);
  rig.armR.rotation.set(-0.55, 0, 0.08);
  elbows(rig, -0.75, -0.75);
  rig.torso.position.y = y - SINK_M;
};

const gesture = (actor: ActorRuntime, rig: Rig, t: number) => {
  const { armL, armR, torso } = rig;
  switch (actor.anim) {
    case 'wave':
      armR.rotation.set(0, 0, 2.5 + Math.sin(t * 9) * 0.3);
      return elbows(rig, -0.15, -0.3);
    case 'talk':
      armL.rotation.set(-0.3 + Math.sin(t * 3.1) * 0.12, 0, -0.2);
      armR.rotation.set(-0.5 + Math.sin(t * 4.3) * 0.18, 0, 0.22);
      return elbows(rig, -0.9 + Math.sin(t * 3.1) * 0.2, -1.2 + Math.sin(t * 4.3) * 0.3);
    case 'think':
      armL.rotation.set(-0.55, 0, 0.35);
      armR.rotation.set(-0.9, 0, -0.3);
      elbows(rig, -1.5, -2.1);
      torso.rotation.z = Math.sin(t * 1.4) * 0.03;
      return;
    case 'beckon':
      armR.rotation.set(-1.3, 0, 0.2);
      elbows(rig, -0.15, -0.7 + Math.sin(t * 7) * 0.6);
      torso.rotation.z = Math.sin(t * 3.5) * 0.04;
      return;
    case 'clap': {
      const gap = Math.abs(Math.sin(t * 9)) * 0.45;
      armL.rotation.set(-1.0, 0, 0.3 - gap);
      armR.rotation.set(-1.0, 0, -0.3 + gap);
      elbows(rig, -0.8, -0.8);
      torso.position.y = Math.abs(Math.sin(t * 4.5)) * 0.08;
      return;
    }
    case 'sit':
      return seat(rig, -0.02);
    case 'inspect':
      legs(rig, [-0.55, 0.25, 0.72, 0.52]);
      armL.rotation.set(-0.78 + Math.sin(t * 4.2) * 0.14, 0, -0.18);
      armR.rotation.set(-1.12 - Math.sin(t * 4.2) * 0.18, 0, 0.16);
      elbows(rig, -0.75 + Math.sin(t * 4.2) * 0.15, -0.82 - Math.sin(t * 4.2) * 0.18);
      torso.position.y = -0.12 - SINK_M * 0.2 + Math.sin(t * 4.2) * 0.015;
      torso.rotation.x = 0.22;
      return;
    default:
  }
};

const strikePose = (actor: ActorRuntime, rig: Rig, t: number, isMoving: boolean) => {
  const { armL, armR, torso } = rig;
  switch (actor.pose) {
    case 'crouch':
      torso.rotation.x = 0.32;
      torso.position.y -= 0.16;
      if (!isMoving) legs(rig, [-0.85, -0.35, 1.05, 0.85]);
      return;
    case 'weakened':
      torso.rotation.x = 0.28;
      torso.position.y -= 0.08;
      if (!isMoving) {
        armL.rotation.set(0.18, 0, -0.12);
        armR.rotation.set(0.18, 0, 0.12);
        elbows(rig, -0.1, -0.1);
      }
      return;
    case 'sit':
      return seat(rig, -0.02);
    case 'lounge':
      legs(rig, [-1.35, -1.35, 0.5, 0.5], 0.16);
      armL.rotation.set(0.65, 0, -0.35);
      armR.rotation.set(0.65, 0, 0.35);
      elbows(rig, -0.1, -0.1);
      torso.position.y = -0.4 - SINK_M;
      torso.rotation.x = -0.16;
      return;
    case 'lie':
      legs(rig, [0, -0.5, 0, 0.9]);
      armL.rotation.set(-2.7, 0, -0.55);
      armR.rotation.set(-2.7, 0, 0.55);
      elbows(rig, -1.4, -1.4);
      torso.rotation.x = -QUARTER;
      torso.position.y = 0.24 + Math.sin(t * 1.6) * 0.012;
      return;
    case 'belly':
      legs(rig, [0, 0, 0.7 + Math.sin(t * 2.2) * 0.5, 0.7 - Math.sin(t * 2.2) * 0.5]);
      armL.rotation.set(-2.5, 0, 0.35);
      armR.rotation.set(-2.5, 0, -0.35);
      elbows(rig, -1, -1);
      torso.rotation.x = QUARTER;
      torso.position.y = 0.24;
      return;
    case 'spin':
      armL.rotation.set(0, 0, -1.5);
      armR.rotation.set(0, 0, 1.5);
      legs(rig, [0, -0.7, 0, 1.2]);
      return;
    case 'dance': {
      const beat = t * 7;
      armL.rotation.set(-1.2 + Math.sin(beat) * 0.9, 0, -0.7);
      armR.rotation.set(-1.2 - Math.sin(beat) * 0.9, 0, 0.7);
      legs(rig, [Math.max(0, Math.sin(beat)) * -0.7, Math.max(0, -Math.sin(beat)) * -0.7, Math.max(0, Math.sin(beat)) * 1.1, Math.max(0, -Math.sin(beat)) * 1.1]);
      torso.rotation.z = Math.sin(beat) * 0.13;
      torso.position.y = Math.abs(Math.sin(beat)) * 0.08;
      return;
    }
    case 'bow':
      torso.rotation.x = 0.75;
      torso.position.y = -0.02;
      legs(rig, [-0.75, -0.75, 0, 0]);
      armL.rotation.set(0.5, 0, -0.3);
      armR.rotation.set(-0.8, 0, -0.5);
      elbows(rig, 0, -1.5);
      return;
    case 'cheer':
      armL.rotation.set(0, 0, -2.5 - Math.sin(t * 10) * 0.25);
      armR.rotation.set(0, 0, 2.5 + Math.sin(t * 10) * 0.25);
      torso.position.y = Math.abs(Math.sin(t * 6)) * 0.22;
      return;
    case 'swing':
      armR.rotation.set(-1.75, 0, -0.25);
      elbows(rig, -1.6, -0.1);
      torso.rotation.y = 0.35;
      return;
    case 'down':
      torso.rotation.x = -Math.PI / 2;
      torso.position.y = 0.22;
      legs(rig, [-0.25, 0.1, 0.4, 0]);
      armL.rotation.set(0, 0, -1.3);
      armR.rotation.set(0, 0, 1.3);
      return;
    default:
  }
};

const AIRBORNE_M = 0.08;
const isStanding = (actor: ActorRuntime) => actor.pose === 'none' || actor.pose === 'run';

const applyLocomotion = (
  actor: ActorRuntime,
  rig: Rig,
  gait: Gait,
  motion: ReturnType<typeof updateGaitMotion>,
  t: number,
) => {
  const { armL, armR, torso } = rig;
  const s = Math.sin(motion.walkPhase);
  const c = Math.cos(motion.walkPhase);
  const weak = isWeakened(actor);

  torso.rotation.set(0, 0, 0);

  if (gait.isHauling) {
    // Cooperative haul: both arms grip forward/outward; legs step when sliding or brace when straining.
    const straining = gait.haulStrain01 >= 0.85;
    const wobble = straining ? Math.sin(t * 16) * 0.04 : 0;
    const legReach = motion.isMoving ? 0.42 : 0;
    if (motion.isMoving) {
      legs(rig, [s * legReach, -s * legReach, Math.max(0, -c) * 0.55, Math.max(0, c) * 0.55]);
      torso.position.y = Math.abs(s) * 0.04;
    } else {
      legs(rig, [-0.45, 0.35, 0.55, 0.2]);
      torso.position.y = -0.05;
    }
    armL.rotation.set(-1.25 + wobble, 0.15, -0.22);
    armR.rotation.set(-1.25 - wobble, -0.15, 0.22);
    elbows(rig, -0.55, -0.55);
    torso.rotation.x = straining ? 0.32 + Math.abs(wobble) : 0.2;
    torso.rotation.z = wobble;
    return;
  }

  if (motion.isMoving) {
    if (actor.pose === 'crouch') {
      // Crouch-walk: shorter stealthy step ±0.32 rad & braced arms
      legs(rig, [s * 0.32 - 0.28, -s * 0.32 - 0.28, 0.65 + Math.max(0, -c) * 0.32, 0.65 + Math.max(0, c) * 0.32]);
      armL.rotation.set(-s * 0.24 - 0.2, 0, -0.18);
      armR.rotation.set(s * 0.24 - 0.2, 0, 0.18);
      elbows(rig, -0.65, -0.65);
      torso.position.y = Math.abs(s) * 0.025;
      torso.rotation.y = s * 0.04;
    } else if (weak) {
      // Weakened: slower heavy asymmetric limp & drooping arms
      const limp = s > 0 ? s * 0.42 : s * 0.24;
      legs(rig, [limp, -s * 0.3, Math.max(0, -c) * 0.45, Math.max(0, c) * 0.3]);
      armL.rotation.set(-s * 0.18 + 0.15, 0, -0.1);
      armR.rotation.set(s * 0.14 + 0.15, 0, 0.1);
      elbows(rig, -0.15, -0.15);
      torso.position.y = Math.abs(s) * 0.03;
      torso.rotation.z = 0.06 + s * 0.05;
    } else if (motion.isSprinting) {
      // Sprint: fast wide stride ±0.85 rad legs, ±0.72 rad arms, forward lean ~0.16 rad
      legs(rig, [s * 0.85, -s * 0.85, Math.max(0, -c) * 1.0, Math.max(0, c) * 1.0]);
      armL.rotation.set(-s * 0.72, 0, -0.16);
      armR.rotation.set(s * 0.72, 0, 0.16);
      elbows(rig, -0.65 + s * 0.2, -0.65 - s * 0.2);
      torso.position.y = Math.abs(s) * 0.075;
      torso.rotation.x = 0.16;
      torso.rotation.y = -s * 0.09;
    } else {
      // Normal Walk: crisp ±0.55 rad legs, ±0.42 rad arms, vertical bounce 0.05m, hip counter-twist
      legs(rig, [s * 0.55, -s * 0.55, Math.max(0, -c) * 0.65, Math.max(0, c) * 0.65]);
      armL.rotation.set(-s * 0.42, 0, -0.14);
      armR.rotation.set(s * 0.42, 0, 0.14);
      elbows(rig, -0.3 + s * 0.16, -0.3 - s * 0.16);
      torso.position.y = Math.abs(s) * 0.05;
      torso.rotation.y = -s * 0.06;
    }
  } else {
    // Idle: smooth neutral with subtle breathing torso bob (~0.015m)
    legs(rig, [0, 0, 0, 0]);
    armL.rotation.set(0, 0, -0.22);
    armR.rotation.set(0, 0, 0.22);
    elbows(rig, -0.18 + Math.sin(t * 1.6) * 0.04, -0.26 + Math.sin(t * 1.6 + 1) * 0.04);
    torso.position.y = Math.sin(t * 2.1) * 0.015;
  }
};

const billow = (actor: ActorRuntime, gait: Gait, motion: ReturnType<typeof updateGaitMotion>, isAirborne: boolean, t: number): number => {
  if (isAirborne) return 1.05 + Math.sin(t * 7) * 0.08;
  if (motion.isMoving) {
    return motion.isSprinting ? 0.78 + Math.sin(motion.walkPhase) * 0.07 : 0.34 + Math.sin(motion.walkPhase) * 0.04;
  }
  if (gait.isHauling) return 0.14 + Math.sin(t * 4) * 0.03;
  return actor.pose === 'none' || actor.pose === 'cheer' ? 0.07 + Math.sin(t * 1.1) * 0.025 : 0.02;
};

const joints = (rig: Rig) => [rig.torso, rig.armL, rig.armR, rig.legL, rig.legR, rig.shinL, rig.shinR, rig.foreL, rig.foreR];
const flatten = (rig: Rig): number[] =>
  joints(rig).flatMap((o) => [o.rotation.x, o.rotation.y, o.rotation.z]).concat(rig.torso.position.y);

const ease = (rig: Rig, before: readonly number[], dt: number) => {
  const k = 1 - Math.exp(-dt * POSE_RATE);
  const mix = (from: number, to: number) => from + (to - from) * k;
  joints(rig).forEach((o, i) => {
    o.rotation.set(mix(before[i * 3]!, o.rotation.x), mix(before[i * 3 + 1]!, o.rotation.y), mix(before[i * 3 + 2]!, o.rotation.z));
  });
  rig.torso.position.y = mix(before.at(-1)!, rig.torso.position.y);
};

const LEAN_PER_TURN = 0.045;
const MAX_LEAN = 0.2;
const LEAN_RATE = 9;
const SQUASH_RATE = 9;
const SQUASH_DEPTH = 0.13;

const sway = (actor: ActorRuntime, gait: Gait, isMoving: boolean, isAirborne: boolean, dt: number) => {
  const turn = wrapAngle(actor.rotY - gait.heading) / Math.max(dt, 1e-3);
  const wanted = isMoving ? Math.max(-MAX_LEAN, Math.min(MAX_LEAN, -turn * LEAN_PER_TURN)) : 0;
  gait.lean += (wanted - gait.lean) * (1 - Math.exp(-dt * LEAN_RATE));
  gait.squash = gait.isAirborne && !isAirborne ? 1 : gait.squash * Math.exp(-dt * SQUASH_RATE);
  Object.assign(gait, { heading: actor.rotY, isAirborne });
};

/** support 为脚下能站的高度，用来判断是不是腾空 */
export const animateActor = (
  actor: ActorRuntime,
  torso: THREE.Object3D,
  limbs: Limbs,
  gait: Gait,
  { t, dt, support, haul }: { t: number; dt: number; support: number; haul?: HaulAnimState },
): void => {
  const { armL, armR, legL, legR, shinL, shinR, foreL, foreR, cape } = limbs;
  if (!armL || !armR || !legL || !legR || !shinL || !shinR || !foreL || !foreR || !cape) return;
  const rig: Rig = { torso, armL, armR, legL, legR, shinL, shinR, foreL, foreR, cape };
  const isAirborne = actor.pos.y - support > AIRBORNE_M;
  const motion = updateGaitMotion(gait, actor, dt, haul);
  const before = flatten(rig);

  applyLocomotion(actor, rig, gait, motion, t);
  if (actor.pose === 'none' && !gait.isHauling && !motion.isMoving) gesture(actor, rig, t);
  else if (actor.pose === 'none' && actor.anim === 'wave' && !gait.isHauling) gesture(actor, rig, t);
  if (isAirborne && isStanding(actor) && !gait.isHauling) {
    legs(rig, [-0.7, 0.25, 0.9, 0.7]);
    armL.rotation.set(-0.35, 0, -1.15);
    armR.rotation.set(-0.35, 0, 1.15);
  }
  if (!gait.isHauling) strikePose(actor, rig, t, motion.isMoving);

  sway(actor, gait, motion.isMoving, isAirborne, dt);
  torso.rotation.z += gait.lean;
  ease(rig, before, dt);
  const crouchScale = actor.pose === 'crouch' ? 0.78 : 1;
  torso.scale.set(
    FRAME_SCALE * (1 + gait.squash * SQUASH_DEPTH * 0.5),
    FRAME_SCALE * crouchScale * (1 - gait.squash * SQUASH_DEPTH),
    FRAME_SCALE * (1 + gait.squash * SQUASH_DEPTH * 0.5),
  );
  cape.rotation.x += (billow(actor, gait, motion, isAirborne, t) - cape.rotation.x) * (1 - Math.exp(-dt * CAPE_RATE));
};

const SPIN_RATE = 9;
export const spinOf = (actor: ActorRuntime, t: number): number => (actor.pose === 'spin' ? (t * SPIN_RATE) % (Math.PI * 2) : 0);
