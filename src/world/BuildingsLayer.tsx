import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { house, library } from './buildings';
import { BoundedLruCache } from './boundedCache';
import { glowMaterial, mergeParts } from './geometry';
import { useBuildingHaulTransform } from './haulAnimator';
import { layoutOf } from './layout';
import { buildingsOfChunk } from './townBuildings';

const WEAR_MAT_FULL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#ffffff' });
const WEAR_MAT_WORN = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#c8b8a4' });
const WEAR_MAT_CRIT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#6a5848' });
const wearMaterial = (tier: number): THREE.MeshStandardMaterial => (tier === 2 ? WEAR_MAT_CRIT : tier === 1 ? WEAR_MAT_WORN : WEAR_MAT_FULL);

interface BuildingGeometry { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry | null; }
/**
 * P3.4：建筑几何按 LRU 上限（覆盖 3×3 区块窗口的建筑数量，约 9 块 × 若干栋）常驻；
 * 淘汰时 dispose()，之后再次访问会按需重建。
 */
const BUILDING_GEOMETRY_CACHE_LIMIT = 128;
const buildingGeometryCache = new BoundedLruCache<string, BuildingGeometry | null>(
  BUILDING_GEOMETRY_CACHE_LIMIT,
  (built) => {
    if (!built) return;
    built.solid.dispose();
    built.glow?.dispose();
  },
);
const buildingGeometryOf = (chunk: ChunkKey, buildingId: string): BuildingGeometry | null => {
  const key = `${chunk}|${buildingId}`;
  if (buildingGeometryCache.has(key)) return buildingGeometryCache.get(key) ?? null;
  const building = buildingsOfChunk(chunk).find((b) => b.id === buildingId);
  const item = building ? layoutOf(chunk).items[building.itemIndex] : undefined;
  let built: BuildingGeometry | null = null;
  if (item) {
    const parts = item.kind === 'library' ? library(item) : house(item);
    built = {
      solid: mergeParts(parts.solid),
      glow: parts.glow.length ? mergeParts(parts.glow) : null,
    };
  }
  buildingGeometryCache.set(key, built);
  return built;
};

const BuildingMesh = memo(({ chunk, buildingId }: { chunk: string; buildingId: string }) => {
  const artifactKey = `bldg_${buildingId}`;
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === artifactKey));
  const building = buildingsOfChunk(chunk as ChunkKey).find((b) => b.id === buildingId);
  const center = chunkCenter(chunk as ChunkKey);
  const x = artifact?.pos?.x ?? center.x + (building?.x ?? 0);
  const z = artifact?.pos?.z ?? center.z + (building?.z ?? 0);
  const rot = artifact?.rot ?? 0;
  const groupRef = useBuildingHaulTransform(artifactKey, x, z, rot);
  // P3.4：BuildingMesh 若直接渲染缓存几何，LRU 淘汰会 dispose 仍在屏幕上的几何。
  // 与批量路径（transformedClone）一致：这里持有自有克隆，卸载时释放；缓存只作几何源。
  const geo = useMemo(() => {
    const built = buildingGeometryOf(chunk as ChunkKey, buildingId);
    if (!built) return null;
    return { solid: built.solid.clone(), glow: built.glow ? built.glow.clone() : null };
  }, [chunk, buildingId]);
  useEffect(() => () => { geo?.solid.dispose(); geo?.glow?.dispose(); }, [geo]);
  if (!building || !geo || artifact?.dismantled || (artifact && resolveArtifactPhysics(artifact).durability <= 0)) return null;
  const physics = artifact ? resolveArtifactPhysics(artifact) : null;
  const wear = physics ? physics.durability / Math.max(1, physics.maxDurability) : 1;
  const material = wear < 0.35 ? WEAR_MAT_CRIT : wear < 0.7 ? WEAR_MAT_WORN : WEAR_MAT_FULL;
  return (
    <group
      ref={groupRef}
      position={[x, 0, z]}
      rotation={[0, rot, 0]}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d') return;
        e.stopPropagation();
        if (artifact) patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    >
      <mesh geometry={geo.solid} material={material} castShadow receiveShadow dispose={null} />
      {geo.glow && <mesh geometry={geo.glow} material={glowMaterial} dispose={null} />}
    </group>
  );
});
BuildingMesh.displayName = 'BuildingMesh';

interface BuildingClickEntry { artifactId?: string; x: number; z: number; radius: number; }
interface BuildingBatch { mesh: THREE.Mesh; entries: BuildingClickEntry[]; }

const clickBuilding = (event: { point?: { x: number; z: number }; stopPropagation: () => void }, entries: BuildingClickEntry[]): void => {
  if (useTownStore.getState().cameraMode !== '2.5d') return;
  event.stopPropagation();
  if (!event.point) return;
  let best: BuildingClickEntry | undefined;
  let bestDist = Infinity;
  for (const entry of entries) {
    const dist = Math.hypot(event.point.x - entry.x, event.point.z - entry.z);
    if (dist <= entry.radius && dist < bestDist) { best = entry; bestDist = dist; }
  }
  if (best?.artifactId) patchTown({ inspectedArtifactId: best.artifactId, inspectedId: null });
};

