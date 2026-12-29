import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { patchTown, useTownStore } from '../state/useTownStore';
import { chunkCenter } from '../types/world';
import { house, library } from './buildings';
import { mergeParts } from './geometry';
import { layoutOf } from './layout';
import { buildingsOfChunk } from './townBuildings';

const BuildingMesh = ({ chunk, buildingId }: { chunk: string; buildingId: string }) => {
  const artifacts = useTownStore((s) => s.artifacts);
  const hauls = useTownStore((s) => s.activeHauls);
  const building = buildingsOfChunk(chunk as `${number}_${number}`).find((b) => b.id === buildingId);
  const artifact = artifacts.find((a) => a.artifactId === `bldg_${buildingId}`);
  const haul = hauls.find((h) => h.artifactId === `bldg_${buildingId}`);
  const geometry = useMemo(() => {
    if (!building) return null;
    const item = layoutOf(chunk as `${number}_${number}`).items[building.itemIndex];
    if (!item) return null;
    const parts = item.kind === 'library' ? library(item) : house(item);
    return mergeParts([...parts.solid, ...parts.glow]);
  }, [building, chunk]);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 }), []);
  useEffect(() => () => {
    geometry?.dispose();
    material.dispose();
  }, [geometry, material]);
  if (!building || !geometry || artifact?.dismantled || (artifact && resolveArtifactPhysics(artifact).durability <= 0)) return null;
  const center = chunkCenter(chunk as `${number}_${number}`);
  const x = haul?.x ?? artifact?.pos?.x ?? center.x + building.x;
  const z = haul?.z ?? artifact?.pos?.z ?? center.z + building.z;
  const rot = haul?.rot ?? artifact?.rot ?? 0;
  const physics = artifact ? resolveArtifactPhysics(artifact) : null;
  const wear = physics ? physics.durability / physics.maxDurability : 1;
  material.color.set(wear < 0.35 ? '#6a5848' : wear < 0.7 ? '#c8b8a4' : '#ffffff');
  const wobble = haul && haul.strain01 > 0.7 ? Math.sin(performance.now() / 40) * 0.03 : 0;
  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[x + wobble, 0, z]}
      rotation={[0, rot, 0]}
      castShadow
      receiveShadow
      onClick={(e) => {
        e.stopPropagation();
        if (artifact) patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    />
  );
};

export const BuildingsLayer = () => {
  const windowKeys = useTownStore((s) => s.window);
  const ids = windowKeys.flatMap((chunk) => buildingsOfChunk(chunk).map((b) => ({ chunk, id: b.id })));
  return (
    <group>
      {ids.map(({ chunk, id }) => <BuildingMesh key={`${chunk}:${id}`} chunk={chunk} buildingId={id} />)}
    </group>
  );
};
