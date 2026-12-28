import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { advance, type Walker } from '../app/navigate';
import { actors } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { BIRD_COUNT, catSeat, chatCircle, createBird, flockSpot, isStartled, poseBird, rngFor, takeOff, type Bird, type CatSeat } from './creatures';
import { skyAt } from './dayCycle';
import { blob, box, cone, cylinder, flatMaterial, glowMaterial, mergeParts } from './geometry';
import { heightAt } from './relief';
import { between } from './random';
import { lerpAngle } from './interpolation';

/** 猫、鸟、萤火虫与纸灯：只渲染当前街区，每种一两次绘制调用 */
const CAT_SPEED = 1.5;
const RETARGET_S = 1.5;
const ARRIVED_M = 0.6;
const FIREFLIES = 26;
const LANTERNS = 5;
const NIGHT_GLOW = 0.55;

const nightOf = (seconds: number): number => {
  const { from, to, k } = skyAt(seconds);
  return THREE.MathUtils.clamp((from.glow + (to.glow - from.glow) * k - NIGHT_GLOW) / (1 - NIGHT_GLOW), 0, 1);
};

const COATS = [['#d98c45', '#fff3df'], ['#4a4540', '#e9e2d6'], ['#e9e2d6', '#c8a27a']] as const;
const buildCat = (coat: readonly [string, string]) => {
  const [fur, belly] = coat;
  return {
    body: mergeParts([
      blob(0.2, fur, { at: [0, 0.27, -0.06], scale: [0.85, 0.85, 1.45] }),
      blob(0.13, belly, { at: [0, 0.24, 0.14], scale: [0.9, 1, 0.8] }),
      blob(0.15, fur, { at: [0, 0.46, 0.24] }),
      blob(0.07, belly, { at: [0, 0.42, 0.35], scale: [1.1, 0.7, 0.6] }),
      ...[-1, 1].flatMap((s) => [
        cone(0.076, 0.14, 4, fur, { at: [s * 0.085, 0.595, 0.23], rot: [0, 0, -s * 0.18] }),
        cone(0.04, 0.08, 4, '#ec9a8c', { at: [s * 0.085, 0.595, 0.265] }),
        box(0.032, 0.041, 0.03, '#2f2a26', { at: [s * 0.055, 0.48, 0.363] }),
        box(0.11, 0.009, 0.009, belly, { at: [s * 0.11, 0.426, 0.36], rot: [0, s * 0.22, 0] }),
      ]),
      blob(0.022, '#ac5750', { at: [0, 0.438, 0.39] }),
      cylinder(0.118, 0.121, 0.04, 8, '#bc4938', { at: [0, 0.348, 0.201] }),
      blob(0.036, '#f5bf47', { at: [0, 0.32, 0.32] }),
    ]),
    leg: mergeParts([cylinder(0.035, 0.035, 0.18, 5, fur, { at: [0, -0.09, 0] }), box(0.07, 0.04, 0.09, belly, { at: [0, -0.18, 0.015] })]),
    tail: mergeParts([cylinder(0.025, 0.035, 0.3, 5, fur, { at: [0, 0.15, 0] }), blob(0.04, belly, { at: [0, 0.31, 0] })]),
  };
};
const LEGS = [[-0.09, 0.16], [0.09, 0.16], [-0.09, -0.24], [0.09, -0.24]] as const;

