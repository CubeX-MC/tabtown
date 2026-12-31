import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  computeMicroBounds,
  MICRO_PAINT_COLORS,
  type MicroGeometrySpec,
  type MicroPrimKind,
  type MicroSurfaceFinishId,
} from '../../packages/core/src/protocol/microGeometry';

/** Self-contained pure-color PBR finish table matched to the cozy low-poly town diorama. */
export const MICRO_FINISH_PARAMS: Record<MicroSurfaceFinishId, THREE.MeshStandardMaterialParameters> = {
  0: { roughness: 0.9, metalness: 0 }, // matte paint
  1: { roughness: 0.84, metalness: 0 }, // satin wood
  2: { roughness: 0.92, metalness: 0.02 }, // soft stone
  3: { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.45, depthWrite: false }, // glass
  4: { roughness: 0.35, metalness: 0, emissive: '#ffbe6b', emissiveIntensity: 0.95 }, // warm emissive
  5: { roughness: 0.15, metalness: 0.08, transparent: true, opacity: 0.78, depthWrite: false }, // crystal / glaze
  6: { roughness: 0.32, metalness: 0.65 }, // warm metal
  7: { roughness: 0.88, metalness: 0 }, // foliage / fabric
};

const buildWedge = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.5, 0.5);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
};

const buildArch = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -0.5);
  s.lineTo(-0.5, 0.5);
  s.lineTo(0.5, 0.5);
  s.lineTo(0.5, -0.5);
  s.lineTo(0.32, -0.5);
  s.absarc(0, -0.5, 0.32, 0, Math.PI, false);
  s.lineTo(-0.5, -0.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.72, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -0.36);
  g.computeVertexNormals();
  return g;
};

const geometries: Record<MicroPrimKind, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 14, 10),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  cone: new THREE.ConeGeometry(0.5, 1, 12),
  torus: new THREE.TorusGeometry(0.38, 0.12, 8, 16),
  capsule: new THREE.CapsuleGeometry(0.35, 0.3, 6, 10),
  wedge: buildWedge(),
  arch: buildArch(),
};

const materials = new Map<number, THREE.MeshStandardMaterial>();
function material(color: number, finish: number) {
  const key = color * 8 + finish;
  let mat = materials.get(key);
  if (!mat) {
    const rawHex = MICRO_PAINT_COLORS[color]?.hex ?? '#f4f1ea';
    // Lift dark metals slightly without an envMap so cast-iron props read cleanly in toy-diorama daylight.
    const c = new THREE.Color(rawHex);
    if (finish === 6 && c.r + c.g + c.b < 0.45) c.lerp(new THREE.Color('#6b7380'), 0.45);
    mat = new THREE.MeshStandardMaterial({
      ...MICRO_FINISH_PARAMS[finish as MicroSurfaceFinishId],
      color: c,
      ...(finish === 4 && { emissive: rawHex }),
    });
    materials.set(key, mat);
  }
  return mat;
}

const ghostMaterials = {
  valid: new THREE.MeshStandardMaterial({ color: '#8de0ad', emissive: '#4fa876', emissiveIntensity: 0.25, roughness: 0.6, transparent: true, opacity: 0.48, depthWrite: false }),
  invalid: new THREE.MeshStandardMaterial({ color: '#ef7b6c', emissive: '#c84b3a', emissiveIntensity: 0.25, roughness: 0.6, transparent: true, opacity: 0.48, depthWrite: false }),
};

