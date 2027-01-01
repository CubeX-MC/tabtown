import type { ActorRuntime } from '../state/actors';
import type { Pose } from '../state/pose';
import { SPRINT_SPEED, WALK_SPEED } from '../types/world';
import { computeMovementModifiers, defaultVitals, WEAK_HP, type ActorVitals } from '../../packages/core/src/protocol/vitals';
import { floorAt, isHeadBlocked } from '../world/blockWalls';
import { resolveCollisions } from '../world/layout';
import { moveByDirection, type MoveTarget } from './movement';
import { advance, type Walker } from './navigate';

export const RUN_SPEED = SPRINT_SPEED;
export const CROUCH_SPEED = WALK_SPEED * 0.45;
const GRAVITY = 24;
/** 刚好能跳上一格方块，跳不上两格 */
const JUMP_SPEED = 8;
const SWING_MS = 320;
const DOWN_MS = 3_000;
const KNOCK_SPEED = 7;
const KNOCK_LIFT = 4;
const KNOCK_DECAY = 6;
const STAND_UP_M = 0.7;
const PLAYER_RADIUS = 0.45;
const MOVED_M = 0.002;
/** 起步有一瞬的加速，松手后滑出小半步，不再一格一格地启停 */
const START_PACE = 0.3;
const SPEED_UP_S = 0.12;
const SLOW_DOWN_S = 0.1;
/** 落地前一点点按下的跳也算数 */
const JUMP_BUFFER_S = 0.13;
/** 空中按住跳：披风兜住风，慢慢飘下来 */
const GLIDE_FALL = 2.1;
const GLIDE_MIN_M = 0.35;

export interface SeatSpot {
  x: number;
  z: number;
  rotY: number;
  artifactId?: string;
}

/** Stand-up candidates in deterministic order: behind, left, right, then front (all relative to seat yaw). */
export const standUpCandidates = (
  pos: Pick<{ x: number; z: number }, 'x' | 'z'>,
  rotY: number,
  distM = STAND_UP_M,
): Array<{ x: number; z: number }> => {
  const sin = Math.sin(rotY);
  const cos = Math.cos(rotY);
  return [
    { x: pos.x - sin * distM, z: pos.z - cos * distM },
    { x: pos.x - cos * distM, z: pos.z + sin * distM },
    { x: pos.x + cos * distM, z: pos.z - sin * distM },
    { x: pos.x + sin * distM, z: pos.z + cos * distM },
  ];
};
export interface MoveToOptions {
  targetId?: string;
  isTargetDestroyed?: () => boolean;
  onTargetDestroyed?: () => void;
}
/** 键盘、触屏按钮每帧写入；不触发渲染 */
export interface BodyControls {
  isRunning: boolean;
  isCrouching: boolean;
  /** 第一人称或搭建时身体始终朝向镜头方向；null 表示朝着走的方向 */
  facing: number | null;
  /** 空中按住跳就滑翔 */
  isGliding: boolean;
}

