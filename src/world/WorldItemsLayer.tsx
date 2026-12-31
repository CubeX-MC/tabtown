import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { useTownStore } from '../state/useTownStore';
import type { GroundItemRecord, PhysicalContainer } from '../types/protocol';
import { buildStorageChestModel } from './artifactModels';
import { heightAt } from './relief';
import { ITEM_VISUALS } from './itemCatalog';
import { COZY_PALETTE } from './palette';

let sharedShadowTex: THREE.CanvasTexture | null = null;
const shadowTex = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  if (sharedShadowTex) return sharedShadowTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, COZY_PALETTE.outline.shadowRgba);
  grad.addColorStop(1, 'rgba(42,32,24,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  sharedShadowTex = new THREE.CanvasTexture(c);
  return sharedShadowTex;
};

const GroundDropMesh = ({ item }: { item: GroundItemRecord }) => {
  const ref = useRef<THREE.Group>(null);
  const spec = item.slot.kind === 'item' ? ITEM_VISUALS[item.slot.itemId] : null;
  const color = spec?.primary ?? '#6fb7b0';
  const y0 = heightAt(item.pos.x, item.pos.z);
  const tex = useMemo(shadowTex, []);

  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.position.y = y0 + 0.28 + Math.sin(clock.elapsedTime * 2.6 + item.pos.x) * 0.06;
    ref.current.rotation.y = clock.elapsedTime * 1.1;
  });

  return (
    <group position={[item.pos.x, 0, item.pos.z]}>
      {tex && (
        <mesh position={[0, y0 + 0.03, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[0.7, 0.7]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} />
        </mesh>
      )}
      <mesh position={[0, y0 + 0.04, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.24, 0.31, 16]} />
        <meshBasicMaterial color={spec?.ringColor ?? '#86d1cc'} transparent opacity={0.75} depthWrite={false} />
      </mesh>
      <group ref={ref}>
        <mesh>
          {spec?.silhouette === 'crystal' ? <octahedronGeometry args={[0.18, 0]} /> : <dodecahedronGeometry args={[0.17, 0]} />}
          <meshStandardMaterial
            color={color}
            roughness={spec?.emissive ? 0.35 : 0.85}
            metalness={0.06}
            emissive={spec?.emissive ? (spec.glow ?? color) : '#000000'}
            emissiveIntensity={spec?.emissive ? 0.75 : 0}
          />
        </mesh>
      </group>
    </group>
  );
};

const CHEST_MATTE = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
const CHEST_BRASS = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 });

const ContainerMesh = ({ box }: { box: PhysicalContainer }) => {
  const y0 = heightAt(box.pos.x, box.pos.z);
  const spec = box.kind === 'lockbox' ? ITEM_VISUALS.lockbox : ITEM_VISUALS.crate;
  const dmgRatio = 1 - Math.max(0, box.durability) / Math.max(1, box.maxDurability);
  const tint = dmgRatio > 0.6 ? '#6b5b4f' : dmgRatio > 0.25 ? '#9c836c' : spec.primary;
  const isLocked = box.durability > 0 && box.lockKind !== 'unlocked';
  const tex = useMemo(shadowTex, []);
  const model = useMemo(() => buildStorageChestModel(tint, isLocked), [tint, isLocked]);
  useEffect(() => () => model.dispose(), [model]);

  return (
    <group position={[box.pos.x, y0, box.pos.z]} rotation-y={box.rotY}>
      {tex && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[1.35, 1.35]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} />
        </mesh>
      )}
      <mesh geometry={model.solid} material={CHEST_MATTE} castShadow receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={CHEST_BRASS} castShadow dispose={null} />}
    </group>
  );
};

type ResourceNode = ReturnType<typeof resourceNodesForChunk>[number];

// 资源点共用几何体与材质缓存；171 个点合并为「每物品类型 1 个实例化网格 + 1 个阴影 + 1 个光环」
const RESOURCE_GEOMETRIES: Record<'crystal' | 'timber' | 'lump', THREE.BufferGeometry> = {
  crystal: new THREE.OctahedronGeometry(0.32, 0),
  timber: new THREE.CylinderGeometry(0.2, 0.22, 0.65, 7),
  lump: new THREE.DodecahedronGeometry(0.32, 0),
};
const resourceMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const resourceMaterialOf = (spec: { id: string; primary: string; emissive?: boolean; glow?: string }): THREE.MeshStandardMaterial => {
  let material = resourceMaterialCache.get(spec.id);
  if (!material) {
    material = new THREE.MeshStandardMaterial({
      color: spec.primary,
      roughness: spec.emissive ? 0.35 : 0.9,
      metalness: 0.04,
      emissive: spec.emissive ? (spec.glow ?? spec.primary) : '#000000',
      emissiveIntensity: spec.emissive ? 0.5 : 0,
    });
    resourceMaterialCache.set(spec.id, material);
  }
  return material;
};
const NODE_SHADOW_GEO = new THREE.PlaneGeometry(1.1, 1.1);
const NODE_SHADOW_MAT = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
let nodeShadowTexSet = false;
const NODE_RING_GEO = new THREE.RingGeometry(0.24, 0.31, 16);
const NODE_RING_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false });

