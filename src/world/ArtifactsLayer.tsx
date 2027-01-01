/**
 * Unified 3D World Layer for SemanticArtifacts, Archive Corner furniture
 * (Gramophone, Lectern, Bookshelf, Archive Desk), curated Smallville hero fixtures
 * (Piano, Cooking Stove, Workbench, Espresso Machine, Easel, Ballot Box, Campfire, Table),
 * loose physical media relics (Book, Vinyl Disc, Floppy Disk), and live haul orientation preview.
 * All procedural meshes use painted matte vertex colors (`roughness={0.85} metalness={0.05}`),
 * subtle brass accent material (`roughness={0.35} metalness={0.35}`) only on small metal details,
 * and properly `.dispose()` memoized geometries.
 */
import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { applyFadeTint, computeFadeForProfile, hexToCss } from '../../packages/core/src/protocol/fading';
import { discLabelColor, normalizeRelicForm, type MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import {
  gardenStateAt,
  inferActivityKind,
  isSmallvilleActive,
  type ActivityKind,
} from '../../packages/core/src/protocol/smallvilleCatalog';
import { evaluateGramophoneState, evaluateSmelterState, stationForCatalog } from '../../packages/core/src/protocol/stations';
import { artifactProductionView, BAKE_BREAD_RECIPE } from '../../packages/core/src/protocol/production';
import { resolveArtifactTraits } from '../../packages/core/src/protocol/traits';
import { artifactWorldPos, classifyArtifactRenderer, isLiveArtifact } from '../../packages/core/src/protocol/artifactView';
import { t } from '../i18n';
import { artifactTitle, humanArtifactState } from '../app/artifactCopy';
import { patchTown, useTownStore } from '../state/useTownStore';
import { allowWorldClick } from './clickGuard';
import type { ArtifactAccessRule, SemanticArtifact } from '../types/protocol';
import {
  buildArchiveDeskModel,
  buildBookModel,
  buildBreadModel,
  buildBookshelfModel,
  buildCatalogHeroModel,
  buildDiscModel,
  buildFloppyModel,
  buildGramophoneModel,
  buildLecternModel,
  buildVinylPlatterGeo,
  hasCatalogHeroModel,
} from './artifactModels';
import { useHaulTransform } from './haulAnimator';
import { HaulPreviewOverlay } from './HaulPreview';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { mountedMicroGroups } from './microTransforms';
import { heightAt } from './relief';
import { BUBBLE_STYLE, createTextSprite } from './textSprite';

const RULE_COLOR: Readonly<Record<ArtifactAccessRule, string>> = {
  public: '#2dc99e',
  holder_only: '#e3a83d',
  claim_gated: '#ffb703',
  trust_gated: '#4ea8ff',
};

const MATTE_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
const BRASS_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 });

const STEAM_GEO = new THREE.IcosahedronGeometry(0.068, 0);
const EMBER_GEO = new THREE.BoxGeometry(0.055, 0.055, 0.055);
const FLAME_OUTER_GEO = new THREE.ConeGeometry(0.19, 0.48, 6);
const FLAME_INNER_GEO = new THREE.ConeGeometry(0.11, 0.32, 6);
const SPARK_GEO = new THREE.OctahedronGeometry(0.09, 0);
const RING_GEO = new THREE.RingGeometry(0.42, 0.5, 28);
const NOTE_GEO = new THREE.OctahedronGeometry(0.06, 0);
// 篝火/灶台/阅读点的暖光用加色地面光斑替代真实点光源：点光源会进入所有标准材质的片元光照循环
const ACTIVITY_GLOW_GEO = new THREE.CircleGeometry(2.1, 24);
const ACTIVITY_GLOW_MAT = new THREE.MeshBasicMaterial({ color: '#ffb35c', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });

const ARTIFACT_DETAIL_CULL_M = 45;

// ---------- P3.4 Layer-level frame scheduler ----------
// 各物件不再各自挂 useFrame：由 ArtifactsLayer 内唯一的 ArtifactFrameScheduler 统一驱动已注册的任务。

interface ArtifactFrameState { clock: THREE.Clock; camera: THREE.Camera; }
type ArtifactFrameTask = (state: ArtifactFrameState, dt: number) => void;
const artifactFrameTasks = new Map<string, ArtifactFrameTask>();

