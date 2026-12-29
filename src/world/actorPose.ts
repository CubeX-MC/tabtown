import type * as THREE from 'three';
import type { ActorRuntime } from '../state/actors';
import { FRAME_SCALE, HIP_Y } from './avatar';
import { wrapAngle } from './interpolation';

/** 角色的骨架动作：每帧由状态直接算出目标姿态，再平滑过渡过去。 */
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
/** 只影响观感的惯性：转弯时身体内倾，落地时微微一压 */
export interface Gait { heading: number; lean: number; squash: number; isAirborne: boolean }
export const createGait = (): Gait => ({ heading: 0, lean: 0, squash: 0, isAirborne: false });
type Rig = { [K in keyof Limbs]: THREE.Object3D } & { torso: THREE.Object3D };

const STRIDE_RATE = 9;
const RUN_RATE = 13;
const POSE_RATE = 14;
/** 布料比身体慢半拍 */
const CAPE_RATE = 5;
const QUARTER = Math.PI / 2;
/** 椅面与地面的动作按胯高 0.56 米定的，腿更长的身形要多沉下去一些 */
const SINK_M = HIP_Y * FRAME_SCALE - 0.56;

/** 两肘的弯曲，负数为向前 */
const elbows = ({ foreL, foreR }: Rig, left: number, right: number) => {
  foreL.rotation.x = left;
  foreR.rotation.x = right;
};

const legs = ({ legL, legR, shinL, shinR }: Rig, [hipL, hipR, kneeL, kneeR]: readonly [number, number, number, number], spread = 0) => {
  legL.rotation.set(hipL, 0, -spread);
  legR.rotation.set(hipR, 0, spread);
  shinL.rotation.x = kneeL;
  shinR.rotation.x = kneeR;
};
const stride = (rig: Rig, t: number, rate: number, reach: number) => {
  const swing = Math.sin(t * rate);
  legs(rig, [swing * reach, -swing * reach, Math.max(0, -Math.cos(t * rate)) * reach * 1.1, Math.max(0, Math.cos(t * rate)) * reach * 1.1]);
  rig.armL.rotation.set(-swing * reach * 0.7, 0, -0.14);
  rig.armR.rotation.set(swing * reach * 0.7, 0, 0.14);
  elbows(rig, -0.25 - reach * 0.5 + swing * 0.2, -0.25 - reach * 0.5 - swing * 0.2);
  rig.torso.position.y = Math.abs(Math.cos(t * rate)) * 0.07;
};

/** 旧有的动作：说话、思考、招手等，AI 与人共用 */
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
    case 'sit': return seat(rig, -0.02);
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
/** 坐在椅面上：大腿放平、小腿垂下 */
const seat = (rig: Rig, y: number) => {
  legs(rig, [-1.5, -1.5, 1.5, 1.5], 0.05);
  rig.armL.rotation.set(-0.55, 0, -0.08);
  rig.armR.rotation.set(-0.55, 0, 0.08);
  elbows(rig, -0.75, -0.75);
  rig.torso.position.y = y - SINK_M;
};

