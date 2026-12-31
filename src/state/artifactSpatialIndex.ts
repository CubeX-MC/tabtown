/**
 * P3.1 物件空间索引（浏览器侧）。
 *
 * 以 artifacts 数组引用为版本键（WeakMap 缓存，同 senses.ts 的 syncArtifactIndex 约定）：
 * 数组引用变化时整体重建；同一数组反复查询时 O(1) 取用。
 *
 * 网格条目为「数组下标」而非 artifactId，因此重复 id、原始遍历顺序都能被精确保留：
 * 查询结果按下标升序返回，调用方仍按原数组顺序判定，结果与全表线性扫描一致。
 * 注意：索引假定数组自身不做原地修改（store 的更新均为不可变替换）。
 */
import { resolveArtifactCollider } from '../../packages/core/src/protocol/collision';
import { SpatialHashGrid } from '../../packages/core/src/protocol/spatialHash';
import { resolveInteractionRadius } from '../../packages/core/src/protocol/traits';
import type { SemanticArtifact } from '../types/protocol';

export interface ArtifactSpatialIndex {
  readonly source: readonly SemanticArtifact[];
  /** 条目半径恒为 0：queryRadius 的结果即「圆心距 <= r」的精确集合。 */
  readonly grid: SpatialHashGrid<number>;
  /** 所有带坐标物件中最大的 resolveInteractionRadius（无物件时为 0）。 */
  readonly maxInteractionRadius: number;
  /** 所有建筑中最大的外接圆半径（hypot(halfW, halfD)，仅统计可解析为 OBB 的实心建筑）。 */
  readonly maxSolidBuildingRadius: number;
}

const indexCache = new WeakMap<readonly SemanticArtifact[], ArtifactSpatialIndex>();

const buildIndex = (artifacts: readonly SemanticArtifact[]): ArtifactSpatialIndex => {
  const grid = new SpatialHashGrid<number>();
  let maxInteractionRadius = 0;
  let maxSolidBuildingRadius = 0;
  for (let i = 0; i < artifacts.length; i += 1) {
    const a = artifacts[i]!;
    if (a.pos && Number.isFinite(a.pos.x) && Number.isFinite(a.pos.z)) {
      grid.upsert(i, a.pos.x, a.pos.z, 0);
      const ir = resolveInteractionRadius(a);
      if (ir > maxInteractionRadius) maxInteractionRadius = ir;
    }
    if (a.buildingKind && a.pos) {
      const col = resolveArtifactCollider(a);
      if (col.solid && col.shape === 'obb') {
        const r = Math.hypot(col.halfW, col.halfD);
        if (r > maxSolidBuildingRadius) maxSolidBuildingRadius = r;
      }
    }
  }
  return { source: artifacts, grid, maxInteractionRadius, maxSolidBuildingRadius };
};

/** 返回数组对应的空间索引（同一数组引用只构建一次）。 */
export const artifactSpatialIndexOf = (artifacts: readonly SemanticArtifact[]): ArtifactSpatialIndex => {
  let index = indexCache.get(artifacts);
  if (!index) {
    index = buildIndex(artifacts);
    indexCache.set(artifacts, index);
  }
  return index;
};

/**
 * 把圆心 (x,z)、半径 r 内（含边界）的物件下标写入 out（先清空）。
 * sorted=true 时按下标升序，保证与原数组遍历顺序一致。
 */
export const queryArtifactIndices = (
  index: ArtifactSpatialIndex,
  x: number,
  z: number,
  r: number,
  out: number[],
  sorted = false,
): number[] => {
  out.length = 0;
  index.grid.queryRadius(x, z, r, out);
  if (sorted) out.sort((a, b) => a - b);
  return out;
};