const ArtifactFrameScheduler = () => {
  useFrame((state, dt) => {
    for (const task of artifactFrameTasks.values()) task(state, dt);
  });
  return null;
};

/** 注册物件级帧任务：挂载时登记、卸载时注销；每帧调用的是最新渲染的闭包。 */
const useArtifactFrame = (task: ArtifactFrameTask): void => {
  const id = useId();
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    const run: ArtifactFrameTask = (state, dt) => latest.current(state, dt);
    artifactFrameTasks.set(id, run);
    return () => {
      if (artifactFrameTasks.get(id) === run) artifactFrameTasks.delete(id);
    };
  }, [id]);
};

// ---------- 3D Media Furniture Components ----------

const GramophoneNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const discRef = useRef<THREE.Mesh>(null);
  const notesRef = useRef<(THREE.Mesh | null)[]>([]);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);

  const model = useMemo(() => buildGramophoneModel(), []);
  useEffect(() => () => model.dispose(), [model]);

  const gState = artifact.station?.kind === 'gramophone' ? artifact.station.gramophone : null;
  const labelHex = useMemo(
    () => (gState?.disc ? hexToCss(discLabelColor(gState.disc.cid ?? gState.disc.id)) : '#e0a43b'),
    [gState?.disc?.cid, gState?.disc?.id],
  );
  const discGeo = useMemo(() => buildVinylPlatterGeo(labelHex), [labelHex]);
  useEffect(() => () => discGeo.dispose(), [discGeo]);

  const view = gState ? evaluateGramophoneState(gState, Date.now()) : null;
  const isPlaying = !!view?.isPlaying;
  const y = heightAt(liveX, liveZ);

  useArtifactFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (discRef.current && isPlaying) discRef.current.rotation.y -= dt * 2.2;
    if (isPlaying) {
      notesRef.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * 0.6 + i * 0.33) % 1;
        m.position.set(
          -0.08 + Math.sin(t * 2.5 + i * 2.1) * 0.26,
          1.38 + p * 0.95,
          0.16 + Math.cos(t * 2.0 + i) * 0.22,
        );
        m.rotation.set(t * 1.4, t * 2.0, i);
        m.scale.setScalar(0.85 + Math.sin(p * Math.PI) * 0.35);
      });
    }
  });

  return (
    <group
      ref={groupRef}
      name={`gramophone:${artifact.artifactId}`}
      position={[liveX, y, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, mediaStationId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={model.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={BRASS_MAT} castShadow dispose={null} />}
      {gState?.disc && (
        <mesh ref={discRef} geometry={discGeo} material={MATTE_MAT} position={[0.02, 0.7, 0.04]} receiveShadow dispose={null} />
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
});

const LecternNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);
  const relic = artifact.station?.kind === 'lectern' ? artifact.station.lectern.relic : null;
  const fadeStep = relic
    ? Math.round(computeFadeForProfile(relic.lastTouchedAt, Date.now(), 'text_ink').fade01 * 8) / 8
    : 0;
  const model = useMemo(() => {
    const cover = relic ? hexToCss(applyFadeTint(0x9b4d3f, fadeStep, 0.45)) : null;
    const page = hexToCss(applyFadeTint(0xf5edd9, fadeStep, 0.85));
    return buildLecternModel(cover, page);
  }, [relic?.id, fadeStep]);
  useEffect(() => () => model.dispose(), [model]);
  const y = heightAt(liveX, liveZ);

  return (
    <group
      ref={groupRef}
      name={`lectern:${artifact.artifactId}`}
      position={[liveX, y, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ mediaStationId: artifact.artifactId, inspectedArtifactId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={model.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={BRASS_MAT} castShadow dispose={null} />}
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.56, 0.65, 24]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.7} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
});

const BookshelfNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);
  const count = artifact.station?.kind === 'bookshelf'
    ? artifact.station.bookshelf.slots.filter(Boolean).length
    : 0;
  const model = useMemo(() => buildBookshelfModel(count), [count]);
  useEffect(() => () => model.dispose(), [model]);
  const y = heightAt(liveX, liveZ);

  return (
    <group
      ref={groupRef}
      name={`bookshelf:${artifact.artifactId}`}
      position={[liveX, y, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ mediaStationId: artifact.artifactId, inspectedArtifactId: null, inspectedRelicId: null, inspectedId: null });
      }}
    >
      <mesh geometry={model.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={BRASS_MAT} castShadow dispose={null} />}
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.88, 0.98, 28]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.7} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
});

const ArchiveDeskNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);
  const model = useMemo(() => buildArchiveDeskModel(), []);
  useEffect(() => () => model.dispose(), [model]);
  const y = heightAt(liveX, liveZ);

  return (
    <group
      ref={groupRef}
      name={`archive_desk:${artifact.artifactId}`}
      position={[liveX, y, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ isArchiveMintOpen: true });
      }}
    >
      <mesh geometry={model.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={BRASS_MAT} castShadow dispose={null} />}
      {hovered && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.92, 1.02, 28]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
});

const LooseRelicNode = memo(({ artifact, relic, x, z }: { artifact: SemanticArtifact; relic: MediaRelicMeta; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);
  const flashAt = useTownStore((s) => s.relicRestoreFlash[relic.id] ?? 0);
  const now = Date.now();
  const fadeStep = Math.round(computeFadeForProfile(relic.lastTouchedAt, now, 'relic_shell').fade01 * 8) / 8;
  const form = normalizeRelicForm(relic.form);
  const model = useMemo(() => {
    if (form === 'disc') return buildDiscModel(hexToCss(applyFadeTint(discLabelColor(relic.cid ?? relic.id), fadeStep, 0.35)));
    if (form === 'floppy') return buildFloppyModel(hexToCss(applyFadeTint(0x456b8c, fadeStep, 0.4)));
    return buildBookModel(
      hexToCss(applyFadeTint(0x9b4d3f, fadeStep, 0.45)),
      hexToCss(applyFadeTint(0xf5edd9, fadeStep, 0.85)),
    );
  }, [form, relic.cid, relic.id, fadeStep]);
  useEffect(() => () => model.dispose(), [model]);
  const isRestoring = flashAt > 0 && now - flashAt < 5_000;
  const y = heightAt(liveX, liveZ);

  return (
    <group
      ref={groupRef}
      name={`media_relic:${artifact.artifactId}`}
      position={[liveX, y + 0.02, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ inspectedRelicId: relic.id, inspectedArtifactId: null, inspectedId: null });
      }}
    >
      <mesh geometry={model.solid} material={MATTE_MAT} receiveShadow dispose={null} />
      {model.brass && <mesh geometry={model.brass} material={BRASS_MAT} dispose={null} />}
      {(hovered || isRestoring) && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.32, 0.4, 24]} />
          <meshBasicMaterial color={isRestoring ? '#ffd26a' : '#fff6e0'} transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
});

// ---------- Smallville Activity FX & Upgraded Hero Stations ----------