const strikePose = (actor: ActorRuntime, rig: Rig, t: number) => {
  const { armL, armR, torso } = rig;
  switch (actor.pose) {
    case 'crouch':
      torso.rotation.x = 0.34;
      torso.position.y -= 0.17;
      if (actor.anim !== 'walk') legs(rig, [-0.95, -0.35, 1.15, 0.95]);
      return;
    case 'weakened':
      torso.rotation.x = 0.28;
      torso.position.y -= 0.08;
      return;
    case 'sit': return seat(rig, -0.02);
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

const pose = (actor: ActorRuntime, rig: Rig, t: number, isAirborne: boolean) => {
  const { armL, armR, torso } = rig;
  torso.rotation.set(0, 0, 0);
  if (actor.anim === 'walk') stride(rig, t, actor.pose === 'run' ? RUN_RATE : STRIDE_RATE, actor.pose === 'run' ? 1.05 : actor.pose === 'crouch' ? 0.5 : actor.pose === 'weakened' ? 0.42 : 0.75);
  else {
    legs(rig, [0, 0, 0, 0]);
    armL.rotation.set(0, 0, -0.25);
    armR.rotation.set(0, 0, 0.25);
    elbows(rig, -0.2 + Math.sin(t * 1.6) * 0.04, -0.34 + Math.sin(t * 1.6 + 1) * 0.04);
    torso.position.y = Math.sin(t * 2.2) * 0.018;
  }
  if (actor.pose === 'run') torso.rotation.x = 0.16;
  if (actor.pose === 'none') gesture(actor, rig, t);
  if (isAirborne && isStanding(actor)) {
    legs(rig, [-0.7, 0.25, 0.9, 0.7]);
    armL.rotation.set(-0.35, 0, -1.15);
    armR.rotation.set(-0.35, 0, 1.15);
  }
  strikePose(actor, rig, t);
};

/** 披风跟着动作扬起：跑得越快越平，腾空时展开 */
const billow = (actor: ActorRuntime, isAirborne: boolean, t: number): number => {
  if (isAirborne) return 1.05 + Math.sin(t * 7) * 0.08;
  if (actor.anim === 'walk') return actor.pose === 'run' ? 0.78 + Math.sin(t * 9) * 0.07 : 0.34 + Math.sin(t * 6) * 0.04;
  return actor.pose === 'none' || actor.pose === 'cheer' ? 0.07 + Math.sin(t * 1.1) * 0.025 : 0.02;
};

const joints = (rig: Rig) => [rig.torso, rig.armL, rig.armR, rig.legL, rig.legR, rig.shinL, rig.shinR, rig.foreL, rig.foreR];
const flatten = (rig: Rig): number[] =>
  joints(rig).flatMap((o) => [o.rotation.x, o.rotation.y, o.rotation.z]).concat(rig.torso.position.y);
/** 换动作时不再瞬间跳变 */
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
const sway = (actor: ActorRuntime, gait: Gait, isAirborne: boolean, dt: number) => {
  const turn = wrapAngle(actor.rotY - gait.heading) / Math.max(dt, 1e-3);
  const wanted = actor.anim === 'walk' ? Math.max(-MAX_LEAN, Math.min(MAX_LEAN, -turn * LEAN_PER_TURN)) : 0;
  gait.lean += (wanted - gait.lean) * (1 - Math.exp(-dt * LEAN_RATE));
  gait.squash = gait.isAirborne && !isAirborne ? 1 : gait.squash * Math.exp(-dt * SQUASH_RATE);
  Object.assign(gait, { heading: actor.rotY, isAirborne });
};

/** support 为脚下能站的高度，用来判断是不是腾空 */
export const animateActor = (actor: ActorRuntime, torso: THREE.Object3D, limbs: Limbs, gait: Gait, { t, dt, support }: { t: number; dt: number; support: number }): void => {
  const { armL, armR, legL, legR, shinL, shinR, foreL, foreR, cape } = limbs;
  if (!armL || !armR || !legL || !legR || !shinL || !shinR || !foreL || !foreR || !cape) return;
  const rig: Rig = { torso, armL, armR, legL, legR, shinL, shinR, foreL, foreR, cape };
  const isAirborne = actor.pos.y - support > AIRBORNE_M;
  const before = flatten(rig);
  pose(actor, rig, t, isAirborne);
  sway(actor, gait, isAirborne, dt);
  torso.rotation.z += gait.lean;
  ease(rig, before, dt);
  const crouchScale = actor.pose === 'crouch' ? 0.78 : 1;
  torso.scale.set(
    FRAME_SCALE * (1 + gait.squash * SQUASH_DEPTH * 0.5),
    FRAME_SCALE * crouchScale * (1 - gait.squash * SQUASH_DEPTH),
    FRAME_SCALE * (1 + gait.squash * SQUASH_DEPTH * 0.5),
  );
  cape.rotation.x += (billow(actor, isAirborne, t) - cape.rotation.x) * (1 - Math.exp(-dt * CAPE_RATE));
};

const SPIN_RATE = 9;
/** 转圈由整个人的朝向带动，不参与姿态过渡 */
export const spinOf = (actor: ActorRuntime, t: number): number => (actor.pose === 'spin' ? (t * SPIN_RATE) % (Math.PI * 2) : 0);
