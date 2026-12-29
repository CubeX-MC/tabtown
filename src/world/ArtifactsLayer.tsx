import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { ArtifactAccessRule, SemanticArtifact } from '../types/protocol';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { mountedMicroGroups } from './microTransforms';
import { heightAt } from './relief';

const RULE_COLOR: Readonly<Record<ArtifactAccessRule, string>> = {
  public: '#2dc99e',
  holder_only: '#e3a83d',
  claim_gated: '#ffb703',
  trust_gated: '#4ea8ff',
};

const ArtifactTotem = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const groundY = heightAt(x, z);
  const floatY = groundY + (artifact.parentKind === 'prop' ? 1.9 : 0.92);
  const color = RULE_COLOR[artifact.accessRule];
  const crystal = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const sigil = useRef<THREE.Mesh>(null);
  const geos = useMemo(() => ({
    crystal: new THREE.OctahedronGeometry(0.21, 0),
    halo: new THREE.TorusGeometry(0.32, 0.022, 8, 28),
    sigil: new THREE.RingGeometry(0.34, 0.42, 28),
    stem: new THREE.CylinderGeometry(0.025, 0.09, 0.36, 8),
  }), []);
  useEffect(() => () => Object.values(geos).forEach((g) => g.dispose()), [geos]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + x * 0.7 + z * 0.3;
    if (crystal.current) {
      crystal.current.position.y = floatY + Math.sin(t * 2.1) * 0.07;
      crystal.current.rotation.y = t * 0.85;
    }
    if (halo.current) {
      halo.current.position.y = floatY + Math.sin(t * 2.1 - 0.5) * 0.05;
      halo.current.rotation.z = -t * 0.55;
    }
    if (sigil.current) {
      const pulse = 1 + Math.sin(t * 2.4) * 0.08;
      sigil.current.scale.setScalar(pulse);
    }
  });
  const select = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
  };
  return (
    <group onClick={select}>
      {artifact.parentKind === 'chunk_ground' && (
        <>
          <mesh geometry={geos.stem} position={[x, groundY + 0.18, z]} castShadow receiveShadow>
            <meshStandardMaterial color="#5c5349" roughness={0.75} metalness={0.2} />
          </mesh>
          <mesh ref={sigil} geometry={geos.sigil} position={[x, groundY + 0.04, z]} rotation-x={-Math.PI / 2}>
            <meshBasicMaterial color={color} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
          </mesh>
        </>
      )}
      <mesh ref={halo} geometry={geos.halo} position={[x, floatY, z]} rotation-x={Math.PI / 2.2}>
        <meshStandardMaterial color="#c9b183" emissive={color} emissiveIntensity={0.22} roughness={0.35} metalness={0.65} />
      </mesh>
      <mesh ref={crystal} geometry={geos.crystal} position={[x, floatY, z]} scale={[0.92, 1.38, 0.92]}>
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.85} roughness={0.18} metalness={0.2} />
      </mesh>
    </group>
  );
};

/** 3D 可变语义物件微图腾：悬浮晶灯 + 黄铜轨环 + 地面符印，点击在右侧 Inspector 展开历史尾迹与权限徽章 */
export const ArtifactsLayer = () => {
  const artifacts = useTownStore((s) => s.artifacts);
  const props = useTownStore((s) => s.props);
  return (
    <>
      {artifacts.map((a) => {
        const spot = a.parentKind === 'chunk_ground'
          ? a.pos
          : a.parentKind === 'prop'
            ? props.find((p) => p.id === a.parentId)?.pos
            : undefined;
        if (!spot) return null;
        const x = spot.x + (a.parentKind === 'prop' ? 0.9 : 0);
        if (a.microGeo) {
          return (
            <group
              key={a.artifactId}
              name={`micro:${a.artifactId}`}
              ref={(group) => {
                if (group) mountedMicroGroups.set(a.artifactId, group);
                else mountedMicroGroups.delete(a.artifactId);
              }}
              position={[x, heightAt(x, spot.z), spot.z]}
              onClick={(e) => {
                e.stopPropagation();
                patchTown({ inspectedArtifactId: a.artifactId, inspectedId: null });
              }}
            >
              <MicroGeometryMesh spec={a.microGeo} />
            </group>
          );
        }
        return <ArtifactTotem key={a.artifactId} artifact={a} x={x} z={spot.z} />;
      })}
    </>
  );
};
