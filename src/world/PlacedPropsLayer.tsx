import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { plotOriginOf } from '../state/voxelSync';
import type { PlacedProp, PortalAnchor } from '../types/protocol';
import { PREFABS } from '../types/world';
import { motes, residue, seedOf, weather } from './decayGeometry';
import { blueprintMaterial, moteMaterial, phantomMaterial, residueMaterial } from './fxMaterials';
import { blob, flatMaterial, glowMaterial, mergeParts } from './geometry';
import { pointer } from './pointer';
import { buildPrefab, BULBS } from './prefabs';
import { createStager, isSolid, MORPH_MS, type ChunkStage, type StagedProp } from './propStages';
import { SIGN_H, SIGN_W, signTexture } from './signTexture';
import { createTextSprite, NAME_STYLE } from './textSprite';
import { heightAt } from './relief';
import { t } from '../i18n';

/** 衰变是时间的函数，需要定时重新取样；多数时候外观没有变化，不会触发渲染 */
const SAMPLE_MS = 400;
const LABEL_Y: Partial<Record<PlacedProp['prefabId'], number>> = { signpost: 1.95, stall: 3.1, lighthouse: 6.4, knowledge_pavilion: 3.95, portal_gate: 3.05, sculpture: 3.8 };

const place = (geometry: THREE.BufferGeometry, { rotY, pos }: PlacedProp) =>
  geometry.rotateY(rotY).translate(pos.x, pos.y + heightAt(pos.x, pos.z), pos.z);
const shapeOf = (p: PlacedProp) => place(buildPrefab(p.prefabId, p.colorHex), p);

const PropLabel = ({ staged: { prop, look } }: { staged: StagedProp }) => {
  const label = useMemo(() => createTextSprite(NAME_STYLE), []);
  useEffect(() => () => label.dispose(), [label]);
  label.set(look === 'blueprint' ? t('{0}（待共鸣）', prop.label || PREFABS[prop.prefabId].name) : prop.label ?? '');
  label.setOpacity(look === 'phantom' ? 0.45 : 1);
  return <primitive object={label.sprite} position={[prop.pos.x, (LABEL_Y[prop.prefabId] ?? 1.6) + heightAt(prop.pos.x, prop.pos.z), prop.pos.z]} />;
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
      {props.filter((s) => (s.prop.label && s.look !== 'forgotten') || s.look === 'blueprint').map((s) => <PropLabel key={s.prop.id} staged={s} />)}
    </>
  );
});
ChunkProps.displayName = 'ChunkProps';

const ghostMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });

const BuildGhost = () => {
  const town = useTown();
  const tool = useTownStore((s) => s.buildPrefab);
  const mesh = useRef<THREE.Mesh>(null);
  const geometry = useMemo(
    () => (tool === 'remove' || tool === 'nudge'
      ? new THREE.TorusGeometry(0.9, 0.06, 6, 24).rotateX(Math.PI / 2).translate(0, 0.15, 0)
      : tool === 'voxel'
        ? new THREE.BoxGeometry(1.02, 1.02, 1.02)
        : buildPrefab(tool, PREFABS[tool].defaultColor)),
    [tool],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ camera }) => {
    if (!mesh.current) return;
    mesh.current.visible = pointer.isValid;
    mesh.current.position.set(pointer.x, heightAt(pointer.x, pointer.z), pointer.z);
    mesh.current.rotation.y = Math.atan2(camera.position.x - town.self.pos.x, camera.position.z - town.self.pos.z);
    if (tool === 'voxel') {
      // 搭建时停在点中那一面的外侧，拆除与写标签时罩住点中的方块
      const { buildMaterial, buildBrush } = useTownStore.getState();
      const isPlacing = buildMaterial !== 0 && buildBrush !== 'tag';
      const { plot } = pointer;
      const cell = plot && (isPlacing ? plot.hit.empty : plot.hit.solid);
      mesh.current.visible = !!cell;
      if (plot && cell) {
        const corner = plotOriginOf(plot.chunk);
        mesh.current.position.set(corner.x + cell.x + 0.5, cell.y + 0.5, corner.z + cell.z + 0.5);
      }
      mesh.current.rotation.y = 0;
      ghostMaterial.color.set(isPlacing ? '#7fd0a0' : buildBrush === 'tag' ? '#ffd98a' : '#e0705a');
      return;
    }
    const isOk = tool === 'nudge' || (tool !== 'remove' && town.builder.check(town.self, tool, pointer.x, pointer.z) === 'ok');
    ghostMaterial.color.set(isOk ? '#7fd0a0' : '#e0705a');
  });
  return <mesh ref={mesh} geometry={geometry} material={ghostMaterial} visible={false} />;
};

/** 锚点在中心广场的那一端没有摆件记录，点亮后直接由锚点渲染 */
const gateProp = (a: PortalAnchor): PlacedProp => ({
  id: `gate:${a.id}`, prefabId: 'portal_gate', pos: a.targetPos, rotY: 0, colorHex: PREFABS.portal_gate.defaultColor,
  // 公共通道常走常新，不随单次铭记衰减
  label: `${a.label}（${a.sourceChunk.replace('_', ', ')}）`, creatorPeerId: a.creatorPeerId, createdAt: Number.MAX_SAFE_INTEGER,
});

export const PlacedPropsLayer = () => {
  const placed = useTownStore((s) => s.props);
  const portals = useTownStore((s) => s.portals);
  const visible = useTownStore((s) => s.window);
  const isBuilding = useTownStore((s) => s.isBuilding);
  const props = useMemo(
    () => [...placed, ...portals.filter((a) => a.activationState === 'active' && visible.includes(a.targetChunk)).map(gateProp)],
    [placed, portals, visible],
  );
  const [stager] = useState(createStager);
  const [stages, setStages] = useState<ChunkStage[]>([]);
  useEffect(() => {
    const sample = () => {
      const next = stager(props, Date.now());
      if (next.hasChanged) setStages(next.stages);
    };
    sample();
    const timer = setInterval(sample, SAMPLE_MS);
    return () => clearInterval(timer);
  }, [props, stager]);
  useFrame(({ clock }) => {
    moteMaterial.uniforms.time!.value = clock.elapsedTime;
  });
  return (
    <>
      {stages.map((stage) => <ChunkProps key={stage.chunk} stage={stage} />)}
      {isBuilding && <BuildGhost />}
    </>
  );
};
