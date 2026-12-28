import type { ActorRuntime } from '../state/actors';
import type { Pose } from '../state/pose';
import { WALK_SPEED } from '../types/world';
import { floorAt, isHeadBlocked } from '../world/blockWalls';
import { moveByDirection, type MoveTarget } from './movement';
import { advance, type Walker } from './navigate';

export const RUN_SPEED = 9;
export const CROUCH_SPEED = 2.4;
const GRAVITY = 24;
/** 刚好能跳上一格方块，跳不上两格 */
const JUMP_SPEED = 8;
const SWING_MS = 320;
const DOWN_MS = 3_000;
const KNOCK_SPEED = 7;
const KNOCK_LIFT = 4;
const KNOCK_DECAY = 6;
const STAND_UP_M = 0.7;
const MOVED_M = 0.002;

export interface SeatSpot {
  x: number;
  z: number;
  rotY: number;
}
/** 键盘、触屏按钮每帧写入；不触发渲染 */
export interface BodyControls {
  isRunning: boolean;
  isCrouching: boolean;
  /** 第一人称、搭建或切磋时身体始终朝向镜头方向；null 表示朝着走的方向 */
  facing: number | null;
}

/** 主控角色的身体：走跑蹲跳、摆姿势、坐下、挨打后踉跄。不碰网络 */
export const createBody = (self: ActorRuntime, now: () => number = Date.now) => {
  const input = { x: 0, z: 0 };
  const controls: BodyControls = { isRunning: false, isCrouching: false, facing: null };
  const walker: Walker = { actor: self, route: [] };
  const knock = { x: 0, z: 0 };
  let target: MoveTarget | null = null;
  let held: Pose = 'none';
  let isSeated = false;
  let vy = 0;
  let isAirborne = false;
  let swingUntil = 0;
  let downUntil = 0;

  const halt = () => {
    target = null;
    walker.route = [];
  };
  const isDown = () => now() < downUntil;

  /** 起身：从椅子上站到它前面 */
  const rise = () => {
    if (isSeated) {
      self.pos.x += Math.sin(self.rotY) * STAND_UP_M;
      self.pos.z += Math.cos(self.rotY) * STAND_UP_M;
    }
    held = 'none';
    isSeated = false;
  };

  const fall = (dt: number) => {
    const floor = floorAt(self.pos.x, self.pos.z, self.pos.y);
    if (vy <= 0 && self.pos.y <= floor + 1e-3) {
      Object.assign(self.pos, { y: floor });
      vy = 0;
      isAirborne = false;
      return;
    }
    isAirborne = true;
    vy -= GRAVITY * dt;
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

  const travel = (dt: number) => {
    const isSteering = Math.hypot(input.x, input.z) > 0.05;
    if (isSteering) halt();
    if (!isSteering && !target) return;
    if (held !== 'none') rise();
    const speed = controls.isCrouching ? CROUCH_SPEED : controls.isRunning ? RUN_SPEED : WALK_SPEED;
    if (isSteering) moveByDirection(self, input.x, input.z, speed, dt);
    else if (target && !advance(walker, target, speed, dt)) halt();
  };

  const poseNow = (isMoving: boolean): Pose => {
    if (isDown()) return 'down';
    if (now() < swingUntil) return 'swing';
    if (held !== 'none') return held;
    if (controls.isCrouching) return 'crouch';
    return controls.isRunning && isMoving ? 'run' : 'none';
  };

  return {
    input,
    controls,
    halt,
    isDown,
    isAirborne: () => isAirborne,
    moveTo: (next: MoveTarget) => {
      halt();
      target = next;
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
      if (!isAirborne) vy = JUMP_SPEED;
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
      isSeated = true;
      vy = 0;
    },
    isSeated: () => isSeated,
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
      vy = 0;
      Object.assign(knock, { x: 0, z: 0 });
      self.pos.y = 0;
      self.pose = 'none';
    },
  };
};
export type Body = ReturnType<typeof createBody>;
