import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { FountainWater, PondWater } from './FountainWater';
import { air, isRichFinish } from './atmosphere';
import { layoutOf } from './layout';
import { leafCardMaterial, leafCards } from './leafCards';
import { MILL_HUB, millSails } from './wonders';
import { foliageMaterial, glowMaterial, mergeParts, setWind, structureMaterial } from './geometry';
import { groundMaterial } from './groundMaterial';
import { POND_DEPTH } from './relief';
import { ResonanceBell } from './ResonanceBell';
import { buildChunkGeometry } from './terrainGeometry';

const Chunk = memo(({ chunk, hasLeafCards }: { chunk: ChunkKey; hasLeafCards: boolean }) => {
  const geometry = useMemo(() => {
    const built = buildChunkGeometry(chunk);
    return hasLeafCards ? { ...built, leaves: leafCards(built.foliage) } : { ...built, leaves: null };
  }, [chunk, hasLeafCards]);
  const { wonder } = layoutOf(chunk);
  useEffect(() => () => {
    Object.values(geometry).forEach((g) => g?.dispose());
  }, [geometry]);
  const { x, z } = chunkCenter(chunk);
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={geometry.ground} material={groundMaterial} receiveShadow />
      <mesh geometry={geometry.solid} material={structureMaterial} castShadow receiveShadow />
      <mesh geometry={geometry.foliage} material={foliageMaterial} castShadow receiveShadow />
      {geometry.leaves && <mesh geometry={geometry.leaves} material={leafCardMaterial()} castShadow receiveShadow />}
      <mesh geometry={geometry.glow} material={glowMaterial} />
      {wonder?.kind === 'pond' && isRichFinish() && <PondWater x={wonder.x} y={-POND_DEPTH * 0.32 + 0.012} z={wonder.z} />}
      {wonder?.kind === 'windmill' && <MillSails x={wonder.x} z={wonder.z} />}
    </group>
  );
});
Chunk.displayName = 'Chunk';

/** 风车慢慢转 */
const MillSails = ({ x, z }: { x: number; z: number }) => {
  const mesh = useRef<THREE.Mesh>(null);
  const geometry = useMemo(() => mergeParts(millSails()), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => void (mesh.current && (mesh.current.rotation.z = -air.time.value * 0.45)));
  const [hx, hy, hz] = MILL_HUB;
  return <mesh ref={mesh} geometry={geometry} material={structureMaterial} position={[x + hx, hy, z + hz]} castShadow />;
};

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
      <instancedMesh ref={water} args={[undefined, undefined, DROPLETS]} frustumCulled={false}>
        <icosahedronGeometry args={[0.045, 0]} />
        <meshBasicMaterial color="#d9f1f3" transparent opacity={0.8} />
      </instancedMesh>
    </>
  );
};

export const ProceduralTerrain = ({ hasLeafCards }: { hasLeafCards: boolean }) => {
  const chunks = useTownStore((s) => s.window);
  const isStill = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  useFrame(({ clock }) => {
    if (!isStill) setWind(clock.elapsedTime);
  });
  return (
    <>
      {chunks.map((chunk) => <Chunk key={chunk} chunk={chunk} hasLeafCards={hasLeafCards} />)}
      {chunks.includes('0_0') && <FountainLife />}
      {chunks.includes('0_0') && <FountainWater />}
      {chunks.includes('0_0') && <ResonanceBell />}
    </>
  );
};
