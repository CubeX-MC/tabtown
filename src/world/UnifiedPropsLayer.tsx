import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { PrefabId, SemanticArtifact } from '../types/protocol';
import { PREFABS } from '../types/world';
import { box, mergeParts } from './geometry';
import { buildPrefab } from './prefabs';
import { heightAt } from './relief';

const PREFAB_KINDS = new Set<string>(['bench', 'lamp', 'tree', 'signpost', 'stall', 'cube_block', 'lighthouse', 'knowledge_pavilion', 'portal_gate', 'sculpture', 'native_cradle']);

const fenceGeo = (length: number) => {
  const posts = Math.round(length / 1.75) + 1;
  return mergeParts([
    ...[0.45, 0.85].map((y) => box(length, 0.1, 0.07, '#c9a77a', { at: [0, y, 0] })),
    ...Array.from({ length: posts }, (_, i) =>
      box(0.14, 1.1, 0.14, '#c9a77a', { at: [-length / 2 + (i * length) / Math.max(1, posts - 1), 0.55, 0] })),
  ]);
};

const PropMesh = ({ artifact }: { artifact: SemanticArtifact }) => {
  const haul = useTownStore((s) => s.activeHauls.find((h) => h.artifactId === artifact.artifactId));
  const kind = artifact.propKind ?? '';
  const geometry = useMemo(() => {
    if (kind === 'fence') return fenceGeo(artifact.artifactId.endsWith('_21') || artifact.artifactId.endsWith('_23') ? 9.8 : 21);
    if (PREFAB_KINDS.has(kind)) return buildPrefab(kind as PrefabId, PREFABS[kind as PrefabId]?.defaultColor ?? '#a8683f');
    return buildPrefab('bench', '#a8683f');
  }, [artifact.artifactId, kind]);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 }), []);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);
  if (!artifact.pos || artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) return null;
  const x = haul?.x ?? artifact.pos.x;
  const z = haul?.z ?? artifact.pos.z;
  const rot = haul?.rot ?? artifact.rot ?? 0;
  const physics = resolveArtifactPhysics(artifact);
  const wear = physics.durability / physics.maxDurability;
  material.color.set(wear < 0.35 ? '#6a5848' : wear < 0.7 ? '#c8b8a4' : '#ffffff');
  const wobble = haul && haul.strain01 > 0.7 ? Math.sin(performance.now() / 40) * 0.025 : 0;
  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[x + wobble, heightAt(x, z), z]}
      rotation={[0, rot, 0]}
      castShadow
      receiveShadow
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    />
  );
};

export const UnifiedPropsLayer = () => {
  const artifacts = useTownStore((s) => s.artifacts);
  const props = artifacts.filter((a) => a.propKind && a.parentKind === 'chunk_ground');
  return (
    <group>
      {props.map((artifact) => <PropMesh key={artifact.artifactId} artifact={artifact} />)}
    </group>
  );
};
