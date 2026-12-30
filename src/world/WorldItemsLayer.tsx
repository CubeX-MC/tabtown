import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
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
        <mesh castShadow>
          {spec?.silhouette === 'crystal' ? <octahedronGeometry args={[0.18, 0]} /> : <dodecahedronGeometry args={[0.17, 0]} />}
          <meshStandardMaterial
            color={color}
            roughness={spec?.emissive ? 0.35 : 0.85}
            metalness={0.06}
            emissive={spec?.emissive ? (spec.glow ?? color) : '#000000'}
            emissiveIntensity={spec?.emissive ? 0.75 : 0}
          />
        </mesh>
        {spec?.emissive && <pointLight color={spec.glow ?? color} intensity={1.1} distance={4.5} decay={2} />}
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

/** 3D/2.5D tangible layer: resource nodes, ground drops, and physical containers grounded on cozy terrain. */
export const WorldItemsLayer = () => {
  const windowChunks = useTownStore((s) => s.window);
  const groundItems = useTownStore((s) => s.groundItems);
  const containers = useTownStore((s) => s.containers);
  const tex = useMemo(shadowTex, []);

  const nodes = useMemo(
    () => windowChunks.flatMap((c) => resourceNodesForChunk(c)),
    [windowChunks],
  );

  return (
    <group name="world-items-layer">
      {nodes.map((node) => {
        const spec = ITEM_VISUALS[node.itemId];
        const y0 = heightAt(node.pos.x, node.pos.z);
        return (
          <group key={node.nodeId} position={[node.pos.x, y0, node.pos.z]}>
            {tex && (
              <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
                <planeGeometry args={[1.1, 1.1]} />
                <meshBasicMaterial map={tex} transparent depthWrite={false} />
              </mesh>
            )}
            <mesh position={[0, 0.26, 0]} castShadow receiveShadow>
              {node.itemId === 'prism_shard' ? (
                <octahedronGeometry args={[0.32, 0]} />
              ) : node.itemId === 'timber' ? (
                <cylinderGeometry args={[0.2, 0.22, 0.65, 7]} />
              ) : (
                <dodecahedronGeometry args={[0.32, 0]} />
              )}
              <meshStandardMaterial
                color={spec.primary}
                roughness={spec.emissive ? 0.35 : 0.9}
                metalness={0.04}
                emissive={spec.emissive ? (spec.glow ?? spec.primary) : '#000000'}
                emissiveIntensity={spec.emissive ? 0.5 : 0}
              />
            </mesh>
          </group>
        );
      })}
      {groundItems.map((item) => (
        <GroundDropMesh key={item.id} item={item} />
      ))}
      {containers.map((box) => (
        <ContainerMesh key={box.id} box={box} />
      ))}
    </group>
  );
};