export interface MicroRenderBatch {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

const MAX_BATCH_CACHE = 64;
interface MicroCacheEntry { batches: MicroRenderBatch[]; refs: number; createdAt: number; }
const batchCache = new Map<string, MicroCacheEntry>();
const microKey = (spec: MicroGeometrySpec, ghost?: 'valid' | 'invalid'): string => `${ghost ?? 'solid'}:${JSON.stringify(spec)}`;

export const retainMicroBatchKey = (key: string): void => {
  const entry = batchCache.get(key);
  if (entry) entry.refs += 1;
};

const evictUnreferenced = (): void => {
  if (batchCache.size <= MAX_BATCH_CACHE) return;
  for (const [key, entry] of batchCache) {
    if (batchCache.size <= MAX_BATCH_CACHE) break;
    // 刚创建（等待 useEffect 认领）或仍被挂载组件引用的条目不可淘汰
    if (entry.refs > 0 || Date.now() - entry.createdAt < 2_000) continue;
    batchCache.delete(key);
    entry.batches.forEach((batch) => batch.geometry.dispose());
  }
};

export const releaseMicroBatchKey = (key: string): void => {
  const entry = batchCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  evictUnreferenced();
};

const transformedPart = (specPart: MicroGeometrySpec['parts'][number]): THREE.BufferGeometry => {
  const geo = geometries[specPart.kind].clone();
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...specPart.pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...specPart.rot)),
    new THREE.Vector3(...specPart.scale),
  );
  geo.applyMatrix4(matrix);
  return geo;
};

const mergeGroup = (parts: THREE.BufferGeometry[], mat: THREE.Material): MicroRenderBatch[] => {
  if (parts.length === 1) return [{ geometry: parts[0]!, material: mat }];
  const merged = mergeGeometries(parts, false);
  if (merged) {
    parts.forEach((part) => part.dispose());
    return [{ geometry: merged, material: mat }];
  }
  // 属性不一致无法合并时退回逐 part 渲染（仍共享材质）
  return parts.map((geometry) => ({ geometry, material: mat }));
};

/** 将微雕的多个 part 按材质合并成少量几何体（按 spec 内容缓存，带 LRU 上限）。 */
export function microBatchesFor(spec: MicroGeometrySpec, ghost?: 'valid' | 'invalid'): MicroRenderBatch[] {
  const key = microKey(spec, ghost);
  const hit = batchCache.get(key);
  if (hit) return hit.batches;
  let batches: MicroRenderBatch[];
  if (ghost) {
    batches = mergeGroup(spec.parts.map(transformedPart), ghostMaterials[ghost]);
  } else {
    const groups = new Map<number, { material: THREE.Material; parts: THREE.BufferGeometry[] }>();
    for (const part of spec.parts) {
      const mat = material(part.color, part.finish);
      const groupKey = part.color * 8 + part.finish;
      let group = groups.get(groupKey);
      if (!group) { group = { material: mat, parts: [] }; groups.set(groupKey, group); }
      group.parts.push(transformedPart(part));
    }
    batches = [];
    for (const group of groups.values()) batches.push(...mergeGroup(group.parts, group.material));
  }
  batchCache.set(key, { batches, refs: 0, createdAt: Date.now() });
  evictUnreferenced();
  return batches;
}

export function clearMicroBatchCache(): void {
  for (const entry of batchCache.values()) entry.batches.forEach((batch) => batch.geometry.dispose());
  batchCache.clear();
}

// Keep shared buffers and materials alive across mounts, including hand swaps.
export function MicroGeometryMesh({
  spec,
  held = false,
  ghost,
}: {
  spec: MicroGeometrySpec;
  held?: boolean;
  ghost?: 'valid' | 'invalid';
}) {
  const { size, min, max } = computeMicroBounds(spec);
  const shadowW = Math.max(0.46, size[0] * 1.06);
  const shadowD = Math.max(0.46, size[2] * 1.06);
  const key = microKey(spec, ghost);
  const batches = useMemo(() => microBatchesFor(spec, ghost), [spec, ghost]);
  useEffect(() => {
    retainMicroBatchKey(key);
    return () => releaseMicroBatchKey(key);
  }, [key]);
  return (
    <group scale={held ? 0.36 : 1}>
      {!held && !ghost && (
        <mesh rotation-x={-Math.PI / 2} position={[(min[0] + max[0]) / 2, 0.012, (min[2] + max[2]) / 2]} scale={[shadowW, shadowD, 1]}>
          <circleGeometry args={[0.5, 24]} />
          <meshBasicMaterial transparent opacity={0.22} color="#3b2d23" depthWrite={false} />
        </mesh>
      )}
      {batches.map((batch, i) => (
        <mesh key={i} dispose={null} castShadow={!ghost && !held} receiveShadow={!ghost} geometry={batch.geometry} material={batch.material} />
      ))}
    </group>
  );
}