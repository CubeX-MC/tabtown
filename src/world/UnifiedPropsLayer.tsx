import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { lerpAngle } from '../app/haulRuntime';
import { computeDropSquash, enqueueDropDust } from './dropJuice';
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

const PropMesh = memo(({ artifact }: { artifact: SemanticArtifact }) => {
  const groupRef = useRef<THREE.Group>(null);
  const yawRef = useRef(artifact.rot ?? 0);
  const wasHauledRef = useRef(false);
  const dropAtRef = useRef(-1000);
  const kind = artifact.propKind ?? '';

  const { geometry, glowGeo } = useMemo(() => {
    if (kind === 'fence') return { geometry: fenceGeo(artifact.artifactId.endsWith('_21') || artifact.artifactId.endsWith('_23') ? 9.8 : 21), glowGeo: null };
    if (kind === 'fountain') return { geometry: mergeLandmarkSolid(fountainParts()), glowGeo: null };
    if (kind === 'board') return { geometry: mergeLandmarkSolid(boardParts()), glowGeo: null };
    if (kind === 'bell') return { geometry: mergeLandmarkSolid(bellTowerParts()), glowGeo: null };
    if (kind === 'notebox') {
      const parts = noteBoxParts();
      return { geometry: mergeLandmarkSolid(parts), glowGeo: mergeLandmarkGlow(parts) };
    }
    if (kind === 'portal_arch' || kind === 'portal') {
      const parts = portalParts();
      return { geometry: mergeLandmarkSolid(parts), glowGeo: mergeLandmarkGlow(parts) };
    }
    if (kind === 'stall') {
      const parts = stallParts();
      return { geometry: mergeLandmarkSolid(parts), glowGeo: mergeLandmarkGlow(parts) };
    }
    if (PREFAB_KINDS.has(kind)) return { geometry: buildPrefab(kind as PrefabId, PREFABS[kind as PrefabId]?.defaultColor ?? '#a8683f'), glowGeo: null };
    return { geometry: buildPrefab('bench', '#a8683f'), glowGeo: null };
  }, [artifact.artifactId, kind]);

  useEffect(() => () => {
    geometry.dispose();
    glowGeo?.dispose();
  }, [geometry, glowGeo]);

  useFrame((_, dt) => {
    const g = groupRef.current;
    if (!g || !artifact.pos) return;
    const haul = useTownStore.getState().activeHauls.find((h) => h.artifactId === artifact.artifactId);
    if (wasHauledRef.current && !haul) {
      dropAtRef.current = performance.now();
      enqueueDropDust(artifact.pos.x, artifact.pos.z, artifact.physics?.footprintRadiusM ?? 0.85);
    }
    wasHauledRef.current = !!haul;
    const x = haul?.x ?? artifact.pos.x;
    const z = haul?.z ?? artifact.pos.z;
    const targetRot = haul?.rot ?? artifact.rot ?? 0;
    const alpha = haul ? 1 - Math.exp(-Math.min(dt, 0.08) * 12) : 1;
    yawRef.current = lerpAngle(yawRef.current, targetRot, alpha);
    const straining = !!haul && (haul.strain01 > 0.7 || (haul.strainWobbleUntil ?? 0) > Date.now());
    const wobble = straining ? Math.sin(performance.now() / 36) * 0.032 : 0;
    g.position.set(x + wobble, heightAt(x, z), z);
    g.rotation.y = yawRef.current + (straining ? wobble * 0.6 : 0);
    const sq = computeDropSquash(performance.now() - dropAtRef.current);
    g.scale.set(sq.sx, sq.sy, sq.sz);
  });

  if (!artifact.pos || artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) return null;
  const x = artifact.pos.x;
  const z = artifact.pos.z;
  const rot = artifact.rot ?? 0;
  const physics = resolveArtifactPhysics(artifact);
  const wear = physics.durability / physics.maxDurability;
  const material = wear < 0.35 ? PROP_WEAR_CRIT : wear < 0.7 ? PROP_WEAR_WORN : PROP_WEAR_FULL;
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
  const props = artifacts.filter((a) => {
    if (!a.propKind || a.parentKind !== 'chunk_ground') return false;
    // Legacy ritual prefabs & signed signposts keep their specialized visuals in PlacedPropsLayer (zero duplicate overlap).
    if (a.artifactId.startsWith('prop_') && (RITUAL_SET.has(a.propKind) || a.propKind === 'signpost')) return false;
    return true;
  });
  return (
    <group>
      {props.map((artifact) => <PropMesh key={artifact.artifactId} artifact={artifact} />)}
    </group>
  );
};
