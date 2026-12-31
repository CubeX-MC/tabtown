import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { usePropHaulTransform } from './haulAnimator';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { PrefabId, SemanticArtifact } from '../types/protocol';
import { PREFABS, RITUAL_PREFABS } from '../types/world';
import { FountainWater } from './FountainWater';
import { box, glowMaterial, mergeParts } from './geometry';
import {
  bellTowerParts,
  boardParts,
  fountainParts,
  mergeLandmarkGlow,
  mergeLandmarkSolid,
  noteBoxParts,
  portalParts,
  stallParts,
} from './landmarkGeometry';
import { buildPrefab } from './prefabs';
import { heightAt } from './relief';
import { isPortalArtifact } from './directActions';
import { ResonanceBell } from './ResonanceBell';

const PREFAB_KINDS = new Set<string>(['bench', 'lamp', 'tree', 'signpost', 'stall', 'cube_block', 'lighthouse', 'knowledge_pavilion', 'portal_gate', 'sculpture', 'native_cradle']);
const RITUAL_SET = new Set<string>(RITUAL_PREFABS);
const DROPLETS = 130;

const fenceGeo = (length: number) => {
  const posts = Math.round(length / 1.75) + 1;
  return mergeParts([
    ...[0.45, 0.85].map((y) => box(length, 0.1, 0.07, '#c9a77a', { at: [0, y, 0] })),
    ...Array.from({ length: posts }, (_, i) =>
      box(0.14, 1.1, 0.14, '#c9a77a', { at: [-length / 2 + (i * length) / Math.max(1, posts - 1), 0.55, 0] })),
  ]);
};

