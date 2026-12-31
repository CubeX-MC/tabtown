import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, chunkCenter, parseChunkKey, TOWN_SEED } from '../types/world';
import { layoutOf, PLOT_SIZE, ROAD_HALF_WIDTH } from './layout';
import { hashSeed, mulberry32 } from './random';
import { heightAt } from './relief';

const FLOWER_COLORS = ['#fffaf0', '#ffe272', '#d7c4f6', '#ffd2dc'] as const;
const PEBBLE_COLORS = ['#cdc2ad', '#b8ad98', '#dfd4bf'] as const;

interface ChunkDecorData {
  flowerMatrices: Float32Array;
  flowerColors: Float32Array;
  flowerCount: number;
  pebbleMatrices: Float32Array;
  pebbleColors: Float32Array;
  pebbleCount: number;
}

const buildDecorData = (chunk: ChunkKey): ChunkDecorData => {
  const rng = mulberry32(hashSeed(TOWN_SEED, ...parseChunkKey(chunk), 395));
  const layout = layoutOf(chunk);
  const center = chunkCenter(chunk);
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const col = new THREE.Color();

  const flowerMats: number[] = [];
  const flowerCols: number[] = [];
  const pebbleMats: number[] = [];
  const pebbleCols: number[] = [];

  const maxFlowers = 96;
  for (let i = 0; i < maxFlowers * 2 && flowerMats.length / 16 < maxFlowers; i += 1) {
    const lx = (rng() - 0.5) * (CHUNK_SIZE - 4);
    const lz = (rng() - 0.5) * (CHUNK_SIZE - 4);
    const rCenter = Math.hypot(lx, lz);
    if (rCenter < layout.plazaRadius + 0.8) continue;
    if (Math.min(Math.abs(lx), Math.abs(lz)) < ROAD_HALF_WIDTH + 0.55) continue;
    if (lx > layout.plot.x - 0.3 && lx < layout.plot.x + PLOT_SIZE + 0.3 && lz > layout.plot.z - 0.3 && lz < layout.plot.z + PLOT_SIZE + 0.3) continue;
    const hit = layout.footprints.some((c) =>
      c.type === 'circle'
        ? Math.hypot(lx - c.x, lz - c.z) < c.r + 0.35
        : Math.abs(lx - c.x) < c.hx + 0.35 && Math.abs(lz - c.z) < c.hz + 0.35,
    );
    if (hit) continue;
    const wx = center.x + lx;
    const wz = center.z + lz;
    const wy = heightAt(wx, wz);
    const s = 0.75 + rng() * 0.55;
    euler.set(0, rng() * Math.PI * 2, 0);
    quat.setFromEuler(euler);
    pos.set(lx, wy + 0.055 * s, lz);
    scale.set(s, s * 0.7, s);
    mat.compose(pos, quat, scale);
    flowerMats.push(...mat.elements);
    col.set(FLOWER_COLORS[Math.floor(rng() * FLOWER_COLORS.length)]!);
    flowerCols.push(col.r, col.g, col.b);
  }

  // Warm stone-edge pebbles hugging the plaza rim & radial stone paths
  const maxPebbles = 48;
  for (let i = 0; i < maxPebbles; i += 1) {
    const onRim = i < 24;
    let lx: number;
    let lz: number;
    if (onRim) {
      const a = (i / 24) * Math.PI * 2 + rng() * 0.18;
      const rr = layout.plazaRadius + 0.25 + (rng() - 0.5) * 0.55;
      lx = Math.cos(a) * rr;
      lz = Math.sin(a) * rr;
    } else {
      const side = i % 2 === 0 ? 1 : -1;
      const horiz = i % 4 < 2;
      const along = layout.plazaRadius + 1.2 + rng() * (CHUNK_SIZE / 2 - layout.plazaRadius - 2.5);
      const sgn = rng() > 0.5 ? 1 : -1;
      const off = ROAD_HALF_WIDTH + 0.18 + rng() * 0.36;
      lx = horiz ? along * sgn : side * off;
      lz = horiz ? side * off : along * sgn;
    }
    const wx = center.x + lx;
    const wz = center.z + lz;
    const wy = heightAt(wx, wz);
    const sx = 0.7 + rng() * 0.85;
    const sy = 0.35 + rng() * 0.3;
    const sz = 0.65 + rng() * 0.75;
    euler.set(0, rng() * Math.PI * 2, 0);
    quat.setFromEuler(euler);
    pos.set(lx, wy + 0.04 * sy, lz);
    scale.set(sx, sy, sz);
    mat.compose(pos, quat, scale);
    pebbleMats.push(...mat.elements);
    col.set(PEBBLE_COLORS[Math.floor(rng() * PEBBLE_COLORS.length)]!);
    pebbleCols.push(col.r, col.g, col.b);
  }

  return {
    flowerMatrices: new Float32Array(flowerMats),
    flowerColors: new Float32Array(flowerCols),
    flowerCount: flowerMats.length / 16,
    pebbleMatrices: new Float32Array(pebbleMats),
    pebbleColors: new Float32Array(pebbleCols),
    pebbleCount: pebbleMats.length / 16,
  };
};

