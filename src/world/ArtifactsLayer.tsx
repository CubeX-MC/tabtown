import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  gardenStateAt,
  inferActivityKind,
  isSmallvilleActive,
  type ActivityKind,
} from '../../packages/core/src/protocol/smallvilleCatalog';
import { artifactTitle, humanArtifactState } from '../app/artifactCopy';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { ArtifactAccessRule, SemanticArtifact } from '../types/protocol';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { mountedMicroGroups } from './microTransforms';
import { heightAt } from './relief';
import { evaluateSmelterState, stationForCatalog } from '../../packages/core/src/protocol/stations';
import { BUBBLE_STYLE, createTextSprite } from './textSprite';

const RULE_COLOR: Readonly<Record<ArtifactAccessRule, string>> = {
  public: '#2dc99e',
  holder_only: '#e3a83d',
  claim_gated: '#ffb703',
  trust_gated: '#4ea8ff',
};

const STEAM_GEO = new THREE.BoxGeometry(0.11, 0.11, 0.11);
const EMBER_GEO = new THREE.BoxGeometry(0.06, 0.06, 0.06);
const SPARK_GEO = new THREE.OctahedronGeometry(0.09, 0);
const RING_GEO = new THREE.RingGeometry(0.42, 0.5, 28);

/** Ultra-lightweight procedural Three.js feedback matched to Smallville `activityKind`. */
const ArtifactActivityFx = ({ kind, isCampfire }: { kind: ActivityKind; isCampfire: boolean }) => {
  const puffs = useRef<(THREE.Mesh | null)[]>([]);
  const ring = useRef<THREE.Mesh>(null);
  const spark = useRef<THREE.Mesh>(null);
  const glow = useRef<THREE.PointLight>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (kind === 'brew' || kind === 'cook') {
      puffs.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * 0.55 + i * 0.33) % 1;
        m.position.set(Math.sin(t * 2 + i * 1.9) * 0.1, 1.05 + p * 0.72, Math.cos(t * 1.6 + i) * 0.08);
        const s = 0.65 + p * 0.9;
        m.scale.setScalar(s);
        (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.58;
      });
    } else if (kind === 'music' || kind === 'speak') {
      if (ring.current) {
        const p = (t * 0.75) % 1;
        ring.current.scale.setScalar(1 + p * 2.2);
        (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.65;
      }
    } else if (isCampfire || kind === 'rest' || kind === 'read') {
      if (glow.current) {
        glow.current.intensity = (isCampfire ? 2.4 : 1.35) + Math.sin(t * 9.5) * 0.3 + Math.cos(t * 14.2) * 0.18;
      }
      if (isCampfire) {
        puffs.current.forEach((m, i) => {
          if (!m) return;
          const p = (t * 0.8 + i * 0.33) % 1;
          m.position.set(Math.sin(t * 3 + i * 2.1) * 0.16, 0.55 + p * 0.85, Math.cos(t * 2.6 + i) * 0.14);
          (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.9;
        });
      }
    } else if (kind !== 'idle' && spark.current) {
      spark.current.position.y = 1.52 + Math.sin(t * 3.1) * 0.08;
      spark.current.rotation.y = t * 1.6;
    }
  });

  if (kind === 'brew' || kind === 'cook') {
    return (
      <group>
        {[0, 1, 2].map((i) => (
          <mesh key={i} ref={(m) => { puffs.current[i] = m; }} geometry={STEAM_GEO} dispose={null}>
            <meshBasicMaterial color="#fbf8f1" transparent opacity={0.45} depthWrite={false} />
          </mesh>
        ))}
      </group>
    );
  }
  if (kind === 'music' || kind === 'speak') {
    const color = kind === 'music' ? '#7ad8e8' : '#ffd26a';
    return (
      <mesh ref={ring} geometry={RING_GEO} position={[0, 0.18, 0]} rotation-x={-Math.PI / 2} dispose={null}>
        <meshBasicMaterial color={color} transparent opacity={0.55} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
    );
  }
  if (isCampfire || kind === 'rest' || kind === 'read') {
    return (
      <group>
        <pointLight ref={glow} color="#ffb35c" intensity={isCampfire ? 2.4 : 1.3} distance={isCampfire ? 6.5 : 4.2} decay={2} position={[0, 0.9, 0]} />
        {isCampfire && [0, 1, 2].map((i) => (
          <mesh key={i} ref={(m) => { puffs.current[i] = m; }} geometry={EMBER_GEO} dispose={null}>
            <meshBasicMaterial color={i === 0 ? '#ffd26a' : '#ff8642'} transparent opacity={0.85} depthWrite={false} toneMapped={false} />
          </mesh>
        ))}
      </group>
    );
  }
  if (kind !== 'idle') {
    const color = kind === 'paint' ? '#ff998b' : kind === 'garden' ? '#80bc63' : kind === 'vote' ? '#597cb0' : '#ffb953';
    return (
      <mesh ref={spark} geometry={SPARK_GEO} position={[0, 1.52, 0]} dispose={null}>
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    );
  }
  return null;
};

