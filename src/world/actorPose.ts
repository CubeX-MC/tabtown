import type * as THREE from 'three';
import type { ActorRuntime } from '../state/actors';

/** 角色的骨架动作：每帧由状态直接算出目标姿态，再平滑过渡过去。 */
export interface Limbs {
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  shinL: THREE.Object3D | null;
  shinR: THREE.Object3D | null;
}
type Rig = { [K in keyof Limbs]: THREE.Object3D } & { torso: THREE.Object3D };

const STRIDE_RATE = 9;
const RUN_RATE = 13;
const POSE_RATE = 14;
const QUARTER = Math.PI / 2;

const legs = ({ legL, legR, shinL, shinR }: Rig, [hipL, hipR, kneeL, kneeR]: readonly [number, number, number, number], spread = 0) => {
  legL.rotation.set(hipL, 0, -spread);
  legR.rotation.set(hipR, 0, spread);
  shinL.rotation.x = kneeL;
  shinR.rotation.x = kneeR;
};
const stride = (rig: Rig, t: number, rate: number, reach: number) => {
  const swing = Math.sin(t * rate);
  legs(rig, [swing * reach, -swing * reach, Math.max(0, -Math.cos(t * rate)) * reach * 1.1, Math.max(0, Math.cos(t * rate)) * reach * 1.1]);
  rig.armL.rotation.set(-swing * reach * 0.85, 0, -0.18);
  rig.armR.rotation.set(swing * reach * 0.85, 0, 0.18);
  rig.torso.position.y = Math.abs(Math.cos(t * rate)) * 0.07;
};

/** 旧有的动作：说话、思考、招手等，AI 与人共用 */
const gesture = (actor: ActorRuntime, rig: Rig, t: number) => {
  const { armL, armR, torso } = rig;
  switch (actor.anim) {
    case 'wave': return void armR.rotation.set(0, 0, 2.6 + Math.sin(t * 11) * 0.35);
    case 'talk': return void armR.rotation.set(-0.7 + Math.sin(t * 6) * 0.25, 0, 0.25);
    case 'think':
      armR.rotation.set(-2.1, 0, -0.35);
      torso.rotation.z = Math.sin(t * 1.4) * 0.03;
      return;
    case 'beckon':
      armR.rotation.set(-2.3 + Math.sin(t * 7) * 0.5, 0, 0.2);
      torso.rotation.z = Math.sin(t * 3.5) * 0.04;
      return;
    case 'clap': {
      const gap = Math.abs(Math.sin(t * 9)) * 0.45;
      armL.rotation.set(-1.35, 0, 0.42 - gap);
      armR.rotation.set(-1.35, 0, -0.42 + gap);
      torso.position.y = Math.abs(Math.sin(t * 4.5)) * 0.08;
      return;
    }
    case 'sit': return seat(rig, -0.02);
    case 'inspect':
      legs(rig, [-1.2, 0.5, 1.1, 0.9]);
      armR.rotation.set(-1.2 + Math.sin(t * 3) * 0.15, 0, -0.1);
      torso.position.y = -0.24;
      torso.rotation.x = 0.3;
      return;
    default:
  }
};
/** 坐在椅面上：大腿放平、小腿垂下 */
const seat = (rig: Rig, y: number) => {
  legs(rig, [-1.5, -1.5, 1.5, 1.5], 0.05);
  rig.armL.rotation.set(-0.55, 0, -0.08);
  rig.armR.rotation.set(-0.55, 0, 0.08);
  rig.torso.position.y = y;
};

