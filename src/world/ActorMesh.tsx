import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { actors, type ActorRuntime } from '../state/actors';
import { clarityAt, clarityStep, garble } from '../state/hearing';
import { useTownStore } from '../state/useTownStore';
import type { ActorKind } from '../types/protocol';
import { blob, box, cone, cylinder, flatMaterial, mergeParts } from './geometry';
import { choose, mulberry32 } from './random';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE } from './textSprite';

const SKINS = ['#f2c9a1', '#e0a878', '#b97a50', '#8a5638', '#f7d9bd'] as const;
const SHIRTS = ['#c8553d', '#4f8a8b', '#d9a441', '#6d7fae', '#8a5a83', '#7fa855', '#e08e79', '#39556b'] as const;
const PANTS = ['#4a4e69', '#6b4f3a', '#3f4a4a', '#7a6f5d'] as const;
const HAIRS = ['#3a2a21', '#6b4226', '#a9713f', '#d8b26e', '#8f8f8f', '#25252b'] as const;
const KIND_BADGE: Record<ActorKind, string> = { human: '#c8553d', agent: '#4f8a8b', hybrid_afk: '#d9a441' };
export const KIND_LABEL: Record<ActorKind, string> = { human: '人类', agent: '智能体', hybrid_afk: '分身托管' };

const NAME_Y = 2.12;
const BUBBLE_Y = 2.6;
const STRIDE_RATE = 9;

/** 角色外观完全由 avatarSeed 决定，且不透露人/AI 身份，以便“图灵视角”成立 */
const buildAvatar = (seed: number) => {
  const rng = mulberry32(seed);
  const [skin, shirt, pants, hair] = [choose(rng, SKINS), choose(rng, SHIRTS), choose(rng, PANTS), choose(rng, HAIRS)];
  const hats = [
    () => [blob(0.3, hair, { at: [0, 1.72, -0.03], scale: [1.05, 0.75, 1.05] })],
    () => [blob(0.3, hair, { at: [0, 1.72, -0.03], scale: [1.05, 0.7, 1.05] }), blob(0.15, hair, { at: [0, 1.98, -0.1] })],
    () => [cylinder(0.46, 0.46, 0.05, 10, '#e3c98f', { at: [0, 1.76, 0] }), cylinder(0.23, 0.28, 0.24, 10, '#e3c98f', { at: [0, 1.89, 0] })],
    () => [cone(0.3, 0.42, 7, shirt, { at: [0, 1.96, 0] }), blob(0.08, '#fffaf0', { at: [0, 2.17, 0] })],
    () => [cylinder(0.27, 0.3, 0.17, 8, pants, { at: [0, 1.8, 0] }), box(0.36, 0.04, 0.24, pants, { at: [0, 1.74, 0.29] })],
  ];
  return {
    body: mergeParts([
      cylinder(0.2, 0.32, 0.68, 7, shirt, { at: [0, 0.98, 0] }),
      cylinder(0.31, 0.29, 0.16, 7, pants, { at: [0, 0.62, 0] }),
      paintHead(skin),
      ...[-1, 1].map((s) => box(0.05, 0.07, 0.03, '#2f2a26', { at: [s * 0.1, 1.57, 0.255] })),
      ...choose(rng, hats)(),
    ]),
    arm: mergeParts([
      cylinder(0.07, 0.065, 0.42, 5, shirt, { at: [0, -0.2, 0] }),
      blob(0.08, skin, { at: [0, -0.45, 0] }),
    ]),
    leg: mergeParts([
      cylinder(0.1, 0.09, 0.48, 5, pants, { at: [0, -0.24, 0] }),
      box(0.17, 0.1, 0.27, '#4b372b', { at: [0, -0.5, 0.05] }),
    ]),
  };
};
const paintHead = (skin: string) => box(0.48, 0.44, 0.46, skin, { at: [0, 1.54, 0.01] });

interface Limbs {
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
}

const animate = (actor: ActorRuntime, torso: THREE.Object3D, limbs: Limbs, t: number) => {
  const { armL, armR, legL, legR } = limbs;
  if (!armL || !armR || !legL || !legR) return;
  const isWalking = actor.anim === 'walk';
  const swing = isWalking ? Math.sin(t * STRIDE_RATE) * 0.75 : 0;
  legL.rotation.x = swing;
  legR.rotation.x = -swing;
  armL.rotation.set(-swing * 0.8, 0, -0.18);
  armR.rotation.set(swing * 0.8, 0, 0.18);
  torso.position.y = isWalking ? Math.abs(Math.cos(t * STRIDE_RATE)) * 0.06 : Math.sin(t * 2) * 0.012;
  torso.rotation.set(0, 0, 0);
  if (actor.anim === 'wave') armR.rotation.set(0, 0, 2.6 + Math.sin(t * 11) * 0.35);
  if (actor.anim === 'talk') armR.rotation.set(-0.7 + Math.sin(t * 6) * 0.25, 0, 0.25);
  if (actor.anim === 'think') {
    armR.rotation.set(-2.1, 0, -0.35);
    torso.rotation.z = Math.sin(t * 1.4) * 0.03;
  }
  if (actor.anim === 'beckon') {
    armR.rotation.set(-2.3 + Math.sin(t * 7) * 0.5, 0, 0.2);
    torso.rotation.z = Math.sin(t * 3.5) * 0.04;
  }
  if (actor.anim === 'clap') {
    const gap = Math.abs(Math.sin(t * 9)) * 0.45;
    armL.rotation.set(-1.35, 0, 0.42 - gap);
    armR.rotation.set(-1.35, 0, -0.42 + gap);
    torso.position.y = Math.abs(Math.sin(t * 4.5)) * 0.08;
  }
  if (actor.anim === 'sit') {
    legL.rotation.x = legR.rotation.x = -1.45;
    armL.rotation.set(-0.5, 0, -0.1);
    armR.rotation.set(-0.5, 0, 0.1);
    torso.position.y = -0.3;
  }
  if (actor.anim === 'inspect') {
    legL.rotation.x = -1.2;
    legR.rotation.x = 0.7;
    armR.rotation.set(-1.2 + Math.sin(t * 3) * 0.15, 0, -0.1);
    torso.position.y = -0.34;
    torso.rotation.x = 0.3;
  }
};

