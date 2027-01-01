import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { classifyArtifactRenderer, isLiveArtifact } from '../../packages/core/src/protocol/artifactView';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import { useTown } from '../app/context';
import { artifactToPlacedProp } from '../state/artifactProps';
import { artifactSpatialIndexOf, queryArtifactIndices } from '../state/artifactSpatialIndex';
import { checkCatalogPlacement } from '../state/ux';
import { patchTown, useTownStore } from '../state/useTownStore';
import { allowWorldClick } from './clickGuard';
import { plotOriginOf } from '../state/voxelSync';
import type { PlacedProp, PortalAnchor, PrefabId, SemanticArtifact } from '../types/protocol';
import { chunkAt, chunkCenter, PREFABS } from '../types/world';
import { buildCatalogHeroModel, hasCatalogHeroModel } from './artifactModels';
import { isPortalArtifact } from './directActions';
import { FountainWater } from './FountainWater';
import { layoutOf } from './layout';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { VOXEL_PALETTE } from './voxel';
import { motes, residue, seedOf, weather } from './decayGeometry';
import { blueprintMaterial, moteMaterial, phantomMaterial, residueMaterial } from './fxMaterials';
import { blob, box, flatMaterial, glowMaterial, mergeParts } from './geometry';
import { usePropHaulTransform } from './haulAnimator';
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
import { pointer } from './pointer';
import { buildPrefab, BULBS } from './prefabs';
import { createStager, isSolid, MORPH_MS, type ChunkStage, type StagedProp } from './propStages';
import { heightAt } from './relief';
import { ResonanceBell } from './ResonanceBell';
import { SIGN_H, SIGN_W, signTexture } from './signTexture';
import { createTextSprite, NAME_STYLE } from './textSprite';
import { t } from '../i18n';
import { seedDisplayName } from '../state/seedCopy';
import {
  artifactLabelHeight,
  ARTIFACT_WEAR_COLORS,
  artifactShadowRule,
  labelHeightForPrefab,
  wearTierFor,
} from './artifactVisuals';
import { SelectionRing } from './SelectionRing';

/**
 * P5 single props/furniture renderer (replaces PlacedPropsLayer + UnifiedPropsLayer).
 *
 * Owns every live artifact whose `classifyArtifactRenderer(artifact) === 'props'`:
 * - PREFABS-backed propKinds (bench, lamp, stall, lighthouse, portal_gate, ...) use the
 *   chunk-staged merged-geometry path (morphs, wear, signs, labels, ritual ghosts).
 * - Remaining propKinds (fountain, board, bell, notebox, portal_arch, fence, chair, ...)
 *   use the instanced/individual geometry path.
 * Both paths read the same live `artifacts` slice; there is no Yjs `props` track.
 */

/** 衰变是时间的函数，需要定时重新取样；多数时候外观没有变化，不会触发渲染 */
const SAMPLE_MS = 400;
const place = (geometry: THREE.BufferGeometry, { rotY, pos }: PlacedProp) =>
  geometry.rotateY(rotY).translate(pos.x, pos.y + heightAt(pos.x, pos.z), pos.z);
const isLampOff = (p: Pick<PlacedProp, 'prefabId' | 'activityKind'>): boolean =>
  p.prefabId === 'lamp' && p.activityKind === 'off';
const shapeOf = (p: PlacedProp) => place(buildPrefab(p.prefabId, isLampOff(p) ? '#3b403d' : p.colorHex), p);

interface PropLabelInfo {
  /** Live artifact id (absent for synthesized portal gates). */
  artifactId?: string;
  /** Localized label text (seed defaults pass through seedDisplayName). */
  text: string;
  height: number;
  /** Only player-chosen names stay visible all the time; seed names show on hover/selection. */
  custom: boolean;
}

const HOVER_RADIUS_M: Partial<Record<PrefabId, number>> = {
  lamp: 0.8,
  bench: 1.25,
  tree: 1.0,
  stall: 2.0,
  portal_gate: 2.2,
  lighthouse: 2.2,
  knowledge_pavilion: 2.4,
  native_cradle: 1.8,
};

