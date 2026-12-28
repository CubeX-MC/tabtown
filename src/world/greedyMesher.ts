import {
  SUBCHUNK_SIZE,
  VOXEL_CHUNK_H,
  VOXEL_CHUNK_W,
  VOXEL_MATERIALS,
  voxelIndexKey,
  type VoxelMatId,
} from '../../packages/core/src/protocol/voxels';

/**
 * Pure Three.js-free Greedy Mesher for one 16×16×16 sub-chunk inside the
 * full 64×64×16 chunk grid, with baked per-vertex voxel corner AO.
 */
export interface GreedyMeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  quadCount: number;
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

const isOpaque = (grid: ReadonlyMap<number, VoxelMatId>, x: number, y: number, z: number): boolean => {
  if (x < 0 || x >= VOXEL_CHUNK_W || y < 0 || y >= VOXEL_CHUNK_H || z < 0 || z >= VOXEL_CHUNK_W) return false;
  const mat = grid.get(voxelIndexKey(x, y, z)) ?? 0;
  return mat !== 0 && !VOXEL_MATERIALS[mat].transparent;
};

const vertexAo = (side1: boolean, side2: boolean, corner: boolean): number => {
  const occ = side1 && side2 ? 3 : Number(side1) + Number(side2) + Number(corner);
  return occ === 3 ? 0.56 : occ === 2 ? 0.72 : occ === 1 ? 0.86 : 1.0;
};

/**
 * Generates merged quads grouped by opaque vs translucent/emissive.
 * Adjacent coplanar faces with matching material and corner AO are greedily merged.
 */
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
  const indices: number[] = [];
  let quadCount = 0;

  const sample = (x: number, y: number, z: number): VoxelMatId => {
    if (x < 0 || x >= VOXEL_CHUNK_W || y < 0 || y >= VOXEL_CHUNK_H || z < 0 || z >= VOXEL_CHUNK_W) return 0;
    return grid.get(voxelIndexKey(x, y, z)) ?? 0;
  };

  // Sweep 3 axes, both +1 and -1 directions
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
            const p = [0, 0, 0];
            p[axis] = d;
            p[u] = iu;
            p[v] = iv;
            const wx = baseX + p[0]!;
            const wy = p[1]!;
            const wz = baseZ + p[2]!;
            const mat = sample(wx, wy, wz);
            if (mat === 0) continue;
            const spec = VOXEL_MATERIALS[mat];
            if (Boolean(spec.emissive) !== Boolean(opts?.emissiveOnly)) continue;

            const nx = wx + nVec[0]!;
            const ny = wy + nVec[1]!;
            const nz = wz + nVec[2]!;
            const neighborMat = sample(nx, ny, nz);
            if (neighborMat !== 0 && !VOXEL_MATERIALS[neighborMat].transparent) continue;

            // Compute baked corner AO in (u, v) tangent plane just outside the face
            const aoAt = (du: number, dv: number) => {
              const s1 = [nx, ny, nz];
              const s2 = [nx, ny, nz];
              const cr = [nx, ny, nz];
              s1[u] = s1[u]! + du;
              s2[v] = s2[v]! + dv;
              cr[u] = cr[u]! + du;
              cr[v] = cr[v]! + dv;
              return vertexAo(isOpaque(grid, s1[0]!, s1[1]!, s1[2]!), isOpaque(grid, s2[0]!, s2[1]!, s2[2]!), isOpaque(grid, cr[0]!, cr[1]!, cr[2]!));
            };
            const a00 = aoAt(-1, -1);
            const a10 = aoAt(1, -1);
            const a11 = aoAt(1, 1);
            const a01 = aoAt(-1, 1);
            mask[iu + iv * dim[u]!] = `${mat}:${a00}:${a10}:${a11}:${a01}`;
          }
        }

        // Greedy rectangle merge over mask
        for (let iv = 0; iv < dim[v]!; iv += 1) {
          for (let iu = 0; iu < dim[u]!; ) {
            const cell = mask[iu + iv * dim[u]!];
            if (!cell) { iu += 1; continue; }

            let w = 1;
            while (iu + w < dim[u]! && mask[iu + w + iv * dim[u]!] === cell) w += 1;

            let h = 1;
            outer: while (iv + h < dim[v]!) {
              for (let k = 0; k < w; k += 1) {
                if (mask[iu + k + (iv + h) * dim[u]!] !== cell) break outer;
              }
              h += 1;
            }

            for (let dv = 0; dv < h; dv += 1) {
              for (let du = 0; du < w; du += 1) mask[iu + du + (iv + dv) * dim[u]!] = null;
            }

            const [matStr, a00s, a10s, a11s, a01s] = cell.split(':');
            const mat = Number(matStr) as VoxelMatId;
            const aos = [Number(a00s), Number(a10s), Number(a11s), Number(a01s)];
            const [cr, cg, cb] = hexToRgb(VOXEL_MATERIALS[mat].color);
            const faceShift = dir > 0 ? 1 : 0;

            const corner = (du: number, dv: number) => {
              const q = [0, 0, 0];
              q[axis] = d + faceShift;
              q[u] = iu + du;
              q[v] = iv + dv;
              return [baseX + q[0]!, q[1]!, baseZ + q[2]!] as const;
            };

            const c0 = corner(0, 0);
            const c1 = corner(w, 0);
            const c2 = corner(w, h);
            const c3 = corner(0, h);
            const verts = dir > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1];
            const vertAos = dir > 0 ? [aos[0]!, aos[1]!, aos[2]!, aos[3]!] : [aos[0]!, aos[3]!, aos[2]!, aos[1]!];

            const baseIdx = positions.length / 3;
            for (let vi = 0; vi < 4; vi += 1) {
              positions.push(verts[vi]![0], verts[vi]![1], verts[vi]![2]);
              normals.push(nVec[0]!, nVec[1]!, nVec[2]!);
              const k = vertAos[vi]!;
              colors.push(cr * k, cg * k, cb * k);
            }
            indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
            quadCount += 1;
            iu += w;
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    quadCount,
  };
};