const ResourceNodesBatch = memo(({ nodes }: { nodes: ResourceNode[] }) => {
  const meshes = useMemo(() => {
    const built: THREE.InstancedMesh[] = [];
    if (!nodes.length) return built;
    const byItem = new Map<string, ResourceNode[]>();
    for (const node of nodes) {
      let list = byItem.get(node.itemId);
      if (!list) { list = []; byItem.set(node.itemId, list); }
      list.push(node);
    }
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (const [itemId, list] of byItem) {
      const spec = ITEM_VISUALS[itemId as keyof typeof ITEM_VISUALS];
      if (!spec) continue;
      const geometry = itemId === 'prism_shard' ? RESOURCE_GEOMETRIES.crystal : itemId === 'timber' ? RESOURCE_GEOMETRIES.timber : RESOURCE_GEOMETRIES.lump;
      const mesh = new THREE.InstancedMesh(geometry, resourceMaterialOf(spec), list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      list.forEach((node, i) => {
        dummy.position.set(node.pos.x, heightAt(node.pos.x, node.pos.z) + 0.26, node.pos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      built.push(mesh);
    }
    const tex = shadowTex();
    if (tex && !nodeShadowTexSet) {
      NODE_SHADOW_MAT.map = tex;
      NODE_SHADOW_MAT.needsUpdate = true;
      nodeShadowTexSet = true;
    }
    if (tex) {
      const shadowMesh = new THREE.InstancedMesh(NODE_SHADOW_GEO, NODE_SHADOW_MAT, nodes.length);
      nodes.forEach((node, i) => {
        dummy.position.set(node.pos.x, heightAt(node.pos.x, node.pos.z) + 0.03, node.pos.z);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.updateMatrix();
        shadowMesh.setMatrixAt(i, dummy.matrix);
      });
      shadowMesh.instanceMatrix.needsUpdate = true;
      shadowMesh.renderOrder = 0;
      shadowMesh.computeBoundingSphere();
      built.push(shadowMesh);
    }
    const ringMesh = new THREE.InstancedMesh(NODE_RING_GEO, NODE_RING_MAT, nodes.length);
    nodes.forEach((node, i) => {
      dummy.position.set(node.pos.x, heightAt(node.pos.x, node.pos.z) + 0.04, node.pos.z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      ringMesh.setMatrixAt(i, dummy.matrix);
      color.set(ITEM_VISUALS[node.itemId as keyof typeof ITEM_VISUALS]?.ringColor ?? '#86d1cc');
      ringMesh.setColorAt(i, color);
    });
    ringMesh.instanceMatrix.needsUpdate = true;
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    ringMesh.renderOrder = 1;
    ringMesh.computeBoundingSphere();
    built.push(ringMesh);
    return built;
  }, [nodes]);
  useEffect(() => () => { for (const mesh of meshes) mesh.dispose(); }, [meshes]);
  return <>{meshes.map((mesh, i) => <primitive key={i} object={mesh} />)}</>;
});
ResourceNodesBatch.displayName = 'ResourceNodesBatch';

/** 3D/2.5D tangible layer: resource nodes, ground drops, and physical containers grounded on cozy terrain. */
export const WorldItemsLayer = () => {
  const windowChunks = useTownStore((s) => s.window);
  const groundItems = useTownStore((s) => s.groundItems);
  const containers = useTownStore((s) => s.containers);

  const nodes = useMemo(
    () => windowChunks.flatMap((c) => resourceNodesForChunk(c)),
    [windowChunks],
  );

  return (
    <group name="world-items-layer">
      <ResourceNodesBatch nodes={nodes} />
      {groundItems.map((item) => (
        <GroundDropMesh key={item.id} item={item} />
      ))}
      {containers.map((box) => (
        <ContainerMesh key={box.id} box={box} />
      ))}
    </group>
  );
};
