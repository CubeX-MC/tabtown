import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey, PlacedProp } from '../types/protocol';
import { chunkCenter } from '../types/world';
import { air, MAX_LAMPS } from './atmosphere';
import { layoutOf, roomAt } from './layout';
import { BULBS } from './prefabs';
import { heightAt } from './relief';

interface Lamp {
  x: number;
  y: number;
  z: number;
  radius: number;
  isIndoor: boolean;
}
const STREET_RADIUS = 9.5;
const REFRESH_S = 0.4;
const DAY_ROOM_POWER = 0.55;

const lampsIn = (chunk: ChunkKey): Lamp[] => {
  const center = chunkCenter(chunk);
  return layoutOf(chunk).items.flatMap((it): Lamp[] => {
    const at = { x: center.x + it.x, z: center.z + it.z };
    if (it.kind === 'lamp') return [{ ...at, y: BULBS.lamp!.y + heightAt(at.x, at.z), radius: STREET_RADIUS, isIndoor: false }];
    if (it.kind === 'house' || it.kind === 'library') return [{ ...at, y: 2.2, radius: Math.max(it.size[0], it.size[2]) * 0.85, isIndoor: true }];
    return [];
  });
};
const lampOf = (p: PlacedProp): Lamp[] => {
  const bulb = BULBS[p.prefabId];
  return bulb && p.activationState !== 'blueprint' ? [{ x: p.pos.x, y: bulb.y + heightAt(p.pos.x, p.pos.z), z: p.pos.z, radius: STREET_RADIUS, isIndoor: false }] : [];
};

const GLOW_VERTEX = `uniform float power; varying float fade; void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0); mv.xyz += normalize(-mv.xyz) * 0.6;
  fade = power * smoothstep(90.0, 30.0, -mv.z); gl_Position = projectionMatrix * mv; gl_PointSize = min(900.0 / -mv.z, 190.0); }`;
const GLOW_FRAGMENT = `varying float fade; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.5);
  gl_FragColor = vec4(vec3(1.0, 0.745, 0.42) * a * fade * 0.6, 1.0); }`;

/** 夜里的灯：挑最近的几盏照亮四周，另画一层柔光晕。不用真实光源，也不加后期通道 */
export const LampLight = () => {
  const town = useTown();
  const chunks = useTownStore((s) => s.window);
  const props = useTownStore((s) => s.props);
  const artifacts = useTownStore((s) => s.artifacts);
  const lamps = useMemo(() => {
    const live = artifacts.flatMap((artifact): Lamp[] => {
      if (artifact.propKind !== 'lamp' || !artifact.pos || artifact.dismantled || artifact.activityKind === 'off' || artifact.stateText === 'off') return [];
      return [{ x: artifact.pos.x, y: (BULBS.lamp?.y ?? 3) + heightAt(artifact.pos.x, artifact.pos.z), z: artifact.pos.z, radius: STREET_RADIUS, isIndoor: false }];
    });
    const indoor = chunks.flatMap(lampsIn).filter((lamp) => lamp.isIndoor);
    return [...live, ...indoor, ...props.flatMap(lampOf)];
  }, [artifacts, chunks, props]);
  const nextAt = useRef(0);
  const halo = useMemo(() => {
    const points = lamps.filter((l) => !l.isIndoor).flatMap((l) => [l.x, l.y, l.z]);
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  }, [lamps]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { power: { value: 0 } }, vertexShader: GLOW_VERTEX, fragmentShader: GLOW_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }), []);
  useEffect(() => () => halo.dispose(), [halo]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => { nextAt.current = 0; }, [lamps]);

  const night = useRef(0);
  useFrame(({ clock }) => {
    const { x, z } = town.self.pos;
    const room = roomAt(x, z);
    air.room.value.set(room?.x ?? 0, room?.z ?? 0, room?.hx ?? -1, room?.hz ?? -1);
    night.current = air.night.value;
    material.uniforms.power!.value = night.current;
    air.lampPower.value = room ? Math.max(night.current, DAY_ROOM_POWER) : night.current;
    if (clock.elapsedTime < nextAt.current) return;
    nextAt.current = clock.elapsedTime + REFRESH_S;
    const isDay = night.current < DAY_ROOM_POWER;
    const near = lamps
      .filter((l) => !room || !isDay || l.isIndoor)
      .map((lamp) => ({ lamp, dist: Math.hypot(lamp.x - x, lamp.z - z) }))
      .sort((a, b) => a.dist - b.dist).slice(0, MAX_LAMPS);
    near.forEach(({ lamp }, i) => air.lamps.value[i]!.set(lamp.x, lamp.y, lamp.z, lamp.radius));
    air.lampCount.value = near.length;
  });
  return <points geometry={halo} material={material} frustumCulled={false} renderOrder={3} />;
};
