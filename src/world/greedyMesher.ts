import {
  SUBCHUNK_SIZE,
  VOXEL_CHUNK_H,
  VOXEL_CHUNK_W,
  VOXEL_MATERIALS,
  voxelIndexKey,
  type VoxelMatId,
} from '../../packages/core/src/protocol/voxels';
import {
  PAINT_COLORS,
  PRIM_CHUNK_W,
  TERRAIN_Y_MAX,
  TERRAIN_Y_MIN,
  vox3Key,
  type PrimitiveShapeId,
  type PrimitiveValue,
  type SurfaceFinishId,
} from '../../packages/core/src/protocol/primitives';

/**
 * Greedy Mesher (v2.5 legacy + v3 pure-geometric multi-finish with UVs & baked AO).
 * Pure Three.js-free so Vitest tests run directly in Node.
 */
export interface GreedyMeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  quadCount: number;
}

export interface PrimitiveInstanceItem {
  x: number;
  y: number;
  z: number;
  rot: number;
  colorHex: string;
}

export interface PrimitiveInstanceBucket {
  shape: PrimitiveShapeId;
  finish: SurfaceFinishId;
  items: PrimitiveInstanceItem[];
}

export interface PrimitiveSubchunkRenderData {
  cubeMeshes: Map<SurfaceFinishId, GreedyMeshBuffers>;
  instances: PrimitiveInstanceBucket[];
}

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return [0.7, 0.7, 0.7];
  return [
    parseInt(m[1]!, 16) / 255,
    parseInt(m[2]!, 16) / 255,
    parseInt(m[3]!, 16) / 255,
  ];
};

const vertexAo = (side1: boolean, side2: boolean, corner: boolean): number => {
  const occ = side1 && side2 ? 3 : Number(side1) + Number(side2) + Number(corner);
  return occ === 3 ? 0.56 : occ === 2 ? 0.72 : occ === 1 ? 0.86 : 1.0;
};

// ---------- Legacy v2.5 Greedy Subchunk Mesher (kept for tests & compat) ----------
const isOpaque = (grid: ReadonlyMap<number, VoxelMatId>, x: number, y: number, z: number): boolean => {
  if (x < 0 || x >= VOXEL_CHUNK_W || y < 0 || y >= VOXEL_CHUNK_H || z < 0 || z >= VOXEL_CHUNK_W) return false;
  const mat = grid.get(voxelIndexKey(x, y, z)) ?? 0;
  return mat !== 0 && !VOXEL_MATERIALS[mat].transparent;
};

