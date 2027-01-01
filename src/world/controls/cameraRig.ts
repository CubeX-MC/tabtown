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
export const THIRD_PERSON_DIST = 4.2;
const EYE_Y = 1.52;
const CROUCH_DROP = 0.34;
const LOW_POSE_EYE: Partial<Record<ActorRuntime['pose'], number>> = { sit: 1.46, lounge: 1.15, lie: 0.5, belly: 0.55, down: 0.4, weakened: 1.4 };
const FOCUS_Y = 1.55;
const SHOULDER_M = 0.55;
const SNAP_M = 20;
const FOV_THIRD = 58;
const FOV_FIRST = 72;
const FOV_RUN = 4;
const GROUND_CLEARANCE = 0.35;
const LOOK_AHEAD = 10;
const SWAY_M = 0.16;
/** Camera pull-in is fast (avoid clipping); release is slow and calm when stepping back out. */
export const CAMERA_PULL_IN_RATE = 28;
export const CAMERA_PULL_OUT_RATE = 5;

/** Pure exponential damping for the third-person occlusion distance. */
export const smoothThirdPersonCameraDist = (
  current: number,
  target: number,
  dt: number,
  inRate = CAMERA_PULL_IN_RATE,
  outRate = CAMERA_PULL_OUT_RATE,
): number => {
  if (!Number.isFinite(current)) return target;
  const rate = target < current ? Math.max(0, inRate) : Math.max(0, outRate);
  return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) * rate));
};

export const FP_PITCH_LIMIT = (80 * Math.PI) / 180;
export const TP_PITCH_MIN = (-25 * Math.PI) / 180;
export const TP_PITCH_MAX = (68 * Math.PI) / 180;
export const clampPitch = (pitch: number, { isFirstPerson, isLocked }: ViewMode): number =>
  THREE.MathUtils.clamp(
    pitch,
    isFirstPerson ? -FP_PITCH_LIMIT : isLocked ? TP_PITCH_MIN : TP_PITCH_MIN,
    isFirstPerson ? FP_PITCH_LIMIT : TP_PITCH_MAX,
  );

export interface SolidBox2D {
  x: number;
  z: number;
  hx: number;
  hz: number;
  rot: number;
  height: number;
}

/**
 * Pure 2D OBB slab ray-cast pulling the 3D over-shoulder camera inward
 * whenever a solid building wall blocks the player-to-camera line.
 */
export const computeThirdPersonCameraDist = (
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  desiredDist: number,
  obstacles: readonly SolidBox2D[],
  minDist = 0.75,
  padding = 0.32,
): number => {
  let best = Math.max(minDist, desiredDist);
  const lowY = Math.min(origin.y, origin.y + dir.y * desiredDist);
  for (const box of obstacles) {
    if (box.height + 0.25 < lowY) continue;
    const cos = Math.cos(-box.rot);
    const sin = Math.sin(-box.rot);
    const relX = origin.x - box.x;
    const relZ = origin.z - box.z;
    // Transform origin & direction into OBB local frame
    const ox = relX * cos + relZ * sin;
    const oz = -relX * sin + relZ * cos;
    const dx = dir.x * cos + dir.z * sin;
    const dz = -dir.x * sin + dir.z * cos;
    const hx = box.hx + padding;
    const hz = box.hz + padding;

    let tMin = -Infinity;
    let tMax = Infinity;
    if (Math.abs(dx) < 1e-6) {
      if (ox < -hx || ox > hx) continue;
    } else {
      const tx1 = (-hx - ox) / dx;
      const tx2 = (hx - ox) / dx;
      tMin = Math.max(tMin, Math.min(tx1, tx2));
      tMax = Math.min(tMax, Math.max(tx1, tx2));
    }
    if (Math.abs(dz) < 1e-6) {
      if (oz < -hz || oz > hz) continue;
    } else {
      const tz1 = (-hz - oz) / dz;
      const tz2 = (hz - oz) / dz;
      tMin = Math.max(tMin, Math.min(tz1, tz2));
      tMax = Math.min(tMax, Math.max(tz1, tz2));
    }
    if (tMax < tMin || tMax <= 0) continue;
    const tHit = tMin > 0 ? tMin : 0;
    if (tHit >= best) continue;
    const hitY = origin.y + dir.y * tHit;
    if (hitY <= box.height + 0.25) {
      best = Math.max(minDist, tHit - 0.08);
    }
  }
  return best;
};