export const ActorMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  const root = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const crown = useRef<THREE.Mesh>(null);
  const selfRing = useRef<THREE.Mesh>(null);
  const limbs = useRef<Limbs>({ armL: null, armR: null, legL: null, legR: null });
  const seed = useTownStore((s) => s.avatarSeeds[id]) ?? actors.get(id)?.avatarSeed ?? 0;
  const avatar = useMemo(() => buildAvatar(seed), [seed]);
  const labels = useMemo(() => ({ name: createTextSprite(NAME_STYLE), bubble: createTextSprite(BUBBLE_STYLE) }), []);
  const phase = (seed % 100) / 10;

  useEffect(() => () => Object.values(avatar).forEach((g) => g.dispose()), [avatar]);
  useEffect(() => () => {
    labels.name.dispose();
    labels.bubble.dispose();
  }, [labels]);

  useFrame(({ clock }) => {
    const actor = actors.get(id);
    const group = root.current;
    if (!actor || !group || !torso.current) return;
    const { isTuring, isMeshVisible } = useTownStore.getState();
    group.visible = !town.isHidden(actor.ownerPeerId);
    if (!group.visible) return;
    group.position.set(actor.pos.x, actor.pos.y, actor.pos.z);
    group.rotation.y = actor.rotY;
    animate(actor, torso.current, limbs.current, clock.elapsedTime + phase);
    labels.name.set(actor.name, isTuring ? undefined : KIND_BADGE[actor.kind]);
    // 渐隐连续变化，残缺分档变化：贴图只在跨档时重绘
    const clarity = clarityAt(Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z));
    const isSpeaking = !!actor.bubble && Date.now() < actor.bubbleUntil && clarity > 0;
    labels.bubble.set(isSpeaking ? garble(actor.bubble!, clarityStep(clarity)) : '');
    labels.bubble.setOpacity(clarity);
    if (selfRing.current) { const isSelf = actor.id === town.self.id; selfRing.current.visible = isSelf; if (isSelf) { const s = 1 + Math.sin(clock.elapsedTime * 3) * 0.07; selfRing.current.scale.set(s, s, 1); } }
    if (crown.current) {
      crown.current.visible = isMeshVisible && town.isArbiterActor(actor);
      crown.current.rotation.z = clock.elapsedTime;
    }
  });

  return (
    <group ref={root}>
      <group ref={torso}>
        <mesh geometry={avatar.body} material={flatMaterial} castShadow />
        <mesh ref={(m) => void (limbs.current.armL = m)} geometry={avatar.arm} material={flatMaterial} position={[-0.29, 1.27, 0]} castShadow />
        <mesh ref={(m) => void (limbs.current.armR = m)} geometry={avatar.arm} material={flatMaterial} position={[0.29, 1.27, 0]} castShadow />
        <mesh ref={(m) => void (limbs.current.legL = m)} geometry={avatar.leg} material={flatMaterial} position={[-0.13, 0.56, 0]} castShadow />
        <mesh ref={(m) => void (limbs.current.legR = m)} geometry={avatar.leg} material={flatMaterial} position={[0.13, 0.56, 0]} castShadow />
      </group>
      <mesh ref={crown} position={[0, 2.02, 0]} rotation-x={Math.PI / 2} visible={false}>
        <torusGeometry args={[0.42, 0.045, 6, 24]} />
        <meshBasicMaterial color="#ffcf4a" toneMapped={false} />
      </mesh>
      <mesh ref={selfRing} position={[0, 0.06, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.52, 0.66, 40]} />
        <meshBasicMaterial color="#ffb84d" transparent opacity={0.9} depthWrite={false} toneMapped={false} />
      </mesh>
      <primitive object={labels.name.sprite} position={[0, NAME_Y, 0]} />
      <primitive object={labels.bubble.sprite} position={[0, BUBBLE_Y, 0]} renderOrder={2} />
    </group>
  );
});
ActorMesh.displayName = 'ActorMesh';

export const ActorsLayer = () => {
  const ids = useTownStore((s) => s.actorIds);
  return <>{ids.map((id) => <ActorMesh key={id} id={id} />)}</>;
};