export const buildGreedySubchunkMesh = (
  grid: ReadonlyMap<number, VoxelMatId>,
  sx: number,
  sz: number,
  opts?: { emissiveOnly?: boolean },
): GreedyMeshBuffers => {
  const baseX = sx * SUBCHUNK_SIZE;
  const baseZ = sz * SUBCHUNK_SIZE;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let quadCount = 0;

  const sample = (x: number, y: number, z: number): VoxelMatId => {
    if (x < 0 || x >= VOXEL_CHUNK_W || y < 0 || y >= VOXEL_CHUNK_H || z < 0 || z >= VOXEL_CHUNK_W) return 0;
    return grid.get(voxelIndexKey(x, y, z)) ?? 0;
  };

  for (let axis = 0; axis < 3; axis += 1) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const dim = [SUBCHUNK_SIZE, VOXEL_CHUNK_H, SUBCHUNK_SIZE] as const;

    for (const dir of [-1, 1] as const) {
      const nVec = [0, 0, 0];
      nVec[axis] = dir;

      for (let d = 0; d < dim[axis]!; d += 1) {
        const mask = new Array<string | null>(dim[u]! * dim[v]!).fill(null);

        for (let iv = 0; iv < dim[v]!; iv += 1) {
          for (let iu = 0; iu < dim[u]!; iu += 1) {
            const c = [0, 0, 0];
            c[axis] = d;
            c[u] = iu;
            c[v] = iv;
            const wx = baseX + c[0]!;
            const wy = c[1]!;
            const wz = baseZ + c[2]!;
            const mat = sample(wx, wy, wz);
            if (mat === 0) continue;
            const spec = VOXEL_MATERIALS[mat];
            if (opts?.emissiveOnly !== undefined && Boolean(spec.emissive) !== opts.emissiveOnly) continue;
            const nx = wx + nVec[0]!;
            const ny = wy + nVec[1]!;
            const nz = wz + nVec[2]!;
            if (sample(nx, ny, nz) !== 0 && !VOXEL_MATERIALS[sample(nx, ny, nz)].transparent) continue;

            const uStep = [0, 0, 0]; uStep[u] = 1;
            const vStep = [0, 0, 0]; vStep[v] = 1;
            const ao = (du: number, dv: number) => {
              const s1 = isOpaque(grid, nx + du * uStep[0]!, ny + du * uStep[1]!, nz + du * uStep[2]!);
              const s2 = isOpaque(grid, nx + dv * vStep[0]!, ny + dv * vStep[1]!, nz + dv * vStep[2]!);
              const cr = isOpaque(grid, nx + du * uStep[0]! + dv * vStep[0]!, ny + du * uStep[1]! + dv * vStep[1]!, nz + du * uStep[2]! + dv * vStep[2]!);
              return vertexAo(s1, s2, cr);
            };
            const a00 = ao(-1, -1);
            const a10 = ao(1, -1);
            const a11 = ao(1, 1);
            const a01 = ao(-1, 1);
            mask[iv * dim[u]! + iu] = `${mat}|${a00}|${a10}|${a11}|${a01}`;
          }
        }

        for (let iv = 0; iv < dim[v]!; iv += 1) {
          for (let iu = 0; iu < dim[u]!; iu += 1) {
            const cell = mask[iv * dim[u]! + iu];
            if (!cell) continue;
            let w = 1;
            while (iu + w < dim[u]! && mask[iv * dim[u]! + iu + w] === cell) w += 1;
            let h = 1;
            outer: while (iv + h < dim[v]!) {
              for (let k = 0; k < w; k += 1) {
                if (mask[(iv + h) * dim[u]! + iu + k] !== cell) break outer;
              }
              h += 1;
            }
            for (let dy = 0; dy < h; dy += 1) {
              for (let dx = 0; dx < w; dx += 1) mask[(iv + dy) * dim[u]! + iu + dx] = null;
            }

            const [matStr, a00s, a10s, a11s, a01s] = cell.split('|');
            const mat = Number(matStr) as VoxelMatId;
            const rgb = hexToRgb(VOXEL_MATERIALS[mat].color);
            const aoVals = [Number(a00s), Number(a10s), Number(a11s), Number(a01s)];

            const basePos = [0, 0, 0];
            basePos[axis] = d + (dir > 0 ? 1 : 0);
            basePos[u] = iu;
            basePos[v] = iv;
            const du = [0, 0, 0]; du[u] = w;
            const dv = [0, 0, 0]; dv[v] = h;

            const corners = [
              [basePos[0]!, basePos[1]!, basePos[2]!],
              [basePos[0]! + du[0]!, basePos[1]! + du[1]!, basePos[2]! + du[2]!],
              [basePos[0]! + du[0]! + dv[0]!, basePos[1]! + du[1]! + dv[1]!, basePos[2]! + du[2]! + dv[2]!],
              [basePos[0]! + dv[0]!, basePos[1]! + dv[1]!, basePos[2]! + dv[2]!],
            ];
            const quadUvs = [[0, 0], [w, 0], [w, h], [0, h]];
            const vStart = positions.length / 3;
            for (let ci = 0; ci < 4; ci += 1) {
              const p = corners[ci]!;
              positions.push(
                p[0]! + (axis === 0 ? baseX : axis === 1 ? baseX : baseX),
                p[1]!,
                p[2]! + baseZ,
              );
              normals.push(nVec[0]!, nVec[1]!, nVec[2]!);
              const s = aoVals[ci]!;
              colors.push(rgb[0] * s, rgb[1] * s, rgb[2] * s);
              uvs.push(quadUvs[ci]![0]!, quadUvs[ci]![1]!);
            }
            if (dir > 0) indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            else indices.push(vStart, vStart + 2, vStart + 1, vStart, vStart + 3, vStart + 2);
            quadCount += 1;
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    quadCount,
  };
};

// ---------- v3 Pure-Geometric Multi-Finish Subchunk Mesher ----------
const isOpaqueCube = (grid: ReadonlyMap<number, PrimitiveValue>, x: number, y: number, z: number): boolean => {
  if (x < 0 || x >= PRIM_CHUNK_W || y < TERRAIN_Y_MIN || y > TERRAIN_Y_MAX || z < 0 || z >= PRIM_CHUNK_W) return false;
  const v = grid.get(vox3Key(x, y, z));
  return !!v && v.shape === 1 && v.finish !== 3 && v.finish !== 5; // opaque cube (not glass/water)
};

export const buildGreedyPrimitiveSubchunk = (
  grid: ReadonlyMap<number, PrimitiveValue>,
  sx: number,
  sz: number,
): PrimitiveSubchunkRenderData => {
  const baseX = sx * SUBCHUNK_SIZE;
  const baseZ = sz * SUBCHUNK_SIZE;
  const meshAcc = new Map<SurfaceFinishId, { pos: number[]; norm: number[]; col: number[]; uv: number[]; idx: number[]; qc: number }>();
  const instAcc = new Map<string, PrimitiveInstanceBucket>();

  const getAcc = (finish: SurfaceFinishId) => {
    let a = meshAcc.get(finish);
    if (!a) {
      a = { pos: [], norm: [], col: [], uv: [], idx: [], qc: 0 };
      meshAcc.set(finish, a);
    }
    return a;
  };

  // 1. Collect all non-cube geometric shapes (cylinder, wedge, cone, arch, panel, rod, stairs, door, ladder, frame, foliage, slab, liquid)
  for (let y = TERRAIN_Y_MIN; y <= TERRAIN_Y_MAX; y += 1) {
    for (let lz = 0; lz < SUBCHUNK_SIZE; lz += 1) {
      for (let lx = 0; lx < SUBCHUNK_SIZE; lx += 1) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const v = grid.get(vox3Key(wx, y, wz));
        if (!v || v.shape === 0 || v.shape === 1) continue;
        // Skip interior water faces? No, liquid is small ponds/fountains -> crisp instanced water block!
        const key = `${v.shape}:${v.finish}`;
        let bucket = instAcc.get(key);
        if (!bucket) {
          bucket = { shape: v.shape, finish: v.finish, items: [] };
          instAcc.set(key, bucket);
        }
        bucket.items.push({
          x: wx + 0.5,
          y: y + 0.5,
          z: wz + 0.5,
          rot: v.rot,
          colorHex: PAINT_COLORS[v.color]?.hex ?? '#f4f1ea',
        });
      }
    }
  }

  // 2. Greedy-mesh all full `cube` (shape === 1) blocks grouped by SurfaceFinishId with UVs & corner AO
  const H = TERRAIN_Y_MAX - TERRAIN_Y_MIN + 1; // 32
  const sample = (x: number, y: number, z: number): PrimitiveValue | undefined => {
    if (x < 0 || x >= PRIM_CHUNK_W || y < TERRAIN_Y_MIN || y > TERRAIN_Y_MAX || z < 0 || z >= PRIM_CHUNK_W) return undefined;
    return grid.get(vox3Key(x, y, z));
  };

  for (let axis = 0; axis < 3; axis += 1) {
    const u = (axis + 1) % 3;
    const vAxis = (axis + 2) % 3;
    const dim = [SUBCHUNK_SIZE, H, SUBCHUNK_SIZE] as const;

    for (const dir of [-1, 1] as const) {
      const nVec = [0, 0, 0];
      nVec[axis] = dir;

      for (let d = 0; d < dim[axis]!; d += 1) {
        const mask = new Array<string | null>(dim[u]! * dim[vAxis]!).fill(null);

        for (let iv = 0; iv < dim[vAxis]!; iv += 1) {
          for (let iu = 0; iu < dim[u]!; iu += 1) {
            const c = [0, 0, 0];
            c[axis] = d;
            c[u] = iu;
            c[vAxis] = iv;
            const wx = baseX + c[0]!;
            const wy = TERRAIN_Y_MIN + c[1]!;
            const wz = baseZ + c[2]!;
            const val = sample(wx, wy, wz);
            if (!val || val.shape !== 1) continue;
            // Cull face against adjacent opaque cube
            const nx = wx + nVec[0]!;
            const ny = wy + nVec[1]!;
            const nz = wz + nVec[2]!;
            if (isOpaqueCube(grid, nx, ny, nz)) continue;

            const uStep = [0, 0, 0]; uStep[u] = 1;
            const vStep = [0, 0, 0]; vStep[vAxis] = 1;
            const ao = (du: number, dv: number) => {
              const s1 = isOpaqueCube(grid, nx + du * uStep[0]!, ny + du * uStep[1]!, nz + du * uStep[2]!);
              const s2 = isOpaqueCube(grid, nx + dv * vStep[0]!, ny + dv * vStep[1]!, nz + dv * vStep[2]!);
              const cr = isOpaqueCube(grid, nx + du * uStep[0]! + dv * vStep[0]!, ny + du * uStep[1]! + dv * vStep[1]!, nz + du * uStep[2]! + dv * vStep[2]!);
              return vertexAo(s1, s2, cr);
            };
            const a00 = ao(-1, -1);
            const a10 = ao(1, -1);
            const a11 = ao(1, 1);
            const a01 = ao(-1, 1);
            mask[iv * dim[u]! + iu] = `${val.finish}|${val.color}|${a00}|${a10}|${a11}|${a01}`;
          }
        }

        for (let iv = 0; iv < dim[vAxis]!; iv += 1) {
          for (let iu = 0; iu < dim[u]!; iu += 1) {
            const cell = mask[iv * dim[u]! + iu];
            if (!cell) continue;
            let w = 1;
            while (iu + w < dim[u]! && mask[iv * dim[u]! + iu + w] === cell) w += 1;
            let h = 1;
            outer: while (iv + h < dim[vAxis]!) {
              for (let k = 0; k < w; k += 1) {
                if (mask[(iv + h) * dim[u]! + iu + k] !== cell) break outer;
              }
              h += 1;
            }
            for (let dy = 0; dy < h; dy += 1) {
              for (let dx = 0; dx < w; dx += 1) mask[(iv + dy) * dim[u]! + iu + dx] = null;
            }

            const [finStr, colStr, a00s, a10s, a11s, a01s] = cell.split('|');
            const finish = Number(finStr) as SurfaceFinishId;
            const colorId = Number(colStr);
            const rgb = hexToRgb(PAINT_COLORS[colorId]?.hex ?? '#f4f1ea');
            const aoVals = [Number(a00s), Number(a10s), Number(a11s), Number(a01s)];
            const acc = getAcc(finish);

            const basePos = [0, 0, 0];
            basePos[axis] = d + (dir > 0 ? 1 : 0);
            basePos[u] = iu;
            basePos[vAxis] = iv;
            const du = [0, 0, 0]; du[u] = w;
            const dv = [0, 0, 0]; dv[vAxis] = h;

            const corners = [
              [basePos[0]!, basePos[1]!, basePos[2]!],
              [basePos[0]! + du[0]!, basePos[1]! + du[1]!, basePos[2]! + du[2]!],
              [basePos[0]! + du[0]! + dv[0]!, basePos[1]! + du[1]! + dv[1]!, basePos[2]! + du[2]! + dv[2]!],
              [basePos[0]! + dv[0]!, basePos[1]! + dv[1]!, basePos[2]! + dv[2]!],
            ];
            const quadUvs = [[0, 0], [w, 0], [w, h], [0, h]];
            const vStart = acc.pos.length / 3;
            for (let ci = 0; ci < 4; ci += 1) {
              const p = corners[ci]!;
              acc.pos.push(baseX + p[0]!, TERRAIN_Y_MIN + p[1]!, baseZ + p[2]!);
              acc.norm.push(nVec[0]!, nVec[1]!, nVec[2]!);
              const s = finish === 4 ? 1.0 : aoVals[ci]!;
              acc.col.push(rgb[0] * s, rgb[1] * s, rgb[2] * s);
              acc.uv.push(quadUvs[ci]![0]!, quadUvs[ci]![1]!);
            }
            if (dir > 0) acc.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
            else acc.idx.push(vStart, vStart + 2, vStart + 1, vStart, vStart + 3, vStart + 2);
            acc.qc += 1;
          }
        }
      }
    }
  }

  const cubeMeshes = new Map<SurfaceFinishId, GreedyMeshBuffers>();
  for (const [finish, acc] of meshAcc) {
    if (!acc.qc) continue;
    cubeMeshes.set(finish, {
      positions: new Float32Array(acc.pos),
      normals: new Float32Array(acc.norm),
      colors: new Float32Array(acc.col),
      uvs: new Float32Array(acc.uv),
      indices: new Uint32Array(acc.idx),
      quadCount: acc.qc,
    });
  }

  return { cubeMeshes, instances: [...instAcc.values()] };
};