const PropLabel = ({ prop, text, height, opacity = 1 }: { prop: PlacedProp; text: string; height: number; opacity?: number }) => {
  const label = useMemo(() => createTextSprite(NAME_STYLE), []);
  useEffect(() => () => label.dispose(), [label]);
  useEffect(() => {
    label.set(text);
    label.setOpacity(opacity);
  }, [label, text, opacity]);
  // P3-1: cap the on-screen share of near labels so they never balloon over the scene.
  useFrame(({ camera }) => label.fitToCamera(camera));
  return <primitive object={label.sprite} position={[prop.pos.x, height + heightAt(prop.pos.x, prop.pos.z), prop.pos.z]} />;
};

/**
 * P3-1 label pass: player-named props keep a permanent overhead label; system seed
 * names (Lamp / Bench / Stall …) are translated and only appear while hovered or
 * selected. Blueprint ritual ghosts keep their pending label.
 */
const PropLabels = ({ stages, labelInfo }: { stages: ChunkStage[]; labelInfo: ReadonlyMap<string, PropLabelInfo> }) => {
  const selectedId = useTownStore((s) => s.inspectedArtifactId);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const hoveredRef = useRef<string | null>(null);
  useFrame(() => {
    const state = useTownStore.getState();
    let next: string | null = null;
    if (state.cameraMode === '2.5d' && pointer.isValid) {
      let best = Infinity;
      for (const stage of stages) {
        for (const { prop } of stage.props) {
          const info = labelInfo.get(prop.id);
          if (!info) continue;
          const radius = HOVER_RADIUS_M[prop.prefabId] ?? 1.2;
          const d = Math.hypot(pointer.x - prop.pos.x, pointer.z - prop.pos.z);
          if (d <= radius && d < best) {
            best = d;
            next = prop.id;
          }
        }
      }
    } else if (pointer.crosshair?.kind === 'artifact') {
      const targetId = pointer.crosshair.artifact.artifactId;
      for (const [id, info] of labelInfo) {
        if (info.artifactId === targetId) {
          next = id;
          break;
        }
      }
    }
    if (next !== hoveredRef.current) {
      hoveredRef.current = next;
      setHoveredId(next);
    }
  });
  const visible: Array<{ key: string; prop: PlacedProp; info: PropLabelInfo; look: StagedProp['look'] }> = [];
  for (const stage of stages) {
    for (const { prop, look } of stage.props) {
      if (look === 'forgotten') continue;
      const info = labelInfo.get(prop.id);
      if (!info) continue;
      const selected = !!selectedId && info.artifactId === selectedId;
      if (!info.custom && look !== 'blueprint' && prop.id !== hoveredId && !selected) continue;
      visible.push({ key: prop.id, prop, info, look });
    }
  }
  return (
    <>
      {visible.map(({ key, prop, info, look }) => (
        <PropLabel
          key={key}
          prop={prop}
          text={look === 'blueprint' ? t('{0}（待共鸣）', info.text) : info.text}
          height={look === 'blueprint' ? labelHeightForPrefab(prop.prefabId) : info.height}
          opacity={look === 'phantom' ? 0.45 : 1}
        />
      ))}
    </>
  );
};

/** 告示牌正文直接画在牌面上，两面都能读 */
const SignText = ({ prop }: { prop: PlacedProp }) => {
  const texture = useMemo(() => signTexture(prop.text ?? '', prop.colorHex), [prop.text, prop.colorHex]);
  useEffect(() => () => texture.dispose(), [texture]);
  const { x, z } = prop.pos;
  return (
    <group position={[x, heightAt(x, z), z]} rotation-y={prop.rotY}>
      {[[0.112, 0], [0.008, Math.PI]].map(([depth, turn]) => (
        <mesh key={turn} position={[0, 1.5, depth!]} rotation-y={turn!}>
          <planeGeometry args={[SIGN_W, SIGN_H]} />
          <meshLambertMaterial map={texture} />
        </mesh>
      ))}
    </group>
  );
};

