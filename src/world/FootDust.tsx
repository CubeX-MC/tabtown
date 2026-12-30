import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { playFootstep, surfaceKindAt } from '../audio/foley';
import { actors, type ActorRuntime } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import { air } from './atmosphere';
import { floorAt } from './blockWalls';
import { createDust, puffScale } from './dust';
import { heightAt } from './relief';

const POOL = 72;
const NEAR_M = 24;
const WALK_STEP_S = 0.35;
const RUN_STEP_S = 0.24;
const GROUNDED_M = 0.08;
const HEAVY_LANDING_M = 0.5;
const WET_FROM = 0.35;
const DRY_COLOR = '#efe0c6';
const WET_COLOR = '#dcecf2';

/** 每个人的步点：离下一步还有多久、上次在空中到过多高 */
interface Track { wait: number; top: number }

/** 跑动与落地时脚下的尘土，下雨时换成水花；自己的脚步还有声音 */
export const FootDust = () => {
  const town = useTown();
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dust = useMemo(() => createDust(POOL, Math.random), []);
  const tracks = useMemo(() => new WeakMap<ActorRuntime, Track>(), []);
  const [geometry, material] = useMemo(() => [
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ color: DRY_COLOR, transparent: true, opacity: 0.62, depthWrite: false, flatShading: true }),
  ] as const, []);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  const tread = (actor: ActorRuntime, dt: number, isWet: boolean) => {
    const { pos } = actor;
    const track = tracks.get(actor) ?? { wait: 0, top: 0 };
    tracks.set(actor, track);
    const floor = pos.y > 0 ? floorAt(pos.x, pos.z, pos.y) : 0;
    const at = { x: pos.x, y: floor + heightAt(pos.x, pos.z), z: pos.z, isWet };
    if (pos.y - floor > GROUNDED_M) {
      track.top = Math.max(track.top, pos.y - floor);
      return;
    }
    if (track.top > HEAVY_LANDING_M) dust.kick({ ...at, count: 10, force: 1.9 });
    track.top = 0;
    if (actor.anim !== 'walk') {
      track.wait = 0;
      return;
    }
    track.wait -= dt;
    if (track.wait > 0) return;
    const isRunning = actor.pose === 'run';
    track.wait = isRunning ? RUN_STEP_S : WALK_STEP_S;
    if (isRunning || isWet) dust.kick({ ...at, count: isRunning ? 4 : 2, force: isRunning ? 0.95 : 0.6 });
    if (actor.id === town.self.id && actor.pose !== 'crouch') {
      playFootstep(surfaceKindAt(pos.x, pos.z), isRunning);
    }
  };

  useFrame((_, dt) => {
    if (!mesh.current) return;
    const { x, z } = town.self.pos;
    const isWet = air.wet.value > WET_FROM && air.room.value.w === 0;
    const { isFirstPerson } = useTownStore.getState();
    material.color.set(isWet ? WET_COLOR : DRY_COLOR);
    for (const actor of actors.values()) {
      if (actor.kind === 'sprite' || Math.hypot(actor.pos.x - x, actor.pos.z - z) > NEAR_M || town.isHidden(actor.ownerPeerId)) continue;
      tread(actor, dt, isWet);
    }
    dust.step(dt);
    const isAnyAlive = dust.puffs.some((p) => p.life > 0);
    mesh.current.visible = isAnyAlive && !isFirstPerson;
    if (!isAnyAlive) return;
    dust.puffs.forEach((p, i) => {
      const s = puffScale(p);
      mesh.current!.setMatrixAt(i, matrix.makeScale(s, s, s).setPosition(p.x, p.y, p.z));
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[geometry, material, POOL]} frustumCulled={false} renderOrder={2} visible={false} />;
};
