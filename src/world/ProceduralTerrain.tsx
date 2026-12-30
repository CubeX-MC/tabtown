import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { PondWater } from './FountainWater';
import { air, isRichFinish } from './atmosphere';
import { layoutOf } from './layout';
import { leafCardMaterial, leafCards } from './leafCards';
import { MILL_HUB, millSails } from './wonders';
import { foliageMaterial, glowMaterial, mergeParts, setWind, structureMaterial } from './geometry';
import { groundMaterial } from './groundMaterial';
import { POND_DEPTH } from './relief';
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

export const ProceduralTerrain = ({ hasLeafCards }: { hasLeafCards: boolean }) => {
  const chunks = useTownStore((s) => s.window);
  const isStill = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  useFrame(({ clock }) => {
    if (!isStill) setWind(clock.elapsedTime);
  });
  return (
    <>
      {chunks.map((chunk) => <Chunk key={chunk} chunk={chunk} hasLeafCards={hasLeafCards} />)}
    </>
  );
};