const ArtifactActivityFx = ({ kind, isCampfire }: { kind: ActivityKind; isCampfire: boolean }) => {
  const puffs = useRef<(THREE.Mesh | null)[]>([]);
  const flameOuter = useRef<THREE.Mesh>(null);
  const flameInner = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const spark = useRef<THREE.Mesh>(null);

  useArtifactFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (kind === 'brew' || kind === 'cook') {
      puffs.current.forEach((m, i) => {
        if (!m) return;
        const p = (t * 0.55 + i * 0.33) % 1;
        m.position.set(Math.sin(t * 2 + i * 1.9) * 0.1, 1.08 + p * 0.7, Math.cos(t * 1.6 + i) * 0.08);
        m.scale.setScalar(0.65 + p * 0.9);
        (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.58;
      });
    } else if (kind === 'music' || kind === 'speak') {
      if (ring.current) {
        const p = (t * 0.75) % 1;
        ring.current.scale.setScalar(1 + p * 2.2);
        (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.65;
      }
    } else if (isCampfire || kind === 'rest' || kind === 'read') {
      if (isCampfire) {
        if (flameOuter.current) {
          flameOuter.current.scale.set(1 + Math.sin(t * 11) * 0.08, 1 + Math.sin(t * 14) * 0.16, 1 + Math.cos(t * 10) * 0.08);
          flameOuter.current.rotation.y = t * 1.8;
        }
        if (flameInner.current) {
          flameInner.current.scale.set(1 + Math.cos(t * 15) * 0.08, 1 + Math.sin(t * 18) * 0.18, 1);
          flameInner.current.rotation.y = -t * 2.4;
        }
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
        <mesh geometry={ACTIVITY_GLOW_GEO} material={ACTIVITY_GLOW_MAT} position={[0, 0.04, 0]} rotation-x={-Math.PI / 2} scale={isCampfire ? 1 : 0.6} />
        {isCampfire && (
          <>
            <mesh ref={flameOuter} geometry={FLAME_OUTER_GEO} position={[0, 0.36, 0]} dispose={null}>
              <meshBasicMaterial color="#ff7f32" transparent opacity={0.88} toneMapped={false} />
            </mesh>
            <mesh ref={flameInner} geometry={FLAME_INNER_GEO} position={[0.02, 0.3, 0]} dispose={null}>
              <meshBasicMaterial color="#ffd96a" transparent opacity={0.95} toneMapped={false} />
            </mesh>
            {[0, 1, 2].map((i) => (
              <mesh key={i} ref={(m) => { puffs.current[i] = m; }} geometry={EMBER_GEO} dispose={null}>
                <meshBasicMaterial color={i === 0 ? '#ffd26a' : '#ff8642'} transparent opacity={0.85} depthWrite={false} toneMapped={false} />
              </mesh>
            ))}
          </>
        )}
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
  const isIso = useTownStore((s) => s.viewMode === 'iso25d');
  useEffect(() => () => sprite.dispose(), [sprite]);
  // 仅在文本/可见性或视角档变化时更新，不再每帧轮询（text 变化由 sprite.set 内部键比较拦截）
  sprite.setScale(isIso ? 0.42 : 0.56);
  sprite.set(visible ? text : '');
  sprite.sprite.visible = visible && !!text;
  return <primitive object={sprite.sprite} position={[0, 1.92, 0]} renderOrder={4} />;
};

const BREAD_SPOTS: ReadonlyArray<readonly [number, number, number]> = [
  [0.12, 0, -0.08],
  [0.26, 0, 0.12],
  [0.08, 0, 0.16],
  [0.28, 0, -0.12],
];

/** Up to four procedural loaves sitting on a cooking surface when the kernel reports bread output. */
const BreadCluster = memo(({ count, position }: { count: number; position: readonly [number, number, number] }) => {
  const model = useMemo(() => buildBreadModel(), []);
  useEffect(() => () => model.dispose(), [model]);
  return (
    <group position={position}>
      {BREAD_SPOTS.slice(0, Math.max(0, Math.min(4, count))).map((spot, i) => (
        <group key={i} position={spot} rotation={[0, i * 0.75, 0]} scale={0.95}>
          <mesh geometry={model.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
        </group>
      ))}
    </group>
  );
});

/**
 * Reactive cooking feedback: pulsing ember light, small stove flames, rising steam,
 * a live percentage pill while baking, and permanent hot-bread meshes on the surface.
 * Uses pure timestamp state; zero Yjs tick writes.
 */
const PRODUCTION_TIMED_REFRESH_MS = 100;
const PRODUCTION_IDLE_REFRESH_MS = 1000;
interface ProductionCacheEntry {
  production: SemanticArtifact['production'];
  station: SemanticArtifact['station'];
  mutatedAt: number | undefined;
  activity: SemanticArtifact['activityKind'];
  catalogId: SemanticArtifact['catalogId'];
  view: ReturnType<typeof artifactProductionView>;
  at: number;
}

const CookingFeedback = memo(({
  artifact,
  isCookingSurface,
  allowBread,
}: {
  artifact: SemanticArtifact;
  isCookingSurface: boolean;
  allowBread: boolean;
}) => {
  const puffs = useRef<(THREE.Mesh | null)[]>([]);
  const flameOuter = useRef<THREE.Mesh>(null);
  const flameInner = useRef<THREE.Mesh>(null);
  const sprite = useMemo(() => createTextSprite(BUBBLE_STYLE), []);
  const lastText = useRef('');
  useEffect(() => () => sprite.dispose(), [sprite]);
  const initial = artifactProductionView(artifact, Date.now());
  const breadCount = allowBread && initial.output?.itemId === 'bread' ? initial.output.qty : 0;
  const breadPosition: readonly [number, number, number] = artifact.catalogId === 'cooking_stove'
    ? [0, 0.84, 0]
    : [-0.2, 0.72, 0];
  // P3.4：生产视图只在生产/状态时间戳变化时重算；仍处于计时窗口（燃烧/烘焙）时按 100ms 刷新，
  // 其余情况 1s 兜底刷新。避免每帧调用会分配数组的 artifactProductionView。
  const productionCache = useRef<ProductionCacheEntry | null>(null);

  useArtifactFrame(({ clock }) => {
    const now = Date.now();
    let entry = productionCache.current;
    const changed = !entry
      || entry.production !== artifact.production
      || entry.station !== artifact.station
      || entry.mutatedAt !== artifact.lastMutatedAt
      || entry.activity !== artifact.activityKind
      || entry.catalogId !== artifact.catalogId;
    const lastBakedAt = artifact.production?.lastBakedAt;
    const bakeWindowOpen = lastBakedAt !== undefined && now - lastBakedAt >= 0 && now - lastBakedAt < BAKE_BREAD_RECIPE.workMs;
    const timeDriven = !!entry && (entry.view.burning || entry.view.baking || bakeWindowOpen);
    const age = entry ? now - entry.at : Infinity;
    if (!entry || changed || (timeDriven && age >= PRODUCTION_TIMED_REFRESH_MS) || age >= PRODUCTION_IDLE_REFRESH_MS) {
      entry = {
        production: artifact.production,
        station: artifact.station,
        mutatedAt: artifact.lastMutatedAt,
        activity: artifact.activityKind,
        catalogId: artifact.catalogId,
        view: artifactProductionView(artifact, now),
        at: now,
      };
      productionCache.current = entry;
    }
    const production = entry.view;
    const bakeAge = production.lastBakedAt !== undefined ? now - production.lastBakedAt : Infinity;
    const bakingBread = bakeAge >= 0 && bakeAge < BAKE_BREAD_RECIPE.workMs;
    const hotSurface = (production.burning || production.baking || bakingBread) && isCookingSurface;
    const elapsed = clock.elapsedTime;

    if (flameOuter.current) {
      flameOuter.current.visible = hotSurface;
      flameOuter.current.scale.set(1 + Math.sin(elapsed * 11) * 0.09, 1 + Math.sin(elapsed * 14) * 0.18, 1 + Math.cos(elapsed * 10) * 0.09);
      flameOuter.current.rotation.y = elapsed * 1.8;
    }
    if (flameInner.current) {
      flameInner.current.visible = hotSurface;
      flameInner.current.scale.set(1 + Math.cos(elapsed * 15) * 0.09, 1 + Math.sin(elapsed * 18) * 0.2, 1);
      flameInner.current.rotation.y = -elapsed * 2.4;
    }
    puffs.current.forEach((m, i) => {
      if (!m) return;
      m.visible = hotSurface;
      if (!hotSurface) return;
      const p = (elapsed * 0.62 + i * 0.27) % 1;
      m.position.set(Math.sin(elapsed * 2.2 + i * 1.8) * 0.12, 1.08 + p * 0.72, Math.cos(elapsed * 1.7 + i) * 0.1);
      m.scale.setScalar(0.6 + p * 0.9);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.55;
    });

    // While the 6s bread work-window is active, show live baking progress even though
    // `production.output` is written immediately (deterministic settlement); afterwards
    // fall back to the persistent "hot bread ready" state.
    const progress = bakingBread
      ? Math.max(0, Math.min(1, bakeAge / BAKE_BREAD_RECIPE.workMs))
      : production.progress01;
    const output = production.output;
    let text = '';
    if (bakingBread) {
      text = t('烘焙中 {0}%', Math.round(progress * 100));
    } else if (output) {
      text = output.itemId === 'bread'
        ? t('热面包 ×{0} 已出炉', output.qty)
        : t('台面有成品 ×{0}', output.qty);
    } else if (production.burning && isCookingSurface) {
      text = t('炉火工作中 {0}%', Math.round(progress * 100));
    } else if (production.burning) {
      text = t('炉火正旺');
    }
    if (text !== lastText.current) {
      sprite.set(text);
      lastText.current = text;
    }
    sprite.sprite.visible = !!text;
    sprite.setScale(useTownStore.getState().viewMode === 'iso25d' ? 0.36 : 0.52);
  });

  return (
    <group>
      {isCookingSurface && (
        <>
          <mesh ref={flameOuter} geometry={FLAME_OUTER_GEO} position={[0, 0.2, 0.38]} scale={[0.52, 0.52, 0.52]} visible={false} dispose={null}>
            <meshBasicMaterial color="#ff7f32" transparent opacity={0.85} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh ref={flameInner} geometry={FLAME_INNER_GEO} position={[0.01, 0.17, 0.39]} scale={[0.5, 0.5, 0.5]} visible={false} dispose={null}>
            <meshBasicMaterial color="#ffd96a" transparent opacity={0.95} depthWrite={false} toneMapped={false} />
          </mesh>
          {[0, 1, 2, 3].map((i) => (
            <mesh key={i} ref={(m) => { puffs.current[i] = m; }} geometry={STEAM_GEO} visible={false} dispose={null}>
              <meshBasicMaterial color="#fbf8f1" transparent opacity={0.42} depthWrite={false} />
            </mesh>
          ))}
        </>
      )}
      <primitive object={sprite.sprite} position={[0, 2.02, 0]} visible={false} renderOrder={5} />
      {breadCount > 0 && <BreadCluster count={breadCount} position={breadPosition} />}
    </group>
  );
});

const TRAIT_BODY_GEO = new THREE.BoxGeometry(0.9, 0.76, 0.78);
const TRAIT_TOP_GEO = new THREE.BoxGeometry(0.92, 0.075, 0.8);
const TRAIT_MAT_HEAT = new THREE.MeshStandardMaterial({ color: '#b8684b', roughness: 0.85, metalness: 0.05 });
const TRAIT_MAT_CONTAINER = new THREE.MeshStandardMaterial({ color: '#8f6a45', roughness: 0.85, metalness: 0.05 });
const TRAIT_MAT_DEFAULT = new THREE.MeshStandardMaterial({ color: '#b89c7a', roughness: 0.85, metalness: 0.05 });
const TRAIT_MAT_TOP = new THREE.MeshStandardMaterial({ color: '#3f3d3c', roughness: 0.85, metalness: 0.05 });
const TOTEM_GEOS = {
  crystal: new THREE.OctahedronGeometry(0.21, 0),
  halo: new THREE.TorusGeometry(0.32, 0.022, 8, 28),
  sigil: new THREE.RingGeometry(0.34, 0.42, 28),
  stem: new THREE.CylinderGeometry(0.025, 0.09, 0.36, 8),
};
const TOTEM_STEM_MAT = new THREE.MeshStandardMaterial({ color: '#5c5349', roughness: 0.75, metalness: 0.2 });
const totemMaterialCache = new Map<string, { crystal: THREE.MeshStandardMaterial; halo: THREE.MeshStandardMaterial; sigil: THREE.MeshBasicMaterial }>();
const totemMaterials = (color: string) => {
  let mats = totemMaterialCache.get(color);
  if (!mats) {
    mats = {
      crystal: new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.85, roughness: 0.18, metalness: 0.2 }),
      halo: new THREE.MeshStandardMaterial({ color: '#c9b183', emissive: color, emissiveIntensity: 0.22, roughness: 0.35, metalness: 0.65 }),
      sigil: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }),
    };
    totemMaterialCache.set(color, mats);
  }
  return mats;
};
/** Procedural fallback fixture for player-built SemanticArtifacts that carry traits but no curated model. */
const TraitFixtureNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const isSelected = useTownStore((s) => s.inspectedArtifactId === artifact.artifactId);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);
  const traits = resolveArtifactTraits(artifact);
  const heat = traits.includes('heat_source');
  const cooking = traits.includes('cooking_surface');
  const container = traits.includes('container');
  const bodyMat = heat ? TRAIT_MAT_HEAT : container ? TRAIT_MAT_CONTAINER : TRAIT_MAT_DEFAULT;
  const y = heightAt(liveX, liveZ);
  return (
    <group
      ref={groupRef}
      name={`trait:${artifact.artifactId}`}
      position={[liveX, y, liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    >
      <mesh geometry={TRAIT_BODY_GEO} material={bodyMat} position={[0, 0.38, 0]} castShadow receiveShadow dispose={null} />
      {heat && <mesh geometry={TRAIT_TOP_GEO} material={TRAIT_MAT_TOP} position={[0, 0.79, 0]} castShadow receiveShadow dispose={null} />}
      {(hovered || isSelected) && (
        <mesh position={[0, 0.025, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.62, 0.7, 32]} />
          <meshBasicMaterial color="#ffd26a" transparent opacity={0.75} depthWrite={false} />
        </mesh>
      )}
      {heat && <CookingFeedback artifact={artifact} isCookingSurface={cooking} allowBread={cooking} />}
    </group>
  );
});

