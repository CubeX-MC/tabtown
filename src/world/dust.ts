import type { Rng } from './random';

/** 脚下扬起的尘土与水花：固定数量的小颗粒循环使用，只在本机画，不碰网络 */
export interface Puff {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** 剩余寿命与总寿命（秒）；life 为 0 表示空闲 */
  life: number; span: number;
  size: number;
}
export interface Kick {
  x: number; y: number; z: number;
  count: number;
  /** 向外散开的速度 */
  force: number;
  /** 湿地面溅起水珠：更小、更高、落得更快 */
  isWet: boolean;
}
const DRY = { rise: 0.55, gravity: -0.35, drag: 3.2, span: 0.62, size: 0.115 };
const WET = { rise: 1.9, gravity: -8.5, drag: 0.6, span: 0.42, size: 0.045 };

const idle = (): Puff => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, span: 1, size: 0 });

export const createDust = (pool: number, rng: Rng) => {
  const puffs = Array.from({ length: pool }, idle);
  let next = 0;
  let isWet = false;
  const spawn = ({ x, y, z, force }: Kick) => {
    const kind = isWet ? WET : DRY;
    const turn = rng() * Math.PI * 2;
    const reach = force * (0.45 + rng() * 0.55);
    const span = kind.span * (0.7 + rng() * 0.6);
    Object.assign(puffs[next]!, {
      x: x + Math.cos(turn) * 0.09, y: y + 0.04, z: z + Math.sin(turn) * 0.09,
      vx: Math.cos(turn) * reach, vy: kind.rise * (0.5 + rng() * 0.7), vz: Math.sin(turn) * reach,
      life: span, span, size: kind.size * (0.65 + rng() * 0.7),
    });
    next = (next + 1) % pool;
  };
  return {
    puffs,
    kick: (kick: Kick) => {
      isWet = kick.isWet;
      for (let i = 0; i < kick.count; i += 1) spawn(kick);
    },
    step: (dt: number) => {
      const { gravity, drag } = isWet ? WET : DRY;
      const keep = Math.exp(-dt * drag);
      for (const p of puffs) {
        if (p.life <= 0) continue;
        p.life = Math.max(0, p.life - dt);
        p.vy += gravity * dt;
        p.vx *= keep;
        p.vz *= keep;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
      }
    },
  };
};
/** 冒出来时迅速变大，随后慢慢缩没 */
export const puffScale = ({ life, span, size }: Puff): number => {
  if (life <= 0) return 0;
  const age = 1 - life / span;
  return size * Math.min(1, age * 7 + 0.35) * (1 - age ** 2);
};