/** 主控角色的身体：走跑蹲跳、摆姿势、坐下、挨打后踉跄。不碰网络 */
export const createBody = (
  self: ActorRuntime,
  now: () => number = Date.now,
  readVitals: () => ActorVitals = () => defaultVitals(),
  /** 坐下/起身改变了座位占用的物件（导航忽略集随之变化）时通知一次 */
  onSeatChange?: () => void,
) => {
  const input = { x: 0, z: 0 };
  const controls: BodyControls = { isRunning: false, isCrouching: false, facing: null, isGliding: false };
  /** 上一次的方向与此刻的步速，松手后用来滑停 */
  const drift = { x: 0, z: 0, pace: 0 };
  const walker: Walker = { actor: self, route: [] };
  const knock = { x: 0, z: 0 };
  let target: MoveTarget | null = null;
  let targetOpts: MoveToOptions | undefined;
  let held: Pose = 'none';
  let isSeated = false;
  let seatedArtifactId: string | null = null;
  const setSeatedArtifact = (id: string | null) => {
    if (seatedArtifactId === id) return;
    seatedArtifactId = id;
    onSeatChange?.();
  };
  let vy = 0;
  let isAirborne = false;
  let swingUntil = 0;
  let downUntil = 0;
  let jumpWanted = 0;
  let landedAt = 0;

  const halt = () => {
    target = null;
    targetOpts = undefined;
    walker.route = [];
  };
  const isDown = () => now() < downUntil || readVitals().state === 'downed' || (self.vitalState === 'downed');

  /** 起身：从椅子上站到它前面 */
  const rise = () => {
    if (isSeated) {
      const ignoreIds = seatedArtifactId ? new Set([seatedArtifactId]) : undefined;
      const candidates = standUpCandidates(self.pos, self.rotY);
      const free = candidates.find((candidate) => {
        const resolved = resolveCollisions(
          candidate.x, candidate.z, PLAYER_RADIUS, self.pos.y,
          ignoreIds ? { ignoreIds } : undefined,
        );
        return Math.hypot(resolved.x - candidate.x, resolved.z - candidate.z) < 1e-3;
      });
      // Fallback to the old front spot only if every direction is blocked (avoids teleporting).
      const spot = free ?? candidates[3]!;
      self.pos.x = spot.x;
      self.pos.z = spot.z;
    }
    held = 'none';
    isSeated = false;
    setSeatedArtifact(null);
  };
  const leap = () => {
    vy = JUMP_SPEED;
    jumpWanted = 0;
  };

  const fall = (dt: number) => {
    const floor = floorAt(self.pos.x, self.pos.z, self.pos.y);
    if (vy <= 0 && self.pos.y <= floor + 1e-3) {
      Object.assign(self.pos, { y: floor });
      if (isAirborne) landedAt = -vy;
      vy = 0;
      isAirborne = false;
      if (jumpWanted > 0) leap();
      return;
    }
    isAirborne = true;
    jumpWanted = Math.max(0, jumpWanted - dt);
    vy -= GRAVITY * dt;
    if (controls.isGliding && self.pos.y - floor > GLIDE_MIN_M) vy = Math.max(vy, -GLIDE_FALL);
    const next = self.pos.y + vy * dt;
    if (vy > 0 && isHeadBlocked(self.pos.x, self.pos.z, next)) vy = 0;
    else self.pos.y = Math.max(floor, next);
  };

  const stagger = (dt: number) => {
    const speed = Math.hypot(knock.x, knock.z);
    if (speed < 0.2) return;
    const facing = self.rotY;
    moveByDirection(self, knock.x, knock.z, speed, dt);
    self.rotY = facing;
    const keep = Math.exp(-dt * KNOCK_DECAY);
    Object.assign(knock, { x: knock.x * keep, z: knock.z * keep });
  };

  const coast = (speed: number, dt: number) => {
    drift.pace = held === 'none' ? Math.max(0, drift.pace - dt / SLOW_DOWN_S) : 0;
    if (drift.pace > 0) moveByDirection(self, drift.x, drift.z, speed * drift.pace, dt);
  };
  const travel = (dt: number) => {
    const isSteering = Math.hypot(input.x, input.z) > 0.05;
    if (isSteering) halt();
    const mods = computeMovementModifiers(readVitals(), { sprint: controls.isRunning, crouch: controls.isCrouching });
    if (!mods.canMove) return;
    const speed = controls.isCrouching && mods.posture === 'crouch' && mods.speedMultiplier === 0.45 ? CROUCH_SPEED : WALK_SPEED * mods.speedMultiplier;
    const sneakStep = (dx: number, dz: number, pace: number) => {
      const from = { x: self.pos.x, z: self.pos.z };
      const floor = floorAt(from.x, from.z, self.pos.y);
      moveByDirection(self, dx, dz, speed * pace, dt);
      if (!controls.isCrouching || isAirborne) return;
      const nextFloor = floorAt(self.pos.x, self.pos.z, self.pos.y);
      if (floor - nextFloor > 0.8) {
        self.pos.x = from.x;
        self.pos.z = from.z;
      }
    };
    if (!isSteering && !target) return coast(speed, dt);
    if (held !== 'none') rise();
    drift.pace = Math.min(1, Math.max(START_PACE, drift.pace) + dt / SPEED_UP_S);
    if (isSteering) {
      Object.assign(drift, { x: input.x, z: input.z });
      sneakStep(input.x, input.z, drift.pace);
      return;
    }
    Object.assign(drift, { x: 0, z: 0 });
    if (target && !advance(walker, target, speed * drift.pace, dt, targetOpts)) halt();
  };

  const poseNow = (isMoving: boolean): Pose => {
    if (isDown()) return 'down';
    if (now() < swingUntil) return 'swing';
    if (held !== 'none') return held;
    if (readVitals().state === 'downed') return 'down';
    if (controls.isCrouching) return 'crouch';
    if (readVitals().state === 'weakened' || readVitals().hp < WEAK_HP || readVitals().hunger <= 0) return isMoving ? 'weakened' : 'weakened';
    return controls.isRunning && isMoving && computeMovementModifiers(readVitals(), { sprint: true, crouch: false }).canSprint ? 'run' : 'none';
  };

  return {
    input,
    controls,
    halt,
    isDown,
    isAirborne: () => isAirborne,
    /** 上一次落地有多重（米/秒），供镜头、尘土与声音取用 */
    landingSpeed: () => landedAt,
    moveTo: (next: MoveTarget, opts?: MoveToOptions) => {
      halt();
      target = next;
      targetOpts = opts;
    },
    /** 推进一帧，返回这一帧是否在移动 */
    step: (dt: number): boolean => {
      const before = { x: self.pos.x, z: self.pos.z };
      if (!isDown()) travel(dt);
      stagger(dt);
      if (!isSeated) fall(dt);
      if (controls.facing !== null && held === 'none' && !isDown()) self.rotY = controls.facing;
      const isMoving = Math.hypot(self.pos.x - before.x, self.pos.z - before.z) > MOVED_M;
      self.pose = poseNow(isMoving);
      return isMoving;
    },
    jump: () => {
      if (isDown()) return;
      if (held !== 'none') rise();
      if (isAirborne) jumpWanted = JUMP_BUFFER_S;
      else leap();
    },
    /** 摆姿势；再选一次同样的就站起来 */
    strike: (pose: Pose) => {
      if (isDown() || isAirborne) return;
      halt();
      const isSame = held === pose;
      rise();
      if (!isSame) held = pose;
    },
    sitOn: (seat: SeatSpot) => {
      if (isDown()) return;
      halt();
      Object.assign(self.pos, { x: seat.x, y: 0, z: seat.z });
      self.rotY = seat.rotY;
      held = 'sit';
      drift.pace = 0;
      isSeated = true;
      setSeatedArtifact(seat.artifactId ?? null);
      vy = 0;
    },
    isSeated: () => isSeated,
    seatedArtifactId: () => seatedArtifactId,
    rise,
    swing: () => {
      if (held !== 'none') rise();
      swingUntil = now() + SWING_MS;
    },
    /** 挨了一下：沿方向踉跄几步 */
    shove: (dx: number, dz: number) => {
      const reach = Math.hypot(dx, dz) || 1;
      if (held !== 'none') rise();
      halt();
      Object.assign(knock, { x: (dx / reach) * KNOCK_SPEED, z: (dz / reach) * KNOCK_SPEED });
      if (!isAirborne) vy = KNOCK_LIFT;
    },
    knockDown: () => {
      downUntil = now() + DOWN_MS;
    },
    /** 传送、托管或换场景时清掉一切动作 */
    reset: () => {
      halt();
      held = 'none';
      isSeated = false;
      setSeatedArtifact(null);
      vy = 0;
      Object.assign(knock, { x: 0, z: 0 });
      drift.pace = 0;
      self.pos.y = 0;
      self.pose = 'none';
    },
  };
};
