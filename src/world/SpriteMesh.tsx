import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { actors, type ActorRuntime } from '../state/actors';
import { clarityAt } from '../state/hearing';
import { chunkAt } from '../types/world';
import { blob, box, cone, cylinder, flatMaterial, glowMaterial, mergeParts } from './geometry';
import { heightAt } from './relief';
import { BUBBLE_STYLE, createTextSprite } from './textSprite';

/** 小精灵的模样：一眼就看得出不是人。没有名牌，也没有台词，只会冒一个符号 */
const EMOTE_Y = 1.35;

const buildTidier = () => ({
  shell: mergeParts([
    box(0.52, 0.42, 0.46, '#7f9aa3', { at: [0, 0.42, 0] }),
    box(0.56, 0.06, 0.5, '#c9a45c', { at: [0, 0.66, 0] }),
    box(0.54, 0.065, 0.49, '#3d505e', { at: [0, 0.24, 0] }),
    box(0.4, 0.175, 0.048, '#213747', { at: [0, 0.48, 0.242] }),
    cylinder(0.018, 0.025, 0.15, 5, '#3d505e', { at: [0.14, 0.76, 0] }),
    blob(0.055, '#df6541', { at: [0.14, 0.84, 0] }),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => cylinder(0.1, 0.1, 0.07, 10, '#4a4540', { at: [x * 0.27, 0.12, z * 0.15], rot: [0, 0, Math.PI / 2] }))),
    ...[-1, 1].map((s) => box(0.06, 0.06, 0.34, '#c9a45c', { at: [s * 0.2, 0.34, 0.36] })),
  ]),
  glow: mergeParts([-1, 1].map((s) => box(0.065, 0.1, 0.02, '#a8f0e2', { at: [s * 0.09, 0.48, 0.27] }))),
  // 背后的发条
  spinner: mergeParts([cylinder(0.02, 0.02, 0.16, 6, '#c9a45c', { rot: [Math.PI / 2, 0, 0] }), box(0.26, 0.09, 0.03, '#c9a45c', { at: [0, 0, -0.09] })]),
});
const buildLantern = () => ({
  shell: mergeParts([
    cone(0.3, 0.18, 6, '#5b4a6b', { at: [0, 1.02, 0] }), cylinder(0.2, 0.2, 0.05, 6, '#5b4a6b', { at: [0, 0.52, 0] }),
    blob(0.05, '#c9a45c', { at: [0, 1.15, 0] }),
    cylinder(0.28, 0.29, 0.032, 6, '#e4b966', { at: [0, 0.93, 0] }),
    cylinder(0.19, 0.14, 0.05, 6, '#e4b966', { at: [0, 0.48, 0] }),
    ...Array.from({ length: 6 }, (_, i) => {
      const a = i * Math.PI / 3;
      return box(0.025, 0.4, 0.025, '#5b4a6b', { at: [Math.sin(a) * 0.172, 0.74, Math.cos(a) * 0.172] });
    }),
  ]),
  glow: mergeParts([cylinder(0.17, 0.15, 0.36, 6, '#ffd27a', { at: [0, 0.74, 0] })]),
  spinner: mergeParts([box(0.03, 0.26, 0.03, '#c8553d', { at: [0, -0.13, 0] })]),
});
const SPINNER_AT = [[0, 0.46, -0.3], [0, 0.5, 0]] as const;

/** 新访客连上后的几秒里两边都会各带一对；所有人都只显示编号最小的那只，看不出交接 */
const isSpare = (me: ActorRuntime): boolean => {
  for (const a of actors.values()) {
    if (a.kind === 'sprite' && a.id < me.id && a.name === me.name && chunkAt(a.pos) === chunkAt(me.pos)) return true;
  }
  return false;
};

export const SpriteMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  const isLantern = (actors.get(id)?.avatarSeed ?? 0) % 2 === 1;
  const root = useRef<THREE.Group>(null);
  const hull = useRef<THREE.Group>(null);
  const spinner = useRef<THREE.Mesh>(null);
  const parts = useMemo(() => (isLantern ? buildLantern() : buildTidier()), [isLantern]);
  const emote = useMemo(() => createTextSprite(BUBBLE_STYLE), []);
  useEffect(() => () => Object.values(parts).forEach((g) => g.dispose()), [parts]);
  useEffect(() => () => emote.dispose(), [emote]);

  useFrame(({ clock }) => {
    const actor = actors.get(id);
    if (!actor || !root.current || !hull.current || !spinner.current) return;
    root.current.visible = !town.isHidden(actor.ownerPeerId) && !isSpare(actor);
    const t = clock.elapsedTime;
    const isBusy = actor.anim === 'inspect';
    const isHappy = actor.anim === 'clap';
    root.current.position.set(actor.pos.x, heightAt(actor.pos.x, actor.pos.z), actor.pos.z);
    root.current.rotation.y = actor.rotY + (isHappy ? t * 6 : 0);
    hull.current.position.y = isLantern ? 0.12 + Math.sin(t * 2.2) * 0.07 : Math.abs(Math.sin(t * 9)) * (actor.anim === 'walk' ? 0.025 : 0);
    hull.current.rotation.set(isBusy ? 0.32 + Math.sin(t * 7) * 0.08 : 0, 0, isLantern ? Math.sin(t * 1.4) * 0.07 : 0);
    if (isLantern) spinner.current.rotation.z = Math.sin(t * 2) * 0.3;
    else spinner.current.rotation.z += actor.anim === 'idle' ? 0.01 : 0.09;
    emote.set(actor.emote && Date.now() < actor.emoteUntil ? actor.emote : '');
    emote.setOpacity(clarityAt(Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z)));
  });
  return (
    <group ref={root}>
      <group ref={hull}>
        <mesh geometry={parts.shell} material={flatMaterial} castShadow />
        <mesh geometry={parts.glow} material={glowMaterial} />
        <mesh ref={spinner} geometry={parts.spinner} material={flatMaterial} position={SPINNER_AT[isLantern ? 1 : 0]} />
      </group>
      <primitive object={emote.sprite} position={[0, EMOTE_Y, 0]} renderOrder={2} />
    </group>
  );
});
SpriteMesh.displayName = 'SpriteMesh';
