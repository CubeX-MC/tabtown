import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { restLabel } from '../agent/rest';
import { PAINT_COLORS } from '../../packages/core/src/protocol/primitives';
import { actors, type ActorRuntime } from '../state/actors';
import { clarityAt, clarityStep, garble } from '../state/hearing';
import { useTownStore } from '../state/useTownStore';
import type { ActorKind } from '../types/protocol';
import { floorAt } from './blockWalls';
import { ITEM_VISUALS } from './itemCatalog';
import { SpriteMesh } from './SpriteMesh';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE } from './textSprite';
import { t } from '../i18n';

const KIND_BADGE: Record<ActorKind, string> = { human: '#c8553d', agent: '#4f8a8b', hybrid_afk: '#d9a441', sprite: '#8f8577' };
export const KIND_LABEL: Record<ActorKind, string> = { human: t('真人'), agent: t('主权公民'), hybrid_afk: t('模型代玩'), sprite: t('小精灵') };

const NAME_Y = 2.04;
const BUBBLE_Y = 2.42;

let cachedContactTex: THREE.CanvasTexture | null = null;
const contactShadowTexture = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  if (cachedContactTex) return cachedContactTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(26, 22, 18, 0.42)');
  grad.addColorStop(0.55, 'rgba(26, 22, 18, 0.16)');
  grad.addColorStop(1, 'rgba(26, 22, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  cachedContactTex = new THREE.CanvasTexture(canvas);
  return cachedContactTex;
};

const nameOf = (actor: ActorRuntime, isSelf: boolean, isTuring: boolean): string => {
  if (isSelf) return '';
  if (isTuring || actor.kind === 'human') return actor.name;
  if (actor.id.startsWith('native:')) return `${actor.name} · WORLD-NATIVE`;
  return `${actor.name} · ${actor.restingSince ? t('休息中') : KIND_LABEL[actor.kind]}`;
};

const overheadOf = (actor: ActorRuntime, step: number, now: number): string => {
  if (step <= 0) return '';
  if (actor.bubble && now < actor.bubbleUntil) return garble(actor.bubble, step);
  if (actor.emote && now < actor.emoteUntil) return actor.emote;
  return actor.restingSince ? restLabel(actor.restingSince, now) : '';
};

/** Deterministic pastel-geometric palette from avatarSeed (cohesive with painted voxel world). */
const blockColorsFor = (seed: number) => {
  const coatIdx = 1 + (Math.abs(seed) % 24);
  const hairIdx = 18 + (Math.abs(seed >>> 5) % 12);
  const skinTones = ['#f7e3d0', '#ebd0b3', '#d9b18c', '#c6936c'] as const;
  return {
    skin: skinTones[Math.abs(seed >>> 2) % skinTones.length]!,
    coat: PAINT_COLORS[coatIdx]?.hex ?? '#86a374',
    hair: PAINT_COLORS[hairIdx]?.hex ?? '#5c412d',
    pants: '#4f5a66',
  };
};