/** 实体与虚影之间的过渡：单独一份半透明网格渐显或渐隐 */
const Morph = ({ staged }: { staged: StagedProp }) => {
  const { prop, morph } = staged;
  const [geometry, material] = useMemo(() => [shapeOf(prop), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true })] as const, [prop]);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);
  useFrame(() => {
    const life = Math.min(1, (Date.now() - (morph?.at ?? 0)) / MORPH_MS);
    material.opacity = morph?.isAppearing ? life : 1 - life;
  });
  return <mesh geometry={geometry} material={material} />;
};

const buildLayers = (props: StagedProp[]) => {
  const settled = props.filter((s) => !s.morph);
  const solid = settled.filter((s) => isSolid(s.look));
  const pick = (look: StagedProp['look']) => props.filter((s) => s.look === look).map((s) => s.prop);
  const phantoms = pick('phantom');
  return {
    solid: mergeParts(solid.map(({ prop, wear }) => weather(shapeOf(prop), wear, seedOf(prop.id)))),
    glow: mergeParts(solid.flatMap(({ prop }) => {
      if (isLampOff(prop)) return [];
      const bulb = BULBS[prop.prefabId];
      return bulb ? [place(blob(bulb.radius, '#ffd98a', { at: [0, bulb.y, 0] }), prop)] : [];
    })),
    phantom: mergeParts(phantoms.map(shapeOf)),
    motes: motes(phantoms),
    residue: mergeParts(pick('forgotten').map(residue)),
    blueprint: mergeParts(pick('blueprint').map(shapeOf)),
  };
};

/** 每个区块的摆件按状态合并，数百个摆件也只占几次绘制调用 */
const ChunkProps = memo(({ stage: { props } }: { stage: ChunkStage }) => {
  const layers = useMemo(() => buildLayers(props), [props]);
  useEffect(() => () => Object.values(layers).forEach((g) => g.dispose()), [layers]);
  const has = (g: THREE.BufferGeometry) => (g.getAttribute('position')?.count ?? 0) > 0;
  return (
    <>
      {has(layers.solid) && <mesh geometry={layers.solid} material={flatMaterial} castShadow receiveShadow />}
      {has(layers.glow) && <mesh geometry={layers.glow} material={glowMaterial} />}
      {has(layers.phantom) && <mesh geometry={layers.phantom} material={phantomMaterial} />}
      {has(layers.motes) && <points geometry={layers.motes} material={moteMaterial} frustumCulled={false} />}
      {has(layers.residue) && <mesh geometry={layers.residue} material={residueMaterial} />}
      {has(layers.blueprint) && <mesh geometry={layers.blueprint} material={blueprintMaterial} />}
      {props.filter((s) => s.morph).map((s) => <Morph key={s.prop.id} staged={s} />)}
      {props.filter((s) => s.prop.text && isSolid(s.look)).map((s) => <SignText key={s.prop.id} prop={s.prop} />)}
    </>
  );
});
ChunkProps.displayName = 'ChunkProps';

/** checkCatalogPlacement 对物件的重叠半径（与 src/state/ux.ts 中 `< 1.05` 判定一致） */
const CATALOG_OVERLAP_RADIUS_M = 1.05;
const catalogNearIdx: number[] = [];
const catalogNearArtifacts: SemanticArtifact[] = [];

const ghostMaterial = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.48, depthWrite: false, roughness: 0.6 });
const ghostEdgeMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false });
const voxelEdgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.03, 1.03, 1.03));