/** Compact floating status pill shown ONLY when active, hovered, or selected (keeps idle plaza calm). */
const ArtifactStatusPill = ({ text, visible }: { text: string; visible: boolean }) => {
  const sprite = useMemo(() => createTextSprite(BUBBLE_STYLE), []);
  useEffect(() => () => sprite.dispose(), [sprite]);
  useFrame(() => {
    const isIso = useTownStore.getState().viewMode === 'iso25d';
    sprite.setScale(isIso ? 0.42 : 0.56);
    sprite.set(visible ? text : '');
    sprite.sprite.visible = visible && !!text;
  });
  return <primitive object={sprite.sprite} position={[0, 1.92, 0]} renderOrder={4} />;
};

const MicroArtifactNode = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const inspectedId = useTownStore((s) => s.inspectedArtifactId);
  const isSelected = inspectedId === artifact.artifactId;
  const now = Date.now();
  const displayState = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, now)
    : artifact.stateText;
  const kind = inferActivityKind(displayState, artifact.catalogId);
  const isActive = isSmallvilleActive(artifact, now);
  const station = artifact.station ?? stationForCatalog(artifact.catalogId, now);
  const stoveBurning = station?.kind === 'smelter' && evaluateSmelterState(station.smelter, now).isBurning;
  const isCampfire = artifact.catalogId === 'campfire_hearth' || stoveBurning;
  const showPill = hovered || isSelected || (isActive && !isCampfire && kind !== 'idle' && artifact.lastMutatedAt > 0);
  const shown = humanArtifactState(artifact, now);
  const shortState = shown.length > 22 ? `${shown.slice(0, 21)}…` : shown;
  const pillText = `${artifactTitle(artifact)} · ${shortState}${artifact.lastActorName ? ` (${artifact.lastActorName})` : ''}`;

  return (
    <group
      name={`micro:${artifact.artifactId}`}
      ref={(group) => {
        if (group) mountedMicroGroups.set(artifact.artifactId, group);
        else mountedMicroGroups.delete(artifact.artifactId);
      }}
      position={[x, heightAt(x, z), z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    >
      <MicroGeometryMesh spec={artifact.microGeo!} />
      {(hovered || isSelected) && (
        <mesh position={[0, 0.025, 0]} rotation-x={-Math.PI / 2} renderOrder={1}>
          <ringGeometry args={[0.62, 0.7, 32]} />
          <meshBasicMaterial color={isSelected ? '#ffd26a' : '#fff8e8'} transparent opacity={isSelected ? 0.85 : 0.6} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      {(isActive || isCampfire) && <ArtifactActivityFx kind={kind} isCampfire={isCampfire} />}
      <ArtifactStatusPill text={pillText} visible={showPill} />
    </group>
  );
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

/** 3D semantic artifacts & Smallville interactive objects grounded on `relief.ts` `heightAt(x, z)`. */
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
          return <MicroArtifactNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        return <ArtifactTotem key={a.artifactId} artifact={a} x={x} z={spot.z} />;
      })}
    </>
  );
};