const MicroArtifactNode = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const [hovered, setHovered] = useState(false);
  const isSelected = useTownStore((s) => s.inspectedArtifactId === artifact.artifactId);
  const { groupRef, x: liveX, z: liveZ, rot } = useHaulTransform(artifact, x, z);

  // Use bespoke handcrafted low-poly hero mesh when available; fall back to MicroGeometryMesh for custom sculpts.
  const heroModel = useMemo(() => buildCatalogHeroModel(artifact.catalogId), [artifact.catalogId]);
  useEffect(() => () => heroModel?.dispose(), [heroModel]);

  const now = Date.now();
  const displayState = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, now)
    : artifact.stateText;
  const kind = inferActivityKind(displayState, artifact.catalogId);
  const isActive = isSmallvilleActive(artifact, now);
  const station = artifact.station ?? stationForCatalog(artifact.catalogId, now);
  const stoveBurning = station?.kind === 'smelter' && evaluateSmelterState(station.smelter, now).isBurning;
  const isCampfire = artifact.catalogId === 'campfire_hearth';
  const traits = resolveArtifactTraits(artifact);
  const isHeatSource = traits.includes('heat_source');
  const isCookingSurface = traits.includes('cooking_surface');
  const showFireFx = isCampfire || stoveBurning;
  const showPill = hovered || isSelected || (isActive && !showFireFx && kind !== 'idle' && artifact.lastMutatedAt > 0);
  const shown = humanArtifactState(artifact, now);
  const shortState = shown.length > 22 ? `${shown.slice(0, 21)}…` : shown;
  const pillText = `${artifactTitle(artifact)} · ${shortState}${artifact.lastActorName ? ` (${artifact.lastActorName})` : ''}`;

  return (
    <group
      name={`micro:${artifact.artifactId}`}
      ref={(group) => {
        (groupRef as React.MutableRefObject<THREE.Group | null>).current = group;
        if (group) mountedMicroGroups.set(artifact.artifactId, group);
        else mountedMicroGroups.delete(artifact.artifactId);
      }}
      position={[liveX, heightAt(liveX, liveZ), liveZ]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
      }}
    >
      {heroModel ? (
        <>
          <mesh geometry={heroModel.solid} material={MATTE_MAT} castShadow receiveShadow dispose={null} />
          {heroModel.brass && <mesh geometry={heroModel.brass} material={BRASS_MAT} castShadow dispose={null} />}
        </>
      ) : (
        <MicroGeometryMesh spec={artifact.microGeo!} />
      )}
      {(hovered || isSelected) && (
        <mesh position={[0, 0.025, 0]} rotation-x={-Math.PI / 2} renderOrder={1}>
          <ringGeometry args={[0.62, 0.7, 32]} />
          <meshBasicMaterial color={isSelected ? '#ffd26a' : '#fff8e8'} transparent opacity={isSelected ? 0.85 : 0.6} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      {((isActive && !isCookingSurface) || isCampfire) && <ArtifactActivityFx kind={kind} isCampfire={isCampfire} />}
      {isHeatSource && <CookingFeedback artifact={artifact} isCookingSurface={isCookingSurface} allowBread={isCookingSurface} />}
      <ArtifactStatusPill text={pillText} visible={showPill} />
    </group>
  );
});