const BuildGhost = () => {
  const town = useTown();
  const tool = useTownStore((s) => s.buildPrefab);
  const buildCatalogId = useTownStore((s) => s.buildCatalogId);
  const buildMicroSpec = useTownStore((s) => s.buildMicroSpec);
  const buildRotY = useTownStore((s) => s.buildRotY);
  const buildMaterial = useTownStore((s) => s.buildMaterial);
  const buildColor = useTownStore((s) => s.buildColor);
  const mesh = useRef<THREE.Mesh>(null);
  const edge = useRef<THREE.LineSegments>(null);
  const catalogGroup = useRef<THREE.Group>(null);
  const [catalogValid, setCatalogValid] = useState(true);
  const validRef = useRef(true);

  const activeCatalogSpec = useMemo(
    () => buildMicroSpec ?? (buildCatalogId ? getSmallvilleTemplate(buildCatalogId)?.microGeo ?? null : null),
    [buildCatalogId, buildMicroSpec],
  );
  const geometry = useMemo(
    () => (tool === 'remove' || tool === 'nudge'
      ? new THREE.TorusGeometry(0.9, 0.06, 6, 24).rotateX(Math.PI / 2).translate(0, 0.15, 0)
      : tool === 'voxel'
        ? new THREE.BoxGeometry(1.01, 1.01, 1.01)
        : buildPrefab(tool, buildColor)),
    [tool, buildColor],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(() => {
    const s = useTownStore.getState();
    if (activeCatalogSpec && catalogGroup.current) {
      if (mesh.current) mesh.current.visible = false;
      if (edge.current) edge.current.visible = false;
      catalogGroup.current.visible = pointer.isValid;
      if (!pointer.isValid) return;
      catalogGroup.current.position.set(pointer.x, heightAt(pointer.x, pointer.z), pointer.z);
      catalogGroup.current.rotation.y = s.buildRotY;
      const chunk = chunkAt({ x: pointer.x, z: pointer.z });
      // P3.1：只把落在重叠判定半径（1.05m）内的物件交给 checkCatalogPlacement，避免每帧全表扫描
      const index = artifactSpatialIndexOf(s.artifacts);
      queryArtifactIndices(index, pointer.x, pointer.z, CATALOG_OVERLAP_RADIUS_M, catalogNearIdx);
      catalogNearArtifacts.length = 0;
      for (const idx of catalogNearIdx) catalogNearArtifacts.push(index.source[idx]!);
      const ok = checkCatalogPlacement(pointer.x, pointer.z, s.props, catalogNearArtifacts, layoutOf(chunk).footprints, chunkCenter(chunk)).valid;
      if (ok !== validRef.current) {
        validRef.current = ok;
        setCatalogValid(ok);
      }
      return;
    }
    if (catalogGroup.current) catalogGroup.current.visible = false;
    if (!mesh.current) return;
    if (tool === 'voxel') {
      const isPlacing = s.buildMaterial !== 0 && s.buildBrush !== 'tag';
      const { plot } = pointer;
      const cell = plot && (isPlacing ? plot.hit.empty : plot.hit.solid);
      mesh.current.visible = !!cell;
      if (edge.current) edge.current.visible = !!cell;
      if (plot && cell) {
        const corner = plotOriginOf(plot.chunk);
        const px = corner.x + cell.x + 0.5;
        const py = cell.y + 0.5;
        const pz = corner.z + cell.z + 0.5;
        mesh.current.position.set(px, py, pz);
        edge.current?.position.set(px, py, pz);
      }
      mesh.current.rotation.y = 0;
      const tint = isPlacing ? (VOXEL_PALETTE[buildMaterial]?.color ?? '#8de0ad') : s.buildBrush === 'tag' ? '#ffd98a' : '#ef7b6c';
      ghostMaterial.color.set(tint);
      ghostEdgeMat.color.set(isPlacing ? '#e8fff2' : s.buildBrush === 'tag' ? '#ffd98a' : '#ff998b');
      return;
    }
    if (edge.current) edge.current.visible = false;
    mesh.current.visible = pointer.isValid;
    mesh.current.position.set(pointer.x, heightAt(pointer.x, pointer.z), pointer.z);
    mesh.current.rotation.y = s.buildRotY;
    const isOk = tool === 'nudge' || (tool !== 'remove' && town.builder.check(town.self, tool, pointer.x, pointer.z) === 'ok');
    ghostMaterial.color.set(isOk ? '#8de0ad' : '#ef7b6c');
  });

  return (
    <>
      <mesh ref={mesh} geometry={geometry} material={ghostMaterial} visible={false} renderOrder={4} />
      <lineSegments ref={edge} geometry={voxelEdgeGeo} material={ghostEdgeMat} visible={false} renderOrder={5} />
      <group ref={catalogGroup} rotation-y={buildRotY} visible={false}>
        {activeCatalogSpec && (
          <>
            <MicroGeometryMesh spec={activeCatalogSpec} ghost={catalogValid ? 'valid' : 'invalid'} />
            <mesh position={[0, 0.02, 0]} rotation-x={-Math.PI / 2}>
              <ringGeometry args={[0.62, 0.72, 32]} />
              <meshBasicMaterial color={catalogValid ? '#8de0ad' : '#ef7b6c'} transparent opacity={0.78} depthWrite={false} toneMapped={false} />
            </mesh>
          </>
        )}
      </group>
    </>
  );
};

/** 锚点在中心广场的那一端没有摆件记录，点亮后直接由锚点渲染 */
const gateProp = (a: PortalAnchor): PlacedProp => ({
  id: `gate:${a.id}`, prefabId: 'portal_gate', pos: a.targetPos, rotY: 0, colorHex: PREFABS.portal_gate.defaultColor,
  // 公共通道常走常新，不随单次铭记衰减
  label: `${a.label}（${a.sourceChunk.replace('_', ', ')}）`, creatorPeerId: a.creatorPeerId, createdAt: Number.MAX_SAFE_INTEGER,
});

// ---------- Non-PREFABS prop geometry path (fountain / board / bell / fence / custom chairs) ----------

const PREFAB_KINDS = new Set<string>(['bench', 'lamp', 'tree', 'signpost', 'stall', 'cube_block', 'lighthouse', 'knowledge_pavilion', 'portal_gate', 'sculpture', 'native_cradle']);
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

const PROP_WEAR_FULL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: ARTIFACT_WEAR_COLORS[0] });
const PROP_WEAR_WORN = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: ARTIFACT_WEAR_COLORS[1] });
const PROP_WEAR_CRIT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, color: ARTIFACT_WEAR_COLORS[2] });
const LAMP_BULB_GEO = new THREE.SphereGeometry(0.17, 10, 8);
const LAMP_BULB_MAT = new THREE.MeshBasicMaterial({ color: '#ffe2ab', toneMapped: false });