const strikePose = (actor: ActorRuntime, rig: Rig, t: number) => {
  const { armL, armR, torso } = rig;
  switch (actor.pose) {
    case 'crouch':
      torso.rotation.x = 0.34;
      torso.position.y -= 0.17;
      if (actor.anim !== 'walk') legs(rig, [-0.95, -0.35, 1.15, 0.95]);
      return;
    case 'sit': return seat(rig, -0.02);
    case 'lounge':
      legs(rig, [-1.35, -1.35, 0.5, 0.5], 0.16);
      armL.rotation.set(0.65, 0, -0.35);
      armR.rotation.set(0.65, 0, 0.35);
      torso.position.y = -0.4;
      torso.rotation.x = -0.16;
      return;
    case 'lie':
      legs(rig, [0, -0.5, 0, 0.9]);
      armL.rotation.set(-2.7, 0, -0.55);
      armR.rotation.set(-2.7, 0, 0.55);
      torso.rotation.x = -QUARTER;
      torso.position.y = 0.3 + Math.sin(t * 1.6) * 0.012;
      return;
    case 'belly':
      legs(rig, [0, 0, 0.7 + Math.sin(t * 2.2) * 0.5, 0.7 - Math.sin(t * 2.2) * 0.5]);
      armL.rotation.set(-2.5, 0, 0.35);
      armR.rotation.set(-2.5, 0, -0.35);
      torso.rotation.x = QUARTER;
      torso.position.y = 0.3;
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
      armR.rotation.set(-1, 0, -0.7);
      return;
    case 'cheer':
      armL.rotation.set(0, 0, -2.5 - Math.sin(t * 10) * 0.25);
      armR.rotation.set(0, 0, 2.5 + Math.sin(t * 10) * 0.25);
      torso.position.y = Math.abs(Math.sin(t * 6)) * 0.22;
      return;
    case 'swing':
      armR.rotation.set(-1.75, 0, -0.25);
      torso.rotation.y = 0.35;
      return;
    case 'down':
      torso.rotation.x = -QUARTER;
      torso.position.y = 0.28;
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
  if (actor.anim === 'walk') stride(rig, t, actor.pose === 'run' ? RUN_RATE : STRIDE_RATE, actor.pose === 'run' ? 1.05 : actor.pose === 'crouch' ? 0.5 : 0.75);
  else {
    legs(rig, [0, 0, 0, 0]);
    armL.rotation.set(0, 0, -0.18);
    armR.rotation.set(0, 0, 0.18);
    torso.position.y = Math.sin(t * 2) * 0.012;
  }
  if (actor.pose === 'run') torso.rotation.x = 0.16;
  if (actor.pose === 'none') gesture(actor, rig, t);
  if (isAirborne && isStanding(actor)) {
    legs(rig, [-0.7, 0.25, 0.9, 0.7]);
    armL.rotation.set(-0.5, 0, -0.75);
    armR.rotation.set(-0.5, 0, 0.75);
  } else if (actor.hearts !== null && isStanding(actor)) {
    // 架势：双拳护在胸前
    armL.rotation.set(-1.7, 0, 0.45);
    armR.rotation.set(-1.45, 0, -0.45);
  }
  strikePose(actor, rig, t);
};

const flatten = (rig: Rig): number[] =>
  [rig.torso, rig.armL, rig.armR, rig.legL, rig.legR, rig.shinL, rig.shinR].flatMap((o) => [o.rotation.x, o.rotation.y, o.rotation.z]).concat(rig.torso.position.y);
/** 换动作时不再瞬间跳变 */
const ease = (rig: Rig, before: readonly number[], dt: number) => {
  const k = 1 - Math.exp(-dt * POSE_RATE);
  const mix = (from: number, to: number) => from + (to - from) * k;
  [rig.torso, rig.armL, rig.armR, rig.legL, rig.legR, rig.shinL, rig.shinR].forEach((o, i) => {
    o.rotation.set(mix(before[i * 3]!, o.rotation.x), mix(before[i * 3 + 1]!, o.rotation.y), mix(before[i * 3 + 2]!, o.rotation.z));
  });
  rig.torso.position.y = mix(before[21]!, rig.torso.position.y);
};

/** support 为脚下能站的高度，用来判断是不是腾空 */
export const animateActor = (actor: ActorRuntime, torso: THREE.Object3D, limbs: Limbs, t: number, dt: number, support: number): void => {
  const { armL, armR, legL, legR, shinL, shinR } = limbs;
  if (!armL || !armR || !legL || !legR || !shinL || !shinR) return;
  const rig: Rig = { torso, armL, armR, legL, legR, shinL, shinR };
  const before = flatten(rig);
  pose(actor, rig, t, actor.pos.y - support > AIRBORNE_M);
  ease(rig, before, dt);
};

const SPIN_RATE = 9;
/** 转圈由整个人的朝向带动，不参与姿态过渡 */
export const spinOf = (actor: ActorRuntime, t: number): number => (actor.pose === 'spin' ? (t * SPIN_RATE) % (Math.PI * 2) : 0);