const BatchedBuildings = memo(({ batches }: { batches: BuildingBatch[] }) => {
  useEffect(() => () => { for (const batch of batches) batch.mesh.geometry.dispose(); }, [batches]);
  return (
    <>
      {batches.map((batch, i) => (
        <primitive key={i} object={batch.mesh} onClick={(event: { point?: { x: number; z: number }; stopPropagation: () => void }) => clickBuilding(event, batch.entries)} />
      ))}
    </>
  );
});
BatchedBuildings.displayName = 'BatchedBuildings';

const transformedClone = (geometry: THREE.BufferGeometry, x: number, z: number, rot: number): THREE.BufferGeometry => {
  const clone = geometry.clone();
  if (rot) clone.rotateY(rot);
  clone.translate(x, 0, z);
  return clone;
};

export const BuildingsLayer = () => {
  const windowKeys = useTownStore((s) => s.window);
  // 只订阅建筑相关字段的签名，避免任何非建筑 artifact 变化都触发整层重渲染
  const buildingSig = useTownStore((s) => {
    let sig = '';
    for (const a of s.artifacts) {
      if (!a.buildingKind) continue;
      sig += `${a.artifactId}|${a.pos?.x ?? ''}|${a.pos?.z ?? ''}|${a.rot ?? ''}|${a.dismantled ? 1 : 0}|${a.physics?.durability ?? ''};`;
    }
    return sig;
  });
  const haulingKey = useTownStore((s) => s.activeHauls.map((h) => h.artifactId).join('|'));
  const haulingSet = useMemo(() => new Set(haulingKey ? haulingKey.split('|') : []), [haulingKey]);

  const { batches, individual } = useMemo(() => {
    const artifacts = useTownStore.getState().artifacts;
    const artifactMap = new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]));
    const groups = new Map<string, { tier: number; clones: THREE.BufferGeometry[]; entries: BuildingClickEntry[] }>();
    const glowClones: THREE.BufferGeometry[] = [];
    const glowEntries: BuildingClickEntry[] = [];
    const lone: { chunk: string; buildingId: string }[] = [];
    for (const chunk of windowKeys) {
      const center = chunkCenter(chunk);
      for (const building of buildingsOfChunk(chunk)) {
        const artifactId = `bldg_${building.id}`;
        const artifact = artifactMap.get(artifactId);
        if (artifact && (artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0)) continue;
        if (haulingSet.has(artifactId)) {
          lone.push({ chunk, buildingId: building.id });
          continue;
        }
        const geo = buildingGeometryOf(chunk, building.id);
        if (!geo) continue;
        const x = artifact?.pos?.x ?? center.x + building.x;
        const z = artifact?.pos?.z ?? center.z + building.z;
        const rot = artifact?.rot ?? 0;
        const physics = artifact ? resolveArtifactPhysics(artifact) : null;
        const wear = physics ? physics.durability / Math.max(1, physics.maxDurability) : 1;
        const tier = wear < 0.35 ? 2 : wear < 0.7 ? 1 : 0;
        const entry: BuildingClickEntry = { artifactId, x, z, radius: Math.max(2.2, Math.max(building.w, building.d) * 0.72) };
        let group = groups.get(String(tier));
        if (!group) { group = { tier, clones: [], entries: [] }; groups.set(String(tier), group); }
        group.clones.push(transformedClone(geo.solid, x, z, rot));
        group.entries.push(entry);
        if (geo.glow) {
          glowClones.push(transformedClone(geo.glow, x, z, rot));
          glowEntries.push(entry);
        }
      }
    }
    const built: BuildingBatch[] = [];
    for (const group of groups.values()) {
      const merged = group.clones.length > 1 ? mergeGeometries(group.clones, false) : group.clones[0]!;
      if (merged) {
        if (merged !== group.clones[0]) group.clones.forEach((clone) => clone.dispose());
        const mesh = new THREE.Mesh(merged, wearMaterial(group.tier));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.geometry.computeBoundingSphere();
        built.push({ mesh, entries: group.entries });
      } else {
        // 几何属性不一致时退回逐栋独立网格，保证不显示异常
        group.clones.forEach((clone, i) => {
          const mesh = new THREE.Mesh(clone, wearMaterial(group.tier));
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          built.push({ mesh, entries: [group.entries[i]!] });
        });
      }
    }
    if (glowClones.length) {
      const merged = glowClones.length > 1 ? mergeGeometries(glowClones, false) : glowClones[0]!;
      if (merged) {
        if (merged !== glowClones[0]) glowClones.forEach((clone) => clone.dispose());
        const mesh = new THREE.Mesh(merged, glowMaterial);
        mesh.geometry.computeBoundingSphere();
        built.push({ mesh, entries: glowEntries });
      } else {
        glowClones.forEach((clone, i) => {
          const mesh = new THREE.Mesh(clone, glowMaterial);
          built.push({ mesh, entries: [glowEntries[i]!] });
        });
      }
    }
    return { batches: built, individual: lone };
  }, [windowKeys, buildingSig, haulingSet]);

  return (
    <group>
      <BatchedBuildings batches={batches} />
      {individual.map(({ chunk, buildingId }) => <BuildingMesh key={`${chunk}:${buildingId}`} chunk={chunk} buildingId={buildingId} />)}
    </group>
  );
};
