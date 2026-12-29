import * as THREE from 'three';
import type { ActorRuntime } from '../../state/actors';
import { air } from '../atmosphere';
import { heightAt } from '../relief';
import { createJolt } from './jolt';

/** 镜头：第三人称跟随、越肩与第一人称三种机位，全部平滑过渡。 */
export interface Rig {
  yaw: number;
  pitch: number;
  dist: number;
}
export interface ViewMode {
  isFirstPerson: boolean;
  isLocked: boolean;
}
export const DIST_MIN = 3;
export const DIST_MAX = 52;
const EYE_Y = 1.58;
const CROUCH_DROP = 0.32;
const LOW_POSE_EYE: Partial<Record<ActorRuntime['pose'], number>> = { sit: 1.52, lounge: 1.15, lie: 0.5, belly: 0.55, down: 0.4, weakened: 1.42 };
const FOCUS_Y = 1.4;
const SHOULDER_M = 0.75;
const SNAP_M = 20;
const FOV_THIRD = 50;
const FOV_FIRST = 72;
const FOV_RUN = 4;
const GROUND_CLEARANCE = 0.35;
const LOOK_AHEAD = 10;
const SWAY_M = 0.16;

export const FP_PITCH_LIMIT = (82 * Math.PI) / 180;
export const clampPitch = (pitch: number, { isFirstPerson, isLocked }: ViewMode): number =>
  THREE.MathUtils.clamp(pitch, isFirstPerson ? -FP_PITCH_LIMIT : isLocked ? -0.35 : 0.12, isFirstPerson ? FP_PITCH_LIMIT : 1.35);

/** 角色背对镜头时的朝向 */
export const facingOf = (yaw: number): number => yaw + Math.PI;

const eyeHeight = ({ pose }: ActorRuntime): number => LOW_POSE_EYE[pose] ?? (pose === 'crouch' ? EYE_Y - CROUCH_DROP : EYE_Y);

export const createCameraRig = (self: ActorRuntime) => {
  const focus = new THREE.Vector3(self.pos.x, FOCUS_Y, self.pos.z);
  const look = new THREE.Vector3();
  let shoulder = 0;
  let eye = EYE_Y;
  let stride = 0;
  const isCalm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const jolt = createJolt(isCalm);

  const updateFov = (camera: THREE.PerspectiveCamera, wanted: number, ease: number) => {
    if (Math.abs(camera.fov - wanted) < 0.02) return;
    camera.fov += (wanted - camera.fov) * ease;
    camera.updateProjectionMatrix();
  };
  /** 走动时极轻微的起伏；系统要求减少动态效果时关闭 */
  const bobOf = (dt: number, isGrounded: boolean): number => {
    if (isCalm || self.anim !== 'walk' || !isGrounded) return 0;
    stride += dt * (self.pose === 'run' ? 13 : 9);
    return Math.sin(stride) * 0.028;
  };

  const update = (camera: THREE.PerspectiveCamera, { yaw, pitch, dist }: Rig, { isFirstPerson, isLocked }: ViewMode, dt: number, isGrounded: boolean) => {
    const { pos } = self;
    const ease = (rate: number) => 1 - Math.exp(-dt * rate);
    const isFar = Math.hypot(pos.x - focus.x, pos.z - focus.z) > SNAP_M; // 传送后镜头直接跟上
    const follow = isFar || isFirstPerson ? 1 : ease(isLocked ? 16 : 9);
    eye += ((isFirstPerson ? eyeHeight(self) : FOCUS_Y) - eye) * ease(12);
    focus.x += (pos.x - focus.x) * follow;
    focus.z += (pos.z - focus.z) * follow;
    focus.y += (eye + pos.y + heightAt(pos.x, pos.z) - focus.y) * (isFar ? 1 : ease(isFirstPerson ? 30 : 12));
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const [flat, rise] = [Math.cos(pitch), Math.sin(pitch)];
    const bob = isFirstPerson ? bobOf(dt, isGrounded) : 0;
    shoulder += ((isLocked && !isFirstPerson ? SHOULDER_M : 0) - shoulder) * ease(10);
    const { dip, sway } = jolt.step(dt);
    const side = shoulder + sway * SWAY_M;
    look.set(focus.x + cos * side, focus.y + bob + dip + sway * SWAY_M * 0.5, focus.z - sin * side);
    if (isFirstPerson) {
      camera.position.copy(look);
      look.set(look.x - sin * flat * LOOK_AHEAD, look.y - rise * LOOK_AHEAD, look.z - cos * flat * LOOK_AHEAD);
    } else {
      camera.position.set(look.x + sin * flat * dist, look.y + rise * dist, look.z + cos * flat * dist);
      camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + GROUND_CLEARANCE);
    }
    camera.lookAt(look);
    updateFov(camera, (isFirstPerson ? FOV_FIRST : FOV_THIRD) + (self.pose === 'run' && !isCalm ? FOV_RUN : 0), ease(8));
    // 第一人称时没有东西挡在镜头与角色之间，关掉遮挡让位
    air.focus.value.set(focus.x, focus.y, focus.z, isFirstPerson ? 0 : 1);
  };
  return { update, jolt };
};
