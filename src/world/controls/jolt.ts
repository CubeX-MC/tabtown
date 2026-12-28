/** 镜头受到的冲击：落地往下一沉再弹回，挨打时轻轻一晃。纯数值，便于测试 */
const STIFFNESS = 260;
const DAMPING = 22;
const LAND_GAIN = 0.22;
const LAND_MAX = 2.4;
const SOFT_LANDING = 3;
const SHAKE_DECAY = 7;
const SHAKE_RATE = 46;
const MAX_STEP_S = 0.02;

export interface JoltOffset { dip: number; sway: number }

export const createJolt = (isCalm = false) => {
  let dip = 0;
  let speed = 0;
  let shake = 0;
  let phase = 0;
  const spring = (dt: number) => {
    speed += (-STIFFNESS * dip - DAMPING * speed) * dt;
    dip += speed * dt;
  };
  return {
    /** 轻轻走下台阶不算，越重沉得越深 */
    land: (fallSpeed: number) => {
      if (!isCalm && fallSpeed > SOFT_LANDING) speed -= Math.min(LAND_MAX, fallSpeed * LAND_GAIN);
    },
    hit: (strength: number) => {
      if (!isCalm) shake = Math.min(1, shake + strength);
    },
    step: (dt: number): JoltOffset => {
      for (let left = Math.min(dt, 0.1); left > 1e-6; left -= MAX_STEP_S) spring(Math.min(left, MAX_STEP_S));
      phase += dt * SHAKE_RATE;
      shake *= Math.exp(-dt * SHAKE_DECAY);
      return { dip, sway: shake < 0.01 ? 0 : Math.sin(phase) * shake };
    },
  };
};
export type Jolt = ReturnType<typeof createJolt>;