const Cat = ({ chunk }: { chunk: ChunkKey }) => {
  const town = useTown();
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Mesh>(null);
  const tail = useRef<THREE.Mesh>(null);
  const legs = useRef<(THREE.Mesh | null)[]>([]);
  const parts = useMemo(() => buildCat(COATS[Math.floor(rngFor(chunk, 0, 5)() * COATS.length)]!), [chunk]);
  useEffect(() => () => Object.values(parts).forEach((g) => g.dispose()), [parts]);
  const state = useRef<{ walker: Walker; seat: CatSeat; nextLook: number; lift: number } | null>(null);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const seconds = town.clock.seconds();
    if (!state.current) {
      const seat = catSeat(chunk, useTownStore.getState().props, seconds, null, Date.now());
      state.current = { walker: { actor: { pos: { x: seat.x, y: 0, z: seat.z }, rotY: 0 }, route: [] }, seat, nextLook: 0, lift: 0 };
    }
    const cat = state.current;
    if (t > cat.nextLook) {
      cat.nextLook = t + RETARGET_S;
      const next = catSeat(chunk, useTownStore.getState().props, seconds, chatCircle(Date.now()), Date.now());
      // 人堆只要还在附近就不必挪窝，否则每说一句话猫就换个位置
      if (Math.hypot(next.look.x - cat.seat.look.x, next.look.z - cat.seat.look.z) > 1.5 || Math.hypot(next.x - cat.seat.x, next.z - cat.seat.z) > 6) cat.seat = next;
    }
    const { actor } = cat.walker;
    const isWalking = Math.hypot(actor.pos.x - cat.seat.x, actor.pos.z - cat.seat.z) > ARRIVED_M && advance(cat.walker, cat.seat, CAT_SPEED, Math.min(dt, 0.1));
    if (!isWalking) actor.rotY = lerpAngle(actor.rotY, Math.atan2(cat.seat.look.x - actor.pos.x, cat.seat.look.z - actor.pos.z), Math.min(1, dt * 4));
    // 坐下时前身抬起、后腿收拢
    cat.lift += ((isWalking ? 0 : 1) - cat.lift) * Math.min(1, dt * 5);
    root.current?.position.set(actor.pos.x, heightAt(actor.pos.x, actor.pos.z), actor.pos.z);
    root.current?.rotation.set(0, actor.rotY, 0);
    body.current?.rotation.set(-0.42 * cat.lift, 0, 0);
    body.current?.position.set(0, Math.abs(Math.sin(t * 11)) * 0.02 * (1 - cat.lift) - 0.01 * cat.lift, 0);
    tail.current?.rotation.set(-0.9 - 0.75 * cat.lift, 0, Math.sin(t * (isWalking ? 5 : 1.6)) * 0.45);
    legs.current.forEach((leg, i) => {
      if (!leg) return;
      const isBack = i > 1;
      // 前腿随胸口抬起、收近，后腿放低蜷住
      leg.position.set(LEGS[i]![0], 0.2 + (isBack ? -0.09 : 0.05) * cat.lift, LEGS[i]![1] - (isBack ? 0 : 0.08) * cat.lift);
      leg.scale.y = isBack ? 1 : 1 + 0.3 * cat.lift;
      leg.rotation.x = Math.sin(t * 11 + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.55 * (1 - cat.lift) + (isBack ? -1.3 * cat.lift : 0);
    });
  });
  return (
    <group ref={root}>
      <mesh ref={body} geometry={parts.body} material={flatMaterial} castShadow />
      <mesh ref={tail} geometry={parts.tail} material={flatMaterial} position={[0, 0.28, -0.3]} />
      {LEGS.map(([x, z], i) => <mesh key={i} ref={(m) => void (legs.current[i] = m)} geometry={parts.leg} material={flatMaterial} position={[x, 0.2, z]} />)}
    </group>
  );
};

const scratch = new THREE.Object3D();
const wingFrame = new THREE.Object3D();
wingFrame.rotation.order = 'YXZ';

