import type { ChunkKey } from '../types/protocol';

/**
 * 平整地形（应用户反馈移除无意义的随机起伏）：
 * 保留既有 API 签名以兼容 3D 网格、角色渲染、搭建与碰撞拾取；
 * 所有区块地面统一平整于 y = 0，使 2D / 2.5D / 3D 的阴影、道路、建筑与寻路完全严丝合缝。
 */
export const RELIEF_CELLS = 64;
const SIDE = RELIEF_CELLS + 1;
export const POND_DEPTH = 0;

const FLAT = new Float32Array(SIDE * SIDE);

/** 每米一个采样；始终返回零高度平整地面 */
export const reliefOf = (_key: ChunkKey): Float32Array => FLAT;

/** 某处地面的高度（统一平整为 0） */
export const heightAt = (_x: number, _z: number): number => 0;

interface Point { x: number; y: number; z: number }

/** 视线与平整地面 (y = 0) 的交点 */
export const groundHit = <T extends Point>(origin: Point, dir: Point, out: T): T | null => {
  if (dir.y >= -1e-5 || origin.y < 0) return null;
  const t = -origin.y / dir.y;
  if (t > 140) return null;
  return Object.assign(out, { x: origin.x + dir.x * t, y: 0, z: origin.z + dir.z * t });
};