/** Unified Stylized Geometric Block Avatar (v3) matching the pure-geometric voxel world. */
export const ActorMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  const root = useRef<THREE.Group>(null);
  const bodyGroup = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Mesh>(null);
  const armR = useRef<THREE.Mesh>(null);
  const legL = useRef<THREE.Mesh>(null);
  const legR = useRef<THREE.Mesh>(null);
  const crown = useRef<THREE.Mesh>(null);
  const selfRing = useRef<THREE.Mesh>(null);
  const heldMesh = useRef<THREE.Mesh>(null);
  const heldLight = useRef<THREE.PointLight>(null);
  const dizzyGroup = useRef<THREE.Group>(null);
  const swingArc = useRef<THREE.Mesh>(null);
  const veil = useRef<THREE.Mesh>(null);

  const seed = useTownStore((s) => s.avatarSeeds[id]) ?? actors.get(id)?.avatarSeed ?? 0;
  const colors = useMemo(() => blockColorsFor(seed), [seed]);
  const labels = useMemo(() => ({ name: createTextSprite(NAME_STYLE), bubble: createTextSprite(BUBBLE_STYLE) }), []);
  const phase = (seed % 100) / 10;
  const shadowTex = useMemo(contactShadowTexture, []);

  useEffect(() => () => {
    labels.name.dispose();
    labels.bubble.dispose();
  }, [labels]);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const actor = actors.get(id);
    const group = root.current;
    if (!actor || !group || !bodyGroup.current) return;
    const { isFirstPerson, isTuring, isLocked, isMeshVisible, viewMode, metabolicByPeer } = useTownStore.getState();
    const isSelf = actor.id === town.self.id;
    const tNow = clock.elapsedTime;
    const floor = floorAt(actor.pos.x, actor.pos.z, actor.pos.y);
    const y = actor.isLocal ? actor.pos.y : Math.max(floor, actor.pos.y);
    group.position.set(actor.pos.x, y, actor.pos.z);
    group.rotation.y = actor.rotY;

    const isMoving = actor.anim === 'walk' || actor.pose === 'run';
    const swing = isMoving ? Math.sin(tNow * (actor.pose === 'run' ? 12 : 8) + phase) * 0.55 : 0;
    const sitDrop = actor.pose === 'sit' || actor.anim === 'sit' ? -0.22 : 0;
    bodyGroup.current.position.y = sitDrop + (isMoving ? Math.abs(Math.sin(tNow * 8 + phase)) * 0.04 : Math.sin(tNow * 2 + phase) * 0.015);
    if (armL.current) armL.current.rotation.x = -swing;
    if (armR.current) armR.current.rotation.x = actor.anim === 'wave' ? -Math.PI * 0.8 + Math.sin(tNow * 10) * 0.3 : swing;
    if (legL.current) legL.current.rotation.x = actor.pose === 'sit' ? -Math.PI * 0.45 : swing;
    if (legR.current) legR.current.rotation.x = actor.pose === 'sit' ? -Math.PI * 0.45 : -swing;

    const tier = metabolicByPeer[actor.ownerPeerId]?.tier;
    if (veil.current) veil.current.visible = tier === 'faint';

    const clarity = clarityAt(Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z));
    const isShown = !isSelf || !isFirstPerson;
    bodyGroup.current.visible = isShown;
    const [name, overhead] = [nameOf(actor, isSelf, isTuring), overheadOf(actor, clarityStep(clarity), Date.now())];
    const spriteScale = viewMode === 'iso25d' ? 0.56 : 0.76;
    labels.name.setScale(spriteScale);
    labels.bubble.setScale(spriteScale);
    labels.name.set(name, isTuring ? undefined : KIND_BADGE[actor.kind]);
    labels.bubble.set(overhead);
    labels.bubble.setOpacity(clarity);
    labels.name.sprite.visible = isShown && name !== '';
    labels.bubble.sprite.visible = isShown && overhead !== '';

    if (selfRing.current) {
      const isResonant = viewMode === 'observer' && tier === 'resonant';
      selfRing.current.visible = isResonant || (isSelf && !isFirstPerson && !isLocked && actor.pose !== 'lie');
      selfRing.current.scale.setScalar(1 + Math.sin(tNow * 2.8) * 0.045);
      const ringMat = selfRing.current.material as THREE.MeshBasicMaterial;
      ringMat.color.set(isResonant ? '#38d3b5' : '#ffe3a8');
      ringMat.opacity = isResonant ? 0.85 : 0.72;
    }
    if (crown.current) {
      crown.current.visible = isMeshVisible && town.isArbiterActor(actor);
      crown.current.rotation.z = tNow;
    }
    if (heldMesh.current) {
      const heldId = actor.heldItemId;
      heldMesh.current.visible = isShown && !!heldId && !actor.isStaggered;
      if (heldId) {
        const spec = ITEM_VISUALS[heldId];
        const mat = heldMesh.current.material as THREE.MeshStandardMaterial;
        mat.color.set(spec.primary);
        mat.emissive.set(spec.emissive ? (spec.glow ?? spec.primary) : '#000000');
        mat.emissiveIntensity = spec.emissive ? 0.85 : 0;
        if (heldLight.current) {
          heldLight.current.visible = isShown && Boolean(spec.emissive) && !actor.isStaggered;
          heldLight.current.color.set(spec.glow ?? spec.primary);
        }
      } else if (heldLight.current) heldLight.current.visible = false;
    }
    if (swingArc.current) {
      const swingAge = actor.lastSwingAt ? Date.now() - actor.lastSwingAt : 9999;
      swingArc.current.visible = isShown && swingAge < 220;
      if (swingArc.current.visible) swingArc.current.rotation.z = -1.1 + (swingAge / 220) * 2.2;
    }
    if (dizzyGroup.current) {
      dizzyGroup.current.visible = isShown && Boolean(actor.isStaggered);
      if (dizzyGroup.current.visible) dizzyGroup.current.rotation.y += dt * 4;
    }
    group.rotation.z = actor.isStaggered ? Math.PI * 0.42 : 0;
  });

  return (
    <group ref={root}>
      <group ref={bodyGroup}>
        {/* Legs */}
        <mesh ref={legL} position={[-0.13, 0.28, 0]} castShadow>
          <boxGeometry args={[0.2, 0.56, 0.22]} />
          <meshStandardMaterial color={colors.pants} roughness={0.86} />
        </mesh>
        <mesh ref={legR} position={[0.13, 0.28, 0]} castShadow>
          <boxGeometry args={[0.2, 0.56, 0.22]} />
          <meshStandardMaterial color={colors.pants} roughness={0.86} />
        </mesh>
        {/* Block torso */}
        <mesh position={[0, 0.82, 0]} castShadow>
          <boxGeometry args={[0.52, 0.56, 0.28]} />
          <meshStandardMaterial color={colors.coat} roughness={0.84} />
        </mesh>
        {/* Scarf / cape block */}
        <mesh position={[0, 0.88, -0.17]} castShadow>
          <boxGeometry args={[0.42, 0.44, 0.08]} />
          <meshStandardMaterial color={colors.hair} roughness={0.9} />
        </mesh>
        {/* Arms */}
        <mesh ref={armL} position={[-0.36, 0.84, 0]} castShadow>
          <boxGeometry args={[0.18, 0.52, 0.18]} />
          <meshStandardMaterial color={colors.coat} roughness={0.85} />
        </mesh>
        <mesh ref={armR} position={[0.36, 0.84, 0]} castShadow>
          <boxGeometry args={[0.18, 0.52, 0.18]} />
          <meshStandardMaterial color={colors.coat} roughness={0.85} />
        </mesh>
        {/* Cube head + geometric hair cap + pixel eyes */}
        <mesh position={[0, 1.38, 0]} castShadow>
          <boxGeometry args={[0.52, 0.5, 0.5]} />
          <meshStandardMaterial color={colors.skin} roughness={0.82} />
        </mesh>
        <mesh position={[0, 1.62, -0.02]} castShadow>
          <boxGeometry args={[0.56, 0.18, 0.54]} />
          <meshStandardMaterial color={colors.hair} roughness={0.88} />
        </mesh>
        <mesh position={[-0.12, 1.38, 0.255]}>
          <boxGeometry args={[0.07, 0.09, 0.02]} />
          <meshBasicMaterial color="#2a2420" />
        </mesh>
        <mesh position={[0.12, 1.38, 0.255]}>
          <boxGeometry args={[0.07, 0.09, 0.02]} />
          <meshBasicMaterial color="#2a2420" />
        </mesh>
      </group>
      <mesh ref={veil} position={[0, 0.8, 0]} visible={false} renderOrder={3}>
        <boxGeometry args={[1.0, 1.8, 1.0]} />
        <meshBasicMaterial color="#aeb4c6" transparent opacity={0.28} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={crown} position={[0, 2.02, 0]} rotation-x={Math.PI / 2} visible={false}>
        <torusGeometry args={[0.42, 0.045, 6, 24]} />
        <meshBasicMaterial color="#ffcf4a" toneMapped={false} />
      </mesh>
      <mesh ref={heldMesh} position={[0.44, 0.72, 0.32]} visible={false} castShadow>
        <boxGeometry args={[0.24, 0.24, 0.24]} />
        <meshStandardMaterial color="#ffbd59" roughness={0.65} metalness={0.08} />
        <pointLight ref={heldLight} visible={false} color="#ffb95e" intensity={1.4} distance={6.5} decay={2} />
      </mesh>
      <mesh ref={swingArc} position={[0, 1.0, 0.35]} rotation-x={Math.PI / 2} visible={false}>
        <ringGeometry args={[0.6, 0.92, 16, 1, -0.7, 1.4]} />
        <meshBasicMaterial color="#fff1c4" transparent opacity={0.82} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <group ref={dizzyGroup} position={[0, 1.92, 0]} visible={false}>
        {[0, 1, 2].map((i) => {
          const a = (i * Math.PI * 2) / 3;
          return (
            <mesh key={i} position={[Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36]}>
              <boxGeometry args={[0.1, 0.1, 0.1]} />
              <meshBasicMaterial color="#ffd966" toneMapped={false} />
            </mesh>
          );
        })}
      </group>
      {shadowTex && (
        <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2} renderOrder={0}>
          <planeGeometry args={[1.1, 1.1]} />
          <meshBasicMaterial map={shadowTex} transparent depthWrite={false} />
        </mesh>
      )}
      <mesh ref={selfRing} position={[0, 0.05, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.56, 0.625, 48]} />
        <meshBasicMaterial color="#ffe3a8" transparent opacity={0.72} depthWrite={false} toneMapped={false} />
      </mesh>
      <primitive object={labels.name.sprite} position={[0, NAME_Y, 0]} />
      <primitive object={labels.bubble.sprite} position={[0, BUBBLE_Y, 0]} renderOrder={2} />
    </group>
  );
});
ActorMesh.displayName = 'ActorMesh';

export const ActorsLayer = () => {
  const ids = useTownStore((s) => s.actorIds);
  return <>{ids.map((id) => (actors.get(id)?.kind === 'sprite' ? <SpriteMesh key={id} id={id} /> : <ActorMesh key={id} id={id} />))}</>;
};