const ChunkDecor = memo(({ chunk }: { chunk: ChunkKey }) => {
  const { x, z } = chunkCenter(chunk);
  const { data, flowerGeo, pebbleGeo, flowerMat, pebbleMat } = useMemo(() => {
    const d = buildDecorData(chunk);
    const fg = new THREE.OctahedronGeometry(0.08, 0);
    const pg = new THREE.DodecahedronGeometry(0.095, 0);
    const fm = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.02 });
    const pm = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.04 });
    return { data: d, flowerGeo: fg, pebbleGeo: pg, flowerMat: fm, pebbleMat: pm };
  }, [chunk]);

  useEffect(() => () => {
    flowerGeo.dispose();
    pebbleGeo.dispose();
    flowerMat.dispose();
    pebbleMat.dispose();
  }, [flowerGeo, pebbleGeo, flowerMat, pebbleMat]);

  const flowerRef = (mesh: THREE.InstancedMesh | null) => {
    if (!mesh) return;
    const mat = new THREE.Matrix4();
    const col = new THREE.Color();
    for (let i = 0; i < data.flowerCount; i += 1) {
      mat.fromArray(data.flowerMatrices, i * 16);
      mesh.setMatrixAt(i, mat);
      col.setRGB(data.flowerColors[i * 3]!, data.flowerColors[i * 3 + 1]!, data.flowerColors[i * 3 + 2]!);
      mesh.setColorAt(i, col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  const pebbleRef = (mesh: THREE.InstancedMesh | null) => {
    if (!mesh) return;
    const mat = new THREE.Matrix4();
    const col = new THREE.Color();
    for (let i = 0; i < data.pebbleCount; i += 1) {
      mat.fromArray(data.pebbleMatrices, i * 16);
      mesh.setMatrixAt(i, mat);
      col.setRGB(data.pebbleColors[i * 3]!, data.pebbleColors[i * 3 + 1]!, data.pebbleColors[i * 3 + 2]!);
      mesh.setColorAt(i, col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  return (
    <group position={[x, 0, z]}>
      {data.flowerCount > 0 && (
        <instancedMesh ref={flowerRef} args={[flowerGeo, flowerMat, data.flowerCount]} receiveShadow />
      )}
      {data.pebbleCount > 0 && (
        <instancedMesh ref={pebbleRef} args={[pebbleGeo, pebbleMat, data.pebbleCount]} receiveShadow />
      )}
    </group>
  );
});
ChunkDecor.displayName = 'ChunkDecor';

/** Pure visual instanced wildflower specks & plaza stone-edge pebbles (zero collision). */
export const MeadowDecorLayer = () => {
  const chunks = useTownStore((s) => s.window);
  const level = useTownStore((s) => s.quality.level);
  const decor = useTownStore((s) => s.perf.decor);
  if (level === 'low' || !decor) return null;
  return (
    <group name="meadow-decor-layer">
      {chunks.map((c) => <ChunkDecor key={c} chunk={c} />)}
    </group>
  );
};