/** 角色背对镜头时的朝向 */
export const facingOf = (yaw: number): number => yaw + Math.PI;

const eyeHeight = ({ pose }: ActorRuntime): number => LOW_POSE_EYE[pose] ?? (pose === 'crouch' ? EYE_Y - CROUCH_DROP : EYE_Y);

export const createCameraRig = (self: ActorRuntime) => {
  const focus = new THREE.Vector3(self.pos.x, FOCUS_Y, self.pos.z);
  const look = new THREE.Vector3();
  let shoulder = 0;
  let eye = EYE_Y;
  let stride = 0;
  let smoothedDist: number | null = null;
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

  const update = (
    camera: THREE.PerspectiveCamera,
    { yaw, pitch, dist }: Rig,
    { isFirstPerson, isLocked }: ViewMode,
    dt: number,
    isGrounded: boolean,
    obstacles: readonly SolidBox2D[] = [],
  ) => {
    const { pos } = self;
    const ease = (rate: number) => 1 - Math.exp(-dt * rate);
    const isFar = Math.hypot(pos.x - focus.x, pos.z - focus.z) > SNAP_M; // 传送后镜头直接跟上
    const follow = isFar || isFirstPerson ? 1 : ease(isLocked ? 16 : 10);
    eye += ((isFirstPerson ? eyeHeight(self) : FOCUS_Y) - eye) * ease(14);
    focus.x += (pos.x - focus.x) * follow;
    focus.z += (pos.z - focus.z) * follow;
    focus.y += (eye + pos.y + heightAt(pos.x, pos.z) - focus.y) * (isFar ? 1 : ease(isFirstPerson ? 30 : 12));
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const [flat, rise] = [Math.cos(pitch), Math.sin(pitch)];
    const bob = isFirstPerson ? bobOf(dt, isGrounded) : 0;
    shoulder += ((!isFirstPerson ? SHOULDER_M : 0) - shoulder) * ease(10);
    const { dip, sway } = jolt.step(dt);
    const side = shoulder + sway * SWAY_M;
    look.set(focus.x + cos * side, focus.y + bob + dip + sway * SWAY_M * 0.5, focus.z - sin * side);
    if (isFirstPerson) {
      smoothedDist = null;
      camera.position.copy(look);
      look.set(look.x - sin * flat * LOOK_AHEAD, look.y - rise * LOOK_AHEAD, look.z - cos * flat * LOOK_AHEAD);
    } else {
      const dirX = sin * flat;
      const dirY = rise;
      const dirZ = cos * flat;
      const targetDist = obstacles.length > 0
        ? computeThirdPersonCameraDist({ x: look.x, y: look.y, z: look.z }, { x: dirX, y: dirY, z: dirZ }, dist, obstacles)
        : dist;
      smoothedDist = smoothedDist === null ? targetDist : smoothThirdPersonCameraDist(smoothedDist, targetDist, dt);
      const safeDist = Math.max(0.75, smoothedDist);
      camera.position.set(look.x + dirX * safeDist, look.y + dirY * safeDist, look.z + dirZ * safeDist);
      camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + GROUND_CLEARANCE);
    }
    camera.lookAt(look);
    updateFov(camera, (isFirstPerson ? FOV_FIRST : FOV_THIRD) + (self.pose === 'run' && !isCalm ? FOV_RUN : 0), ease(8));
    // 第一人称时没有东西挡在镜头与角色之间，关掉遮挡让位
    air.focus.value.set(focus.x, focus.y, focus.z, isFirstPerson ? 0 : 1);
  };
  const resetDistance = (): void => { smoothedDist = null; };
  return { update, jolt, resetDistance };
};
