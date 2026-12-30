/**
 * Unified 3D World Layer for SemanticArtifacts, Archive Corner furniture
 * (Gramophone, Lectern, Bookshelf, Archive Desk), and loose physical media relics
 * (Book, Vinyl Disc, Floppy Disk).
 * All new procedural meshes use painted vertex colors (`roughness={0.85} metalness={0.05}`)
 * and properly `.dispose()` memoized geometries.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { applyFadeTint, computeFadeForProfile, hexToCss } from '../../packages/core/src/protocol/fading';
import { discLabelColor, normalizeRelicForm, type MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import { evaluateGramophoneState } from '../../packages/core/src/protocol/stations';
import {
  gardenStateAt,
  inferActivityKind,
  isSmallvilleActive,
  type ActivityKind,
} from '../../packages/core/src/protocol/smallvilleCatalog';
import { artifactTitle, humanArtifactState } from '../app/artifactCopy';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { ArtifactAccessRule, SemanticArtifact } from '../types/protocol';
import { box, cone, cylinder, mergeParts } from './geometry';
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
const NOTE_GEO = new THREE.BoxGeometry(0.08, 0.08, 0.08);

// ---------- Procedural Low-Poly Media Geometries (vertex colors) ----------

const buildBookGeo = (coverHex: string, pageHex: string) =>
  mergeParts([
    box(0.42, 0.04, 0.32, coverHex, { at: [0, 0.04, 0] }),
    box(0.42, 0.04, 0.32, coverHex, { at: [0, 0.14, 0] }),
    box(0.05, 0.14, 0.32, coverHex, { at: [-0.2, 0.09, 0] }),
    box(0.36, 0.07, 0.28, pageHex, { at: [0.02, 0.09, 0] }),
    box(0.05, 0.02, 0.18, '#c94c4c', { at: [0.04, 0.165, 0.12] }),
  ]);

const buildDiscGeo = (labelHex: string) =>
  mergeParts([
    // Cardboard sleeve peeking behind
    box(0.44, 0.025, 0.44, '#e6dac5', { at: [-0.06, 0.025, 0] }),
    // Black vinyl platter
    cylinder(0.21, 0.21, 0.02, 18, '#282423', { at: [0.06, 0.045, 0] }),
    // Colored center label
    cylinder(0.075, 0.075, 0.024, 14, labelHex, { at: [0.06, 0.047, 0] }),
  ]);

const buildFloppyGeo = (shellHex: string) =>
  mergeParts([
    box(0.38, 0.05, 0.38, shellHex, { at: [0, 0.035, 0] }),
    box(0.18, 0.02, 0.12, '#b5bdc4', { at: [0.02, 0.065, -0.11] }),
    box(0.26, 0.015, 0.17, '#f2ecdc', { at: [0, 0.065, 0.08] }),
  ]);

const buildGramophoneBaseGeo = () =>
  mergeParts([
    // Warm wooden cabinet
    box(0.84, 0.62, 0.72, '#7d5436', { at: [0, 0.31, 0] }),
    box(0.92, 0.08, 0.8, '#9b6e47', { at: [0, 0.66, 0] }),
    // Decorative front brass knob
    box(0.12, 0.08, 0.06, '#d9b56c', { at: [0, 0.38, 0.38] }),
    // Brass horn neck
    cylinder(0.05, 0.065, 0.42, 10, '#c99c4d', { at: [-0.22, 0.9, -0.18] }),
    // Curved acoustic horn bell
    cone(0.34, 0.46, 12, '#dfba6e', { at: [-0.14, 1.18, -0.04], rot: [0.95, 0, -0.25] }),
    // Turntable spindle post
    cylinder(0.03, 0.03, 0.09, 8, '#c99c4d', { at: [0.08, 0.73, 0.04] }),
  ]);

const buildVinylPlatterGeo = (labelHex: string) =>
  mergeParts([
    cylinder(0.28, 0.28, 0.022, 20, '#262322', { at: [0, 0, 0] }),
    cylinder(0.1, 0.1, 0.026, 14, labelHex, { at: [0, 0.002, 0] }),
    cylinder(0.018, 0.018, 0.032, 8, '#f4efe4', { at: [0, 0.004, 0] }),
  ]);

const buildLecternGeo = (bookCoverHex: string | null, pageHex: string) => {
  const parts = [
    // Pedestal base & stem
    box(0.62, 0.1, 0.56, '#6b4c35', { at: [0, 0.05, 0] }),
    box(0.2, 0.92, 0.2, '#7d5638', { at: [0, 0.54, 0] }),
    // Slanted reading desk
    box(0.76, 0.08, 0.54, '#9b6e47', { at: [0, 1.0, 0.04], rot: [0.35, 0, 0] }),
  ];
  if (bookCoverHex) {
    parts.push(
      box(0.56, 0.05, 0.4, bookCoverHex, { at: [0, 1.06, 0.04], rot: [0.35, 0, 0] }),
      box(0.5, 0.06, 0.36, pageHex, { at: [0, 1.075, 0.04], rot: [0.35, 0, 0] }),
    );
  }
  return mergeParts(parts);
};

const SPINE_COLORS = ['#9b4d3f', '#4d6d82', '#5b8259', '#c48f3e', '#7e5a8c', '#b56e57'];

const buildBookshelfGeo = (count: number) => {
  const parts = [
    // Outer oak bookcase frame
    box(1.36, 1.56, 0.48, '#7a5235', { at: [0, 0.78, -0.06] }),
    // Interior recessed dark backing
    box(1.16, 1.32, 0.08, '#4a3322', { at: [0, 0.8, -0.22] }),
    // Two shelves
    box(1.22, 0.07, 0.44, '#9b6e47', { at: [0, 0.48, -0.02] }),
    box(1.22, 0.07, 0.44, '#9b6e47', { at: [0, 0.96, -0.02] }),
  ];
  // Populate dynamic colored spines/sleeves matching actual slot occupancy (0..6)
  for (let i = 0; i < Math.min(6, count); i += 1) {
    const row = i < 3 ? 0 : 1;
    const col = i % 3;
    const y = row === 0 ? 0.68 : 1.16;
    const x = -0.34 + col * 0.32;
    parts.push(box(0.22, 0.32, 0.28, SPINE_COLORS[i % SPINE_COLORS.length]!, { at: [x, y, 0.02] }));
  }
  return mergeParts(parts);
};

const buildArchiveDeskGeo = () =>
  mergeParts([
    box(0.12, 0.68, 0.12, '#6b4c35', { at: [-0.62, 0.34, -0.32] }),
    box(0.12, 0.68, 0.12, '#6b4c35', { at: [0.62, 0.34, -0.32] }),
    box(0.12, 0.68, 0.12, '#6b4c35', { at: [-0.62, 0.34, 0.32] }),
    box(0.12, 0.68, 0.12, '#6b4c35', { at: [0.62, 0.34, 0.32] }),
    box(1.56, 0.1, 0.88, '#9b6e47', { at: [0, 0.72, 0] }),
    box(1.5, 0.24, 0.18, '#7d5638', { at: [0, 0.88, -0.32] }),
    box(0.46, 0.24, 0.34, '#43505c', { at: [0.42, 0.89, -0.02] }),
    box(0.2, 0.12, 0.04, '#d9b56c', { at: [0.42, 0.9, 0.16] }),
    box(0.32, 0.08, 0.24, '#a64f3e', { at: [-0.45, 0.81, 0.02] }),
    box(0.28, 0.07, 0.22, '#4d6d82', { at: [-0.43, 0.885, 0.01], rot: [0, 0.25, 0] }),
  ]);

// ---------- 3D Media Furniture Components ----------

const GramophoneNode = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const discRef = useRef<THREE.Mesh>(null);
  const notesRef = useRef<(THREE.Mesh | null)[]>([]);
  const baseGeo = useMemo(() => buildGramophoneBaseGeo(), []);
  useEffect(() => () => baseGeo.dispose(), [baseGeo]);

  const gState = artifact.station?.kind === 'gramophone' ? artifact.station.gramophone : null;
  const labelHex = useMemo(
    () => (gState?.disc ? hexToCss(discLabelColor(gState.disc.cid ?? gState.disc.id)) : '#e0a43b'),
    [gState?.disc?.cid, gState?.disc?.id],
  );
  const discGeo = useMemo(() => buildVinylPlatterGeo(labelHex), [labelHex]);
  useEffect(() => () => discGeo.dispose(), [discGeo]);

  const view = gState ? evaluateGramophoneState(gState, Date.now()) : null;
  const isPlaying = !!view?.isPlaying;
  const y = heightAt(x, z);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (discRef.current && isPlaying) {
      discRef.current.rotation.y -= dt * 2.2;
    }
    if (isPlaying) {
      notesRef.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * 0.6 + i * 0.33) % 1;
        m.position.set(
          -0.08 + Math.sin(t * 2.5 + i * 2.1) * 0.26,
          1.35 + p * 0.95,
          0.08 + Math.cos(t * 2.0 + i) * 0.22,
        );
        m.rotation.set(t * 1.4, t * 2.0, i);
        m.scale.setScalar(0.85 + Math.sin(p * Math.PI) * 0.35);
      });
    }
  });

  return (
    <group
      name={`gramophone:${artifact.artifactId}`}
      position={[x, y, z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, mediaStationId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={baseGeo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {gState?.disc && (
        <mesh ref={discRef} geometry={discGeo} position={[0.08, 0.72, 0.04]} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
        </mesh>
      )}
      {isPlaying && [0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => { notesRef.current[i] = m; }} geometry={NOTE_GEO} dispose={null}>
          <meshBasicMaterial color={i === 0 ? '#ffd26a' : i === 1 ? '#7ad8e8' : '#f29eb8'} toneMapped={false} />
        </mesh>
      ))}
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.72, 0.82, 28]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};

const LecternNode = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const relic = artifact.station?.kind === 'lectern' ? artifact.station.lectern.relic : null;
  const fadeStep = relic
    ? Math.round(computeFadeForProfile(relic.lastTouchedAt, Date.now(), 'text_ink').fade01 * 8) / 8
    : 0;
  const geo = useMemo(() => {
    const cover = relic ? hexToCss(applyFadeTint(0x9b4d3f, fadeStep, 0.45)) : null;
    const page = hexToCss(applyFadeTint(0xf5edd9, fadeStep, 0.85));
    return buildLecternGeo(cover, page);
  }, [relic?.id, fadeStep]);
  useEffect(() => () => geo.dispose(), [geo]);
  const y = heightAt(x, z);

  return (
    <group
      name={`lectern:${artifact.artifactId}`}
      position={[x, y, z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ mediaStationId: artifact.artifactId, inspectedArtifactId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.56, 0.65, 24]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.7} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};

const BookshelfNode = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const count = artifact.station?.kind === 'bookshelf'
    ? artifact.station.bookshelf.slots.filter(Boolean).length
    : 0;
  const geo = useMemo(() => buildBookshelfGeo(count), [count]);
  useEffect(() => () => geo.dispose(), [geo]);
  const y = heightAt(x, z);

  return (
    <group
      name={`bookshelf:${artifact.artifactId}`}
      position={[x, y, z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ mediaStationId: artifact.artifactId, inspectedArtifactId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.88, 0.98, 28]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.7} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};

const ArchiveDeskNode = ({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const geo = useMemo(() => buildArchiveDeskGeo(), []);
  useEffect(() => () => geo.dispose(), [geo]);
  const y = heightAt(x, z);

  return (
    <group
      name={`archive_desk:${artifact.artifactId}`}
      position={[x, y, z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ isArchiveMintOpen: true });
      }}
    >
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.92, 1.02, 28]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};

const LooseRelicNode = ({ artifact, relic, x, z }: { artifact: SemanticArtifact; relic: MediaRelicMeta; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const flashAt = useTownStore((s) => s.relicRestoreFlash[relic.id] ?? 0);
  const now = Date.now();
  const fadeStep = Math.round(computeFadeForProfile(relic.lastTouchedAt, now, 'relic_shell').fade01 * 8) / 8;
  const form = normalizeRelicForm(relic.form);
  const geo = useMemo(() => {
    if (form === 'disc') return buildDiscGeo(hexToCss(applyFadeTint(discLabelColor(relic.cid ?? relic.id), fadeStep, 0.35)));
    if (form === 'floppy') return buildFloppyGeo(hexToCss(applyFadeTint(0x456b8c, fadeStep, 0.4)));
    return buildBookGeo(
      hexToCss(applyFadeTint(0x9b4d3f, fadeStep, 0.45)),
      hexToCss(applyFadeTint(0xf5edd9, fadeStep, 0.85)),
    );
  }, [form, relic.cid, relic.id, fadeStep]);
  useEffect(() => () => geo.dispose(), [geo]);
  const isRestoring = flashAt > 0 && now - flashAt < 5_000;
  const y = heightAt(x, z);

  return (
    <group
      name={`media_relic:${artifact.artifactId}`}
      position={[x, y + 0.02, z]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        e.stopPropagation();
        patchTown({ inspectedRelicId: relic.id, inspectedArtifactId: null, inspectedId: null });
      }}
    >
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {(hovered || isRestoring) && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.32, 0.4, 24]} />
          <meshBasicMaterial color={isRestoring ? '#ffd26a' : '#fff6e0'} transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};

// ---------- Existing Smallville & Totem Renderers ----------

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
      sigil.current.scale.setScalar(1 + Math.sin(t * 2.4) * 0.08);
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

/** Unified 3D semantic artifacts, Archive Corner media furniture, and loose physical media relics. */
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
        if (a.station?.kind === 'gramophone' || a.catalogId === 'gramophone') {
          return <GramophoneNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        if (a.station?.kind === 'lectern' || a.catalogId === 'lectern') {
          return <LecternNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        if (a.station?.kind === 'bookshelf' || a.catalogId === 'bookshelf') {
          return <BookshelfNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        if (a.station?.kind === 'archive_desk' || a.catalogId === 'archive_desk') {
          return <ArchiveDeskNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        if (a.relic) {
          return <LooseRelicNode key={a.artifactId} artifact={a} relic={a.relic} x={x} z={spot.z} />;
        }
        if (a.buildingKind || a.propKind) return null;
        if (a.microGeo) {
          return <MicroArtifactNode key={a.artifactId} artifact={a} x={x} z={spot.z} />;
        }
        return <ArtifactTotem key={a.artifactId} artifact={a} x={x} z={spot.z} />;
      })}
    </>
  );
};