// 同 prefab 的几何体缓存（跨实例共享；不随组件卸载销毁），重复的路灯/门拱/栅栏不再各建一份。
interface PropGeometry { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry | null; }
const propGeometryCache = new Map<string, PropGeometry>();
const propCacheKey = (kind: string, artifactId: string): string =>
  kind === 'fence' ? (artifactId.endsWith('_21') || artifactId.endsWith('_23') ? 'fence:short' : 'fence:long') : kind;
const propGeometryOf = (kind: string, cacheKey: string): PropGeometry => {
  const hit = propGeometryCache.get(cacheKey);
  if (hit) return hit;
  let built: PropGeometry;
  if (kind === 'fence') built = { solid: fenceGeo(cacheKey === 'fence:short' ? 9.8 : 21), glow: null };
  else if (kind === 'fountain') built = { solid: mergeLandmarkSolid(fountainParts()), glow: null };
  else if (kind === 'board') built = { solid: mergeLandmarkSolid(boardParts()), glow: null };
  else if (kind === 'bell') built = { solid: mergeLandmarkSolid(bellTowerParts()), glow: null };
  else if (kind === 'notebox') { const parts = noteBoxParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (kind === 'portal_arch' || kind === 'portal') { const parts = portalParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (kind === 'stall') { const parts = stallParts(); built = { solid: mergeLandmarkSolid(parts), glow: mergeLandmarkGlow(parts) }; }
  else if (hasCatalogHeroModel(kind)) {
    // Chair / stool and other curated catalog furniture use their bespoke procedural model.
    const model = buildCatalogHeroModel(kind);
    built = { solid: model?.solid ?? buildPrefab('bench', '#a8683f'), glow: null };
  }
  else if (PREFAB_KINDS.has(kind)) built = { solid: buildPrefab(kind as PrefabId, PREFABS[kind as PrefabId]?.defaultColor ?? '#a8683f'), glow: null };
  else built = { solid: buildPrefab('bench', '#a8683f'), glow: null };
  propGeometryCache.set(cacheKey, built);
  return built;
};
const wearTierOf = (artifact: SemanticArtifact): number => {
  const physics = resolveArtifactPhysics(artifact);
  return wearTierFor(physics.durability, physics.maxDurability);
};
const wearMaterial = (tier: number): THREE.MeshStandardMaterial => (tier === 2 ? PROP_WEAR_CRIT : tier === 1 ? PROP_WEAR_WORN : PROP_WEAR_FULL);

const clickProp = (event: { instanceId?: number; delta?: number; stopPropagation: () => void }, items: readonly SemanticArtifact[]): void => {
  if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(event)) return;
  event.stopPropagation();
  const artifact = items[event.instanceId ?? 0];
  if (!artifact) return;
  patchInspect(artifact);
};

const patchInspect = (artifact: SemanticArtifact): void => {
  if (isPortalArtifact(artifact)) {
    patchTown({ panel: 'portal', inspectedArtifactId: null, inspectedId: null, mediaStationId: null, stationModalId: null });
    return;
  }
  patchTown({ inspectedArtifactId: artifact.artifactId, inspectedId: null, mediaStationId: null });
};

interface PropBatch { mesh: THREE.InstancedMesh; items: SemanticArtifact[]; }

const BatchedProps = memo(({ batches }: { batches: PropBatch[] }) => {
  useEffect(() => () => { for (const batch of batches) batch.mesh.dispose(); }, [batches]);
  return (
    <>
      {batches.map((batch, i) => (
        <primitive key={i} object={batch.mesh} onClick={(event: { instanceId?: number; delta?: number; stopPropagation: () => void }) => clickProp(event, batch.items)} />
      ))}
    </>
  );
});
BatchedProps.displayName = 'BatchedProps';

const INDIVIDUAL_PROP_KINDS = new Set(['fountain', 'bell']);

const PropMesh = memo(({ artifact }: { artifact: SemanticArtifact }) => {
  const [hovered, setHovered] = useState(false);
  const isSelected = useTownStore((s) => s.inspectedArtifactId === artifact.artifactId);
  const kind = artifact.propKind ?? '';
  const x = artifact.pos?.x ?? 0;
  const z = artifact.pos?.z ?? 0;
  const rot = artifact.rot ?? 0;
  // hooks 必须无条件调用；不可见的 prop 不挂载节点（node 为空时驱动器跳过）。
  const groupRef = usePropHaulTransform(artifact.artifactId, x, z, rot, artifact.physics?.footprintRadiusM ?? 0.85);
  const cacheKey = propCacheKey(kind, artifact.artifactId);
  const { solid: geometry, glow: glowGeo } = propGeometryOf(kind, cacheKey);

  if (!artifact.pos || artifact.dismantled || resolveArtifactPhysics(artifact).durability <= 0) return null;
  const material = wearMaterial(wearTierOf(artifact));
  const lampOff = kind === 'lamp' && (artifact.activityKind === 'off' || artifact.stateText === 'off');
  const y = heightAt(x, z);

  return (
    <group
      ref={groupRef}
      position={[x, y, z]}
      rotation={[0, rot, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchInspect(artifact);
      }}
    >
      <mesh geometry={geometry} material={material} {...artifactShadowRule(artifact)} dispose={null} />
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
      <SelectionRing radius={Math.max(0.55, artifact.physics?.footprintRadiusM ?? 0.8)} selected={isSelected} hovered={hovered} />
    </group>
  );
});
PropMesh.displayName = 'PropMesh';

const isPrefabBacked = (artifact: SemanticArtifact): boolean =>
  !!artifact.propKind && Object.prototype.hasOwnProperty.call(PREFABS, artifact.propKind);

/** Prefabs in transit leave the merged chunk batch and use the shared lift/haul animation. */
const HauledPrefabMesh = memo(({ artifact, row }: { artifact: SemanticArtifact; row: PlacedProp }) => {
  const [hovered, setHovered] = useState(false);
  const isSelected = useTownStore((s) => s.inspectedArtifactId === artifact.artifactId);
  const groupRef = usePropHaulTransform(
    artifact.artifactId, row.pos.x, row.pos.z, row.rotY, artifact.physics?.footprintRadiusM ?? 0.85,
  );
  const geometry = useMemo(
    () => buildPrefab(row.prefabId, isLampOff(row) ? '#3b403d' : row.colorHex),
    [row.prefabId, row.colorHex, row.activityKind],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = wearMaterial(wearTierOf(artifact));
  return (
    <group
      ref={groupRef}
      position={[row.pos.x, heightAt(row.pos.x, row.pos.z), row.pos.z]}
      rotation={[0, row.rotY, 0]}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={() => setHovered(false)}
      onClick={(e) => {
        if (useTownStore.getState().cameraMode !== '2.5d' || !allowWorldClick(e)) return;
        e.stopPropagation();
        patchInspect(artifact);
      }}
    >
      <mesh geometry={geometry} material={material} {...artifactShadowRule(artifact)} dispose={null} />
      {row.prefabId === 'lamp' && !isLampOff(row) && (
        <mesh position={[0, BULBS.lamp?.y ?? 3.02, 0]}>
          <sphereGeometry args={[0.17, 10, 8]} />
          <meshBasicMaterial color="#ffe2ab" toneMapped={false} />
        </mesh>
      )}
      <SelectionRing radius={Math.max(0.55, artifact.physics?.footprintRadiusM ?? 0.85)} selected={isSelected} hovered={hovered} />
    </group>
  );
});
HauledPrefabMesh.displayName = 'HauledPrefabMesh';

export const ArtifactPropsLayer = () => {
  const artifacts = useTownStore((s) => s.artifacts);
  const derivedProps = useTownStore((s) => s.props);
  const portals = useTownStore((s) => s.portals);
  const visible = useTownStore((s) => s.window);
  const isBuilding = useTownStore((s) => s.isBuilding);
  const haulingKey = useTownStore((s) => s.activeHauls.map((h) => h.artifactId).join('|'));
  const haulingSet = useMemo(() => new Set(haulingKey ? haulingKey.split('|') : []), [haulingKey]);

  // Single ownership split from the shared classifier; dead artifacts never reach a render track.
  const { prefabArtifacts, customArtifacts } = useMemo(() => {
    const prefab: SemanticArtifact[] = [];
    const custom: SemanticArtifact[] = [];
    for (const artifact of artifacts) {
      if (!isLiveArtifact(artifact) || classifyArtifactRenderer(artifact) !== 'props') continue;
      if (isPrefabBacked(artifact)) prefab.push(artifact);
      else custom.push(artifact);
    }
    return { prefabArtifacts: prefab, customArtifacts: custom };
  }, [artifacts]);

  // Activation/witness overlays for ritual blueprints come from the pure derived PlacedProp view.
  const overlayById = useMemo(() => new Map(derivedProps.map((p) => [p.id, p])), [derivedProps]);
  const { placedRows, hauledPrefabs } = useMemo(() => {
    const rows: PlacedProp[] = [];
    const hauled: Array<{ artifact: SemanticArtifact; row: PlacedProp }> = [];
    for (const artifact of prefabArtifacts) {
      const row = artifactToPlacedProp(artifact);
      if (!row) continue;
      const overlay = overlayById.get(row.id);
      const merged = overlay ? {
        ...row,
        activationState: overlay.activationState,
        requiredResonators: overlay.requiredResonators,
        lastWitnessedAt: overlay.lastWitnessedAt,
        witnessCount: overlay.witnessCount,
      } : row;
      if (haulingSet.has(artifact.artifactId)) hauled.push({ artifact, row: merged });
      else rows.push(merged);
    }
    return { placedRows: rows, hauledPrefabs: hauled };
  }, [prefabArtifacts, overlayById, haulingSet]);
  const stagedProps = useMemo(
    () => [...placedRows, ...portals.filter((a) => a.activationState === 'active' && visible.includes(a.targetChunk)).map(gateProp)],
    [placedRows, portals, visible],
  );
  // P3-1: labels carry collider-derived heights (collider + 0.3m) and know whether
  // the name is a player custom name or a translatable system seed default.
  const labelInfo = useMemo(() => {
    const map = new Map<string, PropLabelInfo>();
    for (const artifact of prefabArtifacts) {
      const row = artifactToPlacedProp(artifact);
      if (!row || !row.label) continue;
      const seedText = seedDisplayName(row.label);
      map.set(row.id, {
        artifactId: artifact.artifactId,
        text: seedText ?? row.label,
        height: artifactLabelHeight(artifact),
        custom: seedText === null,
      });
    }
    for (const portal of portals) {
      if (portal.activationState !== 'active' || !visible.includes(portal.targetChunk)) continue;
      const row = gateProp(portal);
      map.set(row.id, { text: row.label ?? '', height: labelHeightForPrefab('portal_gate'), custom: true });
    }
    return map;
  }, [prefabArtifacts, portals, visible]);
  const [stager] = useState(createStager);
  const [stages, setStages] = useState<ChunkStage[]>([]);
  useEffect(() => {
    const sample = () => {
      const next = stager(stagedProps, Date.now());
      if (next.hasChanged) setStages(next.stages);
    };
    sample();
    const timer = setInterval(sample, SAMPLE_MS);
    return () => clearInterval(timer);
  }, [stagedProps, stager]);

  // 静止的同 prefab 道具按（几何缓存键 + 磨损档）合并为一个 InstancedMesh；搬运中的回退为独立节点以播放动画。
  const { batches, individuals } = useMemo(() => {
    const groups = new Map<string, { kind: string; cacheKey: string; tier: number; items: SemanticArtifact[] }>();
    const lone: SemanticArtifact[] = [];
    for (const artifact of customArtifacts) {
      const kind = artifact.propKind ?? '';
      if (!artifact.pos || INDIVIDUAL_PROP_KINDS.has(kind) || haulingSet.has(artifact.artifactId)) { lone.push(artifact); continue; }
      const cacheKey = propCacheKey(kind, artifact.artifactId);
      const tier = wearTierOf(artifact);
      const key = `${cacheKey}|${tier}`;
      let group = groups.get(key);
      if (!group) { group = { kind, cacheKey, tier, items: [] }; groups.set(key, group); }
      group.items.push(artifact);
    }
    const built: PropBatch[] = [];
    const dummy = new THREE.Object3D();
    for (const group of groups.values()) {
      const geo = propGeometryOf(group.kind, group.cacheKey);
      const mesh = new THREE.InstancedMesh(geo.solid, wearMaterial(group.tier), group.items.length);
      mesh.castShadow = group.kind !== 'fence';
      mesh.receiveShadow = true;
      group.items.forEach((artifact, i) => {
        const pos = artifact.pos!;
        dummy.position.set(pos.x, heightAt(pos.x, pos.z), pos.z);
        dummy.rotation.set(0, artifact.rot ?? 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      built.push({ mesh, items: group.items });
      if (geo.glow) {
        const glowMesh = new THREE.InstancedMesh(geo.glow, glowMaterial, group.items.length);
        glowMesh.instanceMatrix.array.set(mesh.instanceMatrix.array as Float32Array);
        glowMesh.instanceMatrix.needsUpdate = true;
        glowMesh.computeBoundingSphere();
        built.push({ mesh: glowMesh, items: group.items });
      }
    }
    const litLamps = customArtifacts.filter((a) => a.propKind === 'lamp' && a.pos && !haulingSet.has(a.artifactId) && !(a.activityKind === 'off' || a.stateText === 'off'));
    if (litLamps.length) {
      const bulbs = new THREE.InstancedMesh(LAMP_BULB_GEO, LAMP_BULB_MAT, litLamps.length);
      litLamps.forEach((artifact, i) => {
        const pos = artifact.pos!;
        dummy.position.set(pos.x, heightAt(pos.x, pos.z) + 3.05, pos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        bulbs.setMatrixAt(i, dummy.matrix);
      });
      bulbs.instanceMatrix.needsUpdate = true;
      bulbs.computeBoundingSphere();
      built.push({ mesh: bulbs, items: litLamps });
    }
    return { batches: built, individuals: lone };
  }, [customArtifacts, haulingSet]);

  useFrame(({ clock }) => {
    moteMaterial.uniforms.time!.value = clock.elapsedTime;
  });

  return (
    <>
      <BatchedProps batches={batches} />
      {individuals.map((artifact) => <PropMesh key={artifact.artifactId} artifact={artifact} />)}
      {hauledPrefabs.map(({ artifact, row }) => <HauledPrefabMesh key={artifact.artifactId} artifact={artifact} row={row} />)}
      {stages.map((stage) => <ChunkProps key={stage.chunk} stage={stage} />)}
      <PropLabels stages={stages} labelInfo={labelInfo} />
      {isBuilding && <BuildGhost />}
    </>
  );
};
