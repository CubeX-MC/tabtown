import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { lerpAngle } from '../app/haulRuntime';
import { patchTown, useTownStore } from '../state/useTownStore';
import { chunkCenter } from '../types/world';
import { house, library } from './buildings';
import { glowMaterial, mergeParts } from './geometry';
import { layoutOf } from './layout';
import { buildingsOfChunk } from './townBuildings';

const WEAR_MAT_FULL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#ffffff' });
const WEAR_MAT_WORN = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#c8b8a4' });
const WEAR_MAT_CRIT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: '#6a5848' });

const BuildingMesh = memo(({ chunk, buildingId }: { chunk: string; buildingId: string }) => {
  const artifactKey = `bldg_${buildingId}`;
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === artifactKey));
  const groupRef = useRef<THREE.Group>(null);
  const building = buildingsOfChunk(chunk as `${number}_${number}`).find((b) => b.id === buildingId);
  const yawRef = useRef(artifact?.rot ?? 0);
  const { solidGeo, glowGeo } = useMemo(() => {
    if (!building) return { solidGeo: null, glowGeo: null };
    const item = layoutOf(chunk as `${number}_${number}`).items[building.itemIndex];
    if (!item) return { solidGeo: null, glowGeo: null };
    const parts = item.kind === 'library' ? library(item) : house(item);
    return {
      solidGeo: mergeParts(parts.solid),
      glowGeo: parts.glow.length ? mergeParts(parts.glow) : null,
    };
  }, [building, chunk]);
  useEffect(() => () => {
    solidGeo?.dispose();
    glowGeo?.dispose();
  }, [solidGeo, glowGeo]);
  useFrame((_, dt) => {
    const g = groupRef.current;
    if (!g || !building) return;
    const haul = useTownStore.getState().activeHauls.find((h) => h.artifactId === artifactKey);
    const center = chunkCenter(chunk as `${number}_${number}`);
    const x = haul?.x ?? artifact?.pos?.x ?? center.x + building.x;
    const z = haul?.z ?? artifact?.pos?.z ?? center.z + building.z;
    const targetRot = haul?.rot ?? artifact?.rot ?? 0;
    const alpha = haul ? 1 - Math.exp(-Math.min(dt, 0.08) * 10) : 1;
    yawRef.current = lerpAngle(yawRef.current, targetRot, alpha);
    const straining = !!haul && (haul.strain01 > 0.7 || (haul.strainWobbleUntil ?? 0) > Date.now());
    const wobble = straining ? Math.sin(performance.now() / 36) * 0.036 : 0;
    g.position.set(x + wobble, 0, z);
    g.rotation.y = yawRef.current;
  });
  if (!building || !solidGeo || artifact?.dismantled || (artifact && resolveArtifactPhysics(artifact).durability <= 0)) return null;
  const center = chunkCenter(chunk as `${number}_${number}`);
  const x = artifact?.pos?.x ?? center.x + building.x;
  const z = artifact?.pos?.z ?? center.z + building.z;
  const rot = artifact?.rot ?? 0;
  const physics = artifact ? resolveArtifactPhysics(artifact) : null;
  const wear = physics ? physics.durability / physics.maxDurability : 1;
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
      <mesh geometry={solidGeo} material={material} castShadow receiveShadow dispose={null} />
      {glowGeo && <mesh geometry={glowGeo} material={glowMaterial} dispose={null} />}
    </group>
  );
});
BuildingMesh.displayName = 'BuildingMesh';

export const BuildingsLayer = () => {
  const windowKeys = useTownStore((s) => s.window);
  const ids = windowKeys.flatMap((chunk) => buildingsOfChunk(chunk).map((b) => ({ chunk, id: b.id })));
  return (
    <group>
      {ids.map(({ chunk, id }) => <BuildingMesh key={`${chunk}:${id}`} chunk={chunk} buildingId={id} />)}
    </group>
  );
};