const ArtifactTotem = memo(({ artifact, x, z }: { artifact: SemanticArtifact; x: number; z: number }) => {
  const groundY = heightAt(x, z);
  const floatY = groundY + (artifact.parentKind === 'prop' ? 1.9 : 0.92);
  const color = RULE_COLOR[artifact.accessRule];
  const mats = totemMaterials(color);
  const crystal = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const sigil = useRef<THREE.Mesh>(null);
  useArtifactFrame(({ clock, camera }) => {
    if (Math.hypot(x - camera.position.x, z - camera.position.z) > ARTIFACT_DETAIL_CULL_M) return;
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
  const select = (e: { stopPropagation: () => void; delta?: number }) => {
    if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
    e.stopPropagation();
    patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null });
  };
  return (
    <group onClick={select}>
      {artifact.parentKind === 'chunk_ground' && (
        <>
          <mesh geometry={TOTEM_GEOS.stem} material={TOTEM_STEM_MAT} position={[x, groundY + 0.18, z]} receiveShadow dispose={null} />
          <mesh ref={sigil} geometry={TOTEM_GEOS.sigil} material={mats.sigil} position={[x, groundY + 0.04, z]} rotation-x={-Math.PI / 2} dispose={null} />
        </>
      )}
      <mesh ref={halo} geometry={TOTEM_GEOS.halo} material={mats.halo} position={[x, floatY, z]} rotation-x={Math.PI / 2.2} dispose={null} />
      <mesh ref={crystal} geometry={TOTEM_GEOS.crystal} material={mats.crystal} position={[x, floatY, z]} scale={[0.92, 1.38, 0.92]} dispose={null} />
    </group>
  );
});