const FountainLifeLocal = ({ lastWishAt }: { lastWishAt: number }) => {
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const wishRing = useRef<THREE.Mesh>(null);
  const wishMat = useRef<THREE.MeshBasicMaterial>(null);
  const water = useRef<THREE.InstancedMesh>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const { directPeers } = useTownStore.getState().network;
    const energy = Math.min(1, 0.15 + directPeers * 0.12);
    if (ring.current) ring.current.opacity = energy * (0.55 + 0.35 * Math.sin(t * (1 + energy * 4)));
    if (wishRing.current && wishMat.current) {
      const age = Date.now() - lastWishAt;
      const life = age / 2_400;
      wishRing.current.visible = lastWishAt > 0 && life >= 0 && life < 1;
      if (wishRing.current.visible) {
        wishRing.current.scale.setScalar(1 + life * 4.2);
        wishMat.current.opacity = 0.85 * (1 - life);
      }
    }
    const mesh = water.current;
    if (!mesh) return;
    for (let i = 0; i < DROPLETS; i += 1) {
      const life = (t * 0.7 + i / DROPLETS) % 1;
      const angle = i * 2.399;
      const reach = life * (i % 2 ? 1.1 : 2.4);
      const y = 2.9 + life * 2.6 - life * life * (i % 2 ? 3.2 : 4.9);
      matrix.makeScale(1 - life * 0.5, 1, 1 - life * 0.5);
      matrix.setPosition(Math.cos(angle) * reach, y, Math.sin(angle) * reach);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <mesh position={[0, 0.09, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[4.4, 5, 48]} />
        <meshBasicMaterial ref={ring} color="#ffd27a" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={wishRing} position={[0, 0.14, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.9, 1.05, 48]} />
        <meshBasicMaterial ref={wishMat} color="#ffe28c" transparent opacity={0} depthWrite={false} toneMapped={false} />
      </mesh>
      <instancedMesh ref={water} args={[undefined, undefined, DROPLETS]} frustumCulled={false}>
        <icosahedronGeometry args={[0.045, 0]} />
        <meshBasicMaterial color="#d9f1f3" transparent opacity={0.8} />
      </instancedMesh>
    </>
  );
};

const PROP_WEAR_FULL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#ffffff' });
const PROP_WEAR_WORN = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#c8b8a4' });
const PROP_WEAR_CRIT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#6a5848' });
const LAMP_BULB_GEO = new THREE.SphereGeometry(0.17, 10, 8);
const LAMP_BULB_MAT = new THREE.MeshBasicMaterial({ color: '#ffe2ab', toneMapped: false });

// 同 prefab 的几何体缓存（跨实例共享；不随组件卸载销毁），重复的路灯/门拱/栅栏不再各建一份。
interface PropGeometry { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry | null; }
const propGeometryCache = new Map<string, PropGeometry>();
const propCacheKey = (kind: string, artifactId: string): string =>
  kind === 'fence' ? (artifactId.endsWith('_21') || artifactId.endsWith('_23') ? 'fence:short' : 'fence:long') : kind;
const propGeometryOf = (kind: string, cacheKey: string): PropGeometry => {
  const hit = propGeometryCache.get(cacheKey);
  if (hit) return hit;
  let built: PropGeometry;
  if (kind === 'fence') built = { solid: fenceGeo(cacheKey === 'fence:short' ? 9.8 : 21), glow: null };
  else if (kind === 'fountain') built = { solid: mergeLandmarkSolid(fountainParts()), glow: null };
  else if (kind === 'board') built = { solid: mergeLandmarkSolid(boardParts()), glow: null };
  else if (kind === 'bell') built = { solid: mergeLandmarkSolid(bellTowerParts()), glow: null };
  else if (kind === 'notebox') { const parts = noteBoxParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (kind === 'portal_arch' || kind === 'portal') { const parts = portalParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (kind === 'stall') { const parts = stallParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (PREFAB_KINDS.has(kind)) built = { solid: buildPrefab(kind as PrefabId, PREFABS[kind as PrefabId]?.defaultColor ?? '#a8683f'), glow: null };
  else built = { solid: buildPrefab('bench', '#a8683f'), glow: null };
  propGeometryCache.set(cacheKey, built);
  return built;
};
const wearTierOf = (artifact: SemanticArtifact): number => {
  const physics = resolveArtifactPhysics(artifact);
  const wear = physics.durability / Math.max(1, physics.maxDurability);
  return wear < 0.35 ? 2 : wear < 0.7 ? 1 : 0;
};
const wearMaterial = (tier: number): THREE.MeshStandardMaterial => (tier === 2 ? PROP_WEAR_CRIT : tier === 1 ? PROP_WEAR_WORN : PROP_WEAR_FULL);

const clickProp = (event: { instanceId?: number; stopPropagation: () => void }, items: readonly SemanticArtifact[]): void => {
  if (useTownStore.getState().cameraMode !== '2.5d') return;
  event.stopPropagation();
  const artifact = items[event.instanceId ?? 0];
  if (!artifact) return;
  if (isPortalArtifact(artifact)) {
    patchTown({ panel: 'portal', inspectedArtifactId: null, inspectedId: null, mediaStationId: null, stationModalId: null });
    return;
  }
  patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null, mediaStationId: null });
};

interface PropBatch { mesh: THREE.InstancedMesh; items: SemanticArtifact[]; }

const BatchedProps = memo(({ batches }: { batches: PropBatch[] }) => {
  useEffect(() => () => { for (const batch of batches) batch.mesh.dispose(); }, [batches]);
  return (
    <>
      {batches.map((batch, i) => (
        <primitive key={i} object={batch.mesh} onClick={(event: { instanceId?: number; stopPropagation: () => void }) => clickProp(event, batch.items)} />
      ))}
    </>
  );
});
BatchedProps.displayName = 'BatchedProps';

const INDIVIDUAL_PROP_KINDS = new Set(['fountain', 'bell']);

const PropMesh = memo(({ artifact }: { artifact: SemanticArtifact }) => {
  const kind = artifact.propKind ?? '';
  const x = artifact.pos?.x ?? 0;
  const z = artifact.pos?.z ?? 0;
  const rot = artifact.rot ?? 0;
  // hooks 必须无条件调用；不可见的 prop 不挂载节点（node 为空时驱动器跳过）。
  const groupRef = usePropHaulTransform(artifact.artifactId, x, z, rot, artifact.physics?.footprintRadiusM ?? 0.85);
  const cacheKey = propCacheKey(kind, artifact.artifactId);
  const { solid: geometry, glow: glowGeo } = propGeometryOf(kind, cacheKey);

  if (!artifact.pos || artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) return null;
  const material = wearMaterial(wearTierOf(artifact));
  const lampOff = kind === 'lamp' && (artifact.activityKind === 'off' || artifact.stateText === 'off');
  const y = heightAt(x, z);

  return (
    <group
      ref={groupRef}
      position={[x, y, z]}
      rotation={[0, rot, 0]}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d') return;
        e.stopPropagation();
        if (isPortalArtifact(artifact)) {
          patchTown({ panel: 'portal', inspectedArtifactId: null, inspectedId: null, mediaStationId: null, stationModalId: null });
          return;
        }
        patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null, mediaStationId: null });
      }}
    >
      <mesh geometry={geometry} material={material} castShadow={kind !== 'fence'} receiveShadow dispose={null} />
      {glowGeo && <mesh geometry={glowGeo} material={glowMaterial} dispose={null} />}
      {kind === 'lamp' && !lampOff && (
        <mesh position={[0, 3.05, 0]}>
          <sphereGeometry args={[0.17, 10, 8]} />
          <meshBasicMaterial color="#ffe2ab" toneMapped={false} />
        </mesh>
      )}
      {kind === 'fountain' && (
        <>
          <FountainWater />
          <FountainLifeLocal lastWishAt={artifact.lastActionVerb === 'wish' ? artifact.lastMutatedAt : 0} />
        </>
      )}
      {kind === 'bell' && <ResonanceBell x={0} z={0} />}
    </group>
  );
});
PropMesh.displayName = 'PropMesh';

