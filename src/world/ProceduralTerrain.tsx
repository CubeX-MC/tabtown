import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTownStore } from '../state/useTownStore';
import { setWind } from './geometry';
import { ResonanceBell } from './ResonanceBell';

const DROPLETS = 130;

/** 喷泉水花与地面光环：在线节点越多，光环越亮、脉动越快 */
const FountainLife = () => {
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const water = useRef<THREE.InstancedMesh>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const { directPeers } = useTownStore.getState().network;
    const energy = Math.min(1, 0.15 + directPeers * 0.12);
    if (ring.current) ring.current.opacity = energy * (0.55 + 0.35 * Math.sin(t * (1 + energy * 4)));
    const mesh = water.current;
    if (!mesh) return;
    for (let i = 0; i < DROPLETS; i += 1) {
      const life = (t * 0.7 + i / DROPLETS) % 1;
      const angle = i * 2.399;
      const reach = life * (i % 2 ? 1.1 : 2.4);
      const y = 3.2 + life * 2.2 - life * life * (i % 2 ? 3.2 : 4.9);
      matrix.makeScale(1 - life * 0.5, 1, 1 - life * 0.5);
      matrix.setPosition(Math.cos(angle) * reach, y, Math.sin(angle) * reach);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <mesh position={[0.5, 0.09, 0.5]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[4.4, 5, 48]} />
        <meshBasicMaterial ref={ring} color="#ffd27a" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <instancedMesh ref={water} args={[undefined, undefined, DROPLETS]} frustumCulled={false}>
        <boxGeometry args={[0.1, 0.1, 0.1]} />
        <meshBasicMaterial color="#d9f1f3" transparent opacity={0.82} />
      </instancedMesh>
    </>
  );
};

/**
 * v3 Pure-Geometric World FX layer.
 * Static PlaneGeometry ground, low-poly trees, round FountainWater disc, and non-voxel
 * houses/landmarks have been retired into `FullVoxelWorldLayer` so the entire world shares
 * one unified geometric-block protocol. Only animated civic FX (fountain spray, resonance bell) remain here.
 */
export const ProceduralTerrain = (_props: { hasLeafCards: boolean }) => {
  const chunks = useTownStore((s) => s.window);
  const isStill = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  useFrame(({ clock }) => {
    if (!isStill) setWind(clock.elapsedTime);
  });
  return (
    <>
      {chunks.includes('0_0') && <FountainLife />}
      {chunks.includes('0_0') && <ResonanceBell />}
    </>
  );
};