const Birds = ({ chunk }: { chunk: ChunkKey }) => {
  const town = useTown();
  const bodies = useRef<THREE.InstancedMesh>(null);
  const wings = useRef<THREE.InstancedMesh>(null);
  const parts = useMemo(() => ({
    body: mergeParts([
      blob(0.11, '#8d97a3', { at: [0, 0.14, 0], scale: [0.8, 0.8, 1.35] }),
      blob(0.074, '#527482', { at: [0, 0.25, 0.12] }),
      blob(0.081, '#f5e2bb', { at: [0, 0.153, 0.083] }),
      ...[-1, 1].flatMap((side) => [
        blob(0.015, '#232433', { at: [side * 0.05, 0.26, 0.16] }),
        box(0.018, 0.08, 0.02, '#cf804c', { at: [side * 0.034, 0.04, 0] }),
      ]),
      cone(0.02, 0.06, 4, '#e8b04a', { at: [0, 0.245, 0.2], rot: [Math.PI / 2, 0, 0] }),
      box(0.09, 0.02, 0.14, '#6c7682', { at: [0, 0.15, -0.18] }),
    ]),
    wing: mergeParts([
      blob(0.12, '#a9b2bc', { at: [0.105, 0, 0], scale: [1, 0.19, 0.79] }),
      blob(0.092, '#536279', { at: [0.205, 0, 0], scale: [1, 0.16, 0.67] }),
    ]),
  }), []);
  useEffect(() => () => Object.values(parts).forEach((g) => g.dispose()), [parts]);
  const flock = useRef<{ birds: Bird[]; turn: number }>({ birds: [], turn: -1 });

  useFrame(({ clock }) => {
    if (!bodies.current || !wings.current) return;
    const t = clock.elapsedTime;
    const isAwake = nightOf(town.clock.seconds()) < 0.6;
    bodies.current.visible = wings.current.visible = isAwake;
    if (!isAwake) return;
    const state = flock.current;
    if (state.turn < 0) {
      const home = flockSpot(chunk, 0);
      Object.assign(state, { turn: 0, birds: Array.from({ length: BIRD_COUNT }, (_, i) => createBird(home, i)) });
    }
    const walkers = [...actors.values()].filter((a) => a.anim === 'walk').map((a) => a.pos);
    if (isStartled(state.birds, walkers)) {
      state.turn += 1;
      state.birds = takeOff(state.birds, flockSpot(chunk, state.turn), t);
    }
    state.birds = state.birds.map((b, i) => poseBird(b, i, t));
    state.birds.forEach((b, i) => {
      const peck = b.flight ? 0 : Math.max(0, Math.sin(t * 3 + i * 2.1) - 0.55) * 1.3;
      const lift = heightAt(b.x, b.z);
      scratch.position.set(b.x, b.y + lift, b.z);
      scratch.rotation.set(peck, b.rotY, 0);
      scratch.updateMatrix();
      bodies.current!.setMatrixAt(i, scratch.matrix);
      for (const side of [0, 1]) {
        wingFrame.position.set(b.x, b.y + 0.18 + lift, b.z);
        // 收拢时贴着身体，飞起来才展开
        wingFrame.rotation.set(0, b.rotY + side * Math.PI, b.flight ? b.wing : -1.35);
        wingFrame.scale.setScalar(b.flight ? 1 : 0.55);
        wingFrame.updateMatrix();
        wings.current!.setMatrixAt(i * 2 + side, wingFrame.matrix);
      }
    });
    bodies.current.instanceMatrix.needsUpdate = true;
    wings.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={bodies} args={[parts.body, flatMaterial, BIRD_COUNT]} frustumCulled={false} />
      <instancedMesh ref={wings} args={[parts.wing, flatMaterial, BIRD_COUNT * 2]} frustumCulled={false} />
    </>
  );
};

/** 夜里才亮起来的东西：草丛里的萤火虫，和慢慢飘过街区的纸灯 */
const NightLights = ({ chunk }: { chunk: ChunkKey }) => {
  const town = useTown();
  const flies = useRef<THREE.InstancedMesh>(null);
  const lanterns = useRef<THREE.InstancedMesh>(null);
  const { fly, lantern, seeds, floats } = useMemo(() => {
    const rng = rngFor(chunk, 0, 31);
    return {
      fly: blob(0.045, '#e9ff9a'),
      lantern: mergeParts([
        cylinder(0.24, 0.19, 0.42, 8, '#ffb45e'), cylinder(0.2, 0.24, 0.05, 8, '#ffd9a0', { at: [0, 0.23, 0] }), box(0.02, 0.2, 0.02, '#c8553d', { at: [0, -0.3, 0] }),
      ]),
      seeds: Array.from({ length: FIREFLIES }, () => ({ x: between(rng, -26, 26), z: between(rng, -26, 26), phase: rng() * 20, y: between(rng, 0.5, 1.8) })).map((s) => ({ ...s, lift: heightAt(chunkCenter(chunk).x + s.x, chunkCenter(chunk).z + s.z) })),
      floats: Array.from({ length: LANTERNS }, () => ({ x: between(rng, -24, 24), phase: rng() * 60, y: between(rng, 6, 10) })),
    };
  }, [chunk]);
  useEffect(() => () => { fly.dispose(); lantern.dispose(); }, [fly, lantern]);
  const { x: cx, z: cz } = useMemo(() => chunkCenter(chunk), [chunk]);

  useFrame(({ clock }) => {
    if (!flies.current || !lanterns.current) return;
    const seconds = town.clock.seconds();
    const night = nightOf(seconds);
    flies.current.visible = lanterns.current.visible = night > 0.02;
    if (night <= 0.02) return;
    const t = clock.elapsedTime;
    scratch.rotation.set(0, 0, 0);
    seeds.forEach((s, i) => {
      const p = t * 0.35 + s.phase;
      scratch.position.set(cx + s.x + Math.sin(p) * 1.6, s.lift + s.y + Math.sin(p * 2.3) * 0.35, cz + s.z + Math.cos(p * 0.8) * 1.6);
      scratch.scale.setScalar(night * Math.max(0, Math.sin(t * 1.7 + s.phase * 3)));
      scratch.updateMatrix();
      flies.current!.setMatrixAt(i, scratch.matrix);
    });
    floats.forEach((f, i) => {
      // 用公共时钟，大家看到的是同一盏灯飘过
      const along = ((seconds * 0.45 + f.phase) % 60) - 30;
      scratch.position.set(cx + f.x + Math.sin(along * 0.2) * 2, f.y + Math.sin(seconds * 0.5 + f.phase) * 0.4, cz + along);
      scratch.rotation.set(0, along * 0.1, Math.sin(t * 0.8 + i) * 0.08);
      scratch.scale.setScalar(night * Math.min(1, (30 - Math.abs(along)) / 4));
      scratch.updateMatrix();
      lanterns.current!.setMatrixAt(i, scratch.matrix);
    });
    flies.current.instanceMatrix.needsUpdate = true;
    lanterns.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={flies} args={[fly, glowMaterial, FIREFLIES]} frustumCulled={false} />
      <instancedMesh ref={lanterns} args={[lantern, glowMaterial, LANTERNS]} frustumCulled={false} />
    </>
  );
};

export const CreaturesLayer = () => {
  const chunk = useTownStore((s) => s.chunk);
  return (
    <group key={chunk}>
      <Cat chunk={chunk} />
      <Birds chunk={chunk} />
      <NightLights chunk={chunk} />
    </group>
  );
};