export const UnifiedPropsLayer = () => {
  const artifacts = useTownStore((s) => s.artifacts);
  const haulingKey = useTownStore((s) => s.activeHauls.map((h) => h.artifactId).join('|'));
  const haulingSet = useMemo(() => new Set(haulingKey ? haulingKey.split('|') : []), [haulingKey]);
  const props = useMemo(() => artifacts.filter((a) => {
    if (!a.propKind || a.parentKind !== 'chunk_ground') return false;
    // Legacy ritual prefabs & signed signposts keep their specialized visuals in PlacedPropsLayer (zero duplicate overlap).
    if (a.artifactId.startsWith('prop_') && (RITUAL_SET.has(a.propKind) || a.propKind === 'signpost')) return false;
    return true;
  }), [artifacts]);

  // 静止的同 prefab 道具按（几何缓存键 + 磨损档）合并为一个 InstancedMesh；搬运中的回退为独立节点以播放动画。
  const { batches, individuals } = useMemo(() => {
    const groups = new Map<string, { kind: string; cacheKey: string; tier: number; items: SemanticArtifact[] }>();
    const lone: SemanticArtifact[] = [];
    for (const artifact of props) {
      const kind = artifact.propKind ?? '';
      if (!artifact.pos || INDIVIDUAL_PROP_KINDS.has(kind) || haulingSet.has(artifact.artifactId)) { lone.push(artifact); continue; }
      const cacheKey = propCacheKey(kind, artifact.artifactId);
      const tier = wearTierOf(artifact);
      const key = `${cacheKey}|${tier}`;
      let group = groups.get(key);
      if (!group) { group = { kind, cacheKey, tier, items: [] }; groups.set(key, group); }
      group.items.push(artifact);
    }
    const built: PropBatch[] = [];
    const dummy = new THREE.Object3D();
    for (const group of groups.values()) {
      const geo = propGeometryOf(group.kind, group.cacheKey);
      const mesh = new THREE.InstancedMesh(geo.solid, wearMaterial(group.tier), group.items.length);
      mesh.castShadow = group.kind !== 'fence';
      mesh.receiveShadow = true;
      group.items.forEach((artifact, i) => {
        const pos = artifact.pos!;
        dummy.position.set(pos.x, heightAt(pos.x, pos.z), pos.z);
        dummy.rotation.set(0, artifact.rot ?? 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      built.push({ mesh, items: group.items });
      if (geo.glow) {
        const glowMesh = new THREE.InstancedMesh(geo.glow, glowMaterial, group.items.length);
        glowMesh.instanceMatrix.array.set(mesh.instanceMatrix.array as Float32Array);
        glowMesh.instanceMatrix.needsUpdate = true;
        glowMesh.computeBoundingSphere();
        built.push({ mesh: glowMesh, items: group.items });
      }
    }
    const litLamps = props.filter((a) => a.propKind === 'lamp' && a.pos && !haulingSet.has(a.artifactId) && !(a.activityKind === 'off' || a.stateText === 'off'));
    if (litLamps.length) {
      const bulbs = new THREE.InstancedMesh(LAMP_BULB_GEO, LAMP_BULB_MAT, litLamps.length);
      litLamps.forEach((artifact, i) => {
        const pos = artifact.pos!;
        dummy.position.set(pos.x, heightAt(pos.x, pos.z) + 3.05, pos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        bulbs.setMatrixAt(i, dummy.matrix);
      });
      bulbs.instanceMatrix.needsUpdate = true;
      bulbs.computeBoundingSphere();
      built.push({ mesh: bulbs, items: litLamps });
    }
    return { batches: built, individuals: lone };
  }, [props, haulingSet]);

  return (
    <group>
      <BatchedProps batches={batches} />
      {individuals.map((artifact) => <PropMesh key={artifact.artifactId} artifact={artifact} />)}
    </group>
  );
};
