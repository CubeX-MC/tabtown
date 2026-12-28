import type { Vec3 } from '../types/protocol';

const RENDER_DELAY_MS = 130;
const MAX_EXTRAPOLATE_MS = 250;
const MAX_SAMPLES = 24;
const SNAP_DISTANCE = 12;

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  rotY: number;
}

/** 折回 (-π, π]，两个朝向相减后取最近的一边 */
export const wrapAngle = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));
export const lerpAngle = (a: number, b: number, k: number): number => a + wrapAngle(b - a) * k;

/** 快照插值 + 死区推算：略微延迟渲染以换取平滑，丢包时短暂外推。 */
export const createInterpolator = () => {
  let samples: Sample[] = [];
  let offset: number | null = null; // 本地时钟 - 对方时钟（取最小网络延迟）
  return {
    push: (pos: Vec3, rotY: number, ts: number, receivedAt: number) => {
      const measured = receivedAt - ts;
      const isClockJump = offset !== null && Math.abs(measured - offset) > 5_000;
      offset = offset === null || isClockJump ? measured : Math.min(measured, offset + 0.5);
      const t = ts + offset;
      const last = isClockJump ? undefined : samples.at(-1);
      if (last && t <= last.t) return; // 不可靠通道的乱序旧包
      const isTeleport = last && Math.hypot(pos.x - last.x, pos.z - last.z) > SNAP_DISTANCE;
      const kept = isTeleport || isClockJump ? [] : samples;
      samples = [...kept, { t, ...pos, rotY }].slice(-MAX_SAMPLES);
    },
    sample: (now: number): Pose | null => {
      const newest = samples.at(-1);
      if (!newest) return null;
      const t = now - RENDER_DELAY_MS;
      if (t >= newest.t) {
        const prev = samples.at(-2);
        if (!prev || newest.t - prev.t > MAX_EXTRAPOLATE_MS * 2) return newest;
        const ahead = Math.min(t - newest.t, MAX_EXTRAPOLATE_MS) / (newest.t - prev.t);
        return {
          x: newest.x + (newest.x - prev.x) * ahead,
          y: newest.y,
          z: newest.z + (newest.z - prev.z) * ahead,
          rotY: newest.rotY,
        };
      }
      const next = samples.findIndex((s) => s.t > t);
      const b = samples[next]!;
      const a = samples[next - 1];
      if (!a) return b;
      const k = (t - a.t) / (b.t - a.t);
      return {
        x: a.x + (b.x - a.x) * k,
        y: a.y + (b.y - a.y) * k,
        z: a.z + (b.z - a.z) * k,
        rotY: lerpAngle(a.rotY, b.rotY, k),
      };
    },
  };
};

export type Interpolator = ReturnType<typeof createInterpolator>;