/** Unified 3D semantic artifacts, Archive Corner media furniture, hero fixtures, loose relics, and live haul preview. */
export const ArtifactsLayer = () => {
  const artifacts = useTownStore((s) => s.artifacts);
  return (
    <>
      <ArtifactFrameScheduler />
      {artifacts.map((a) => {
        // P5: one owner per live artifact. Buildings/props are rendered by BuildingsLayer /
        // ArtifactPropsLayer; this layer renders only the `special` bucket (stations, relics,
        // catalog fixtures, trait fixtures, mounted items and generic semantic totems).
        if (!isLiveArtifact(a) || classifyArtifactRenderer(a) !== 'special') return null;
        const spot = artifactWorldPos(a, artifacts);
        if (!spot) return null;
        // Pure rendering-only spacing polish so sv_0_0_library_bookshelf stands cleanly clear of the Library column when unmoved.
        const isShelfAtSeed = a.artifactId === 'sv_0_0_library_bookshelf' && Math.hypot(spot.x - (-14.6), spot.z - (-11.8)) < 0.1;
        const visualOffset = isShelfAtSeed ? { dx: 2.4, dz: -3.6 } : { dx: 0, dz: 0 };
        const x = spot.x + (a.parentKind === 'prop' ? 0.9 : 0) + visualOffset.dx;
        const z = spot.z + visualOffset.dz;
        if (a.station?.kind === 'gramophone' || a.catalogId === 'gramophone') {
          return <GramophoneNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        if (a.station?.kind === 'lectern' || a.catalogId === 'lectern') {
          return <LecternNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        if (a.station?.kind === 'bookshelf' || a.catalogId === 'bookshelf') {
          return <BookshelfNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        if (a.station?.kind === 'archive_desk' || a.catalogId === 'archive_desk') {
          return <ArchiveDeskNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        if (a.relic) {
          return <LooseRelicNode key={a.artifactId} artifact={a} relic={a.relic} x={x} z={z} />;
        }
        if (a.microGeo || hasCatalogHeroModel(a.catalogId)) {
          return <MicroArtifactNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        if (resolveArtifactTraits(a).length > 0) {
          return <TraitFixtureNode key={a.artifactId} artifact={a} x={x} z={z} />;
        }
        return <ArtifactTotem key={a.artifactId} artifact={a} x={x} z={z} />;
      })}
      <HaulPreviewOverlay />
    </>
  );
};
