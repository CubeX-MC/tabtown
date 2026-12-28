import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { air } from './atmosphere';
import { regionOf, type MoteKind } from './biomes';
import { mulberry32 } from './random';
import { chunkAt } from '../types/world';

interface MoteLook {
  color: string;
  size: number;
  /** 每秒上升（负为飘落） */
  rise: number;
  sway: number;

  isGlowing: boolean;
  density: number;
}
const LOOKS: Record<MoteKind, MoteLook> = {
  pollen: { color: '#fff3c4', size: 0.05, rise: 0.06, sway: 0.6, isGlowing: false, density: 0.45 },
  leaf: { color: '#e58a35', size: 0.13, rise: -0.7, sway: 1.1, isGlowing: false, density: 0.55 },
  petal: { color: '#ffc9da', size: 0.1, rise: -0.55, sway: 1.2, isGlowing: false, density: 1 },
  snow: { color: '#ffffff', size: 0.07, rise: -0.9, sway: 0.5, isGlowing: false, density: 1 },
  dust: { color: '#f2cf98', size: 0.06, rise: -0.05, sway: 2.4, isGlowing: false, density: 0.8 },
  spore: { color: '#8ff5dc', size: 0.07, rise: 0.22, sway: 0.5, isGlowing: true, density: 0.9 },
  spark: { color: '#c9b0ff', size: 0.07, rise: 0.12, sway: 0.3, isGlowing: true, density: 0.8 },
  ember: { color: '#ff9a4a', size: 0.065, rise: 0.75, sway: 0.8, isGlowing: true, density: 0.8 },
};
const BOX_M = 26;
const TALL_M = 9;

const VERTEX = `attribute vec3 seed; uniform float time; uniform vec3 center; uniform float rise; uniform float sway; uniform float size; uniform float scale; varying float vShow; varying float vTurn;
void main(){
  float phase = seed.x * 37.0 + seed.z * 11.0;
  vec3 p = seed * vec3(${BOX_M}.0, ${TALL_M}.0, ${BOX_M}.0);
  p.y = mod(p.y + time * rise * (0.7 + 0.6 * seed.x), ${TALL_M}.0);
  p.x += sin(time * 0.7 + phase) * sway + time * 0.25; p.z += cos(time * 0.5 + phase * 1.3) * sway * 0.7;
  // 跟着人走的无缝盒子：走出一侧就从另一侧回来
  p.xz = mod(p.xz - center.xz, ${BOX_M}.0) - ${BOX_M / 2}.0 + center.xz;
  p.y += center.y - 0.6;
  vec4 mv = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  float edge = 1.0 - smoothstep(${BOX_M / 2 - 4}.0, ${BOX_M / 2}.0, length(p.xz - center.xz));
  float h = p.y - center.y + 0.6; vShow = edge * smoothstep(0.0, 0.8, h) * smoothstep(${TALL_M}.0, ${TALL_M - 2}.0, h) * (0.55 + 0.45 * sin(time * 2.0 + phase * 3.0));
  vTurn = time * (0.6 + seed.y) + phase; gl_PointSize = size * scale / -mv.z; }`;
const FRAGMENT = `uniform vec3 color; uniform float opacity; uniform float flat_; varying float vShow; varying float vTurn;
void main(){ vec2 p = gl_PointCoord - 0.5; float c = cos(vTurn), s = sin(vTurn); p = mat2(c, -s, s, c) * p; p.y *= 1.0 + flat_; float d = length(p) * 2.0;
  float a = mix(exp(-d * d * 5.0), smoothstep(1.0, 0.8, d), min(flat_, 1.0)); if (a * vShow < 0.02) discard; gl_FragColor = vec4(color, a * vShow * opacity);
  #include <colorspace_fragment>
}`;

/** 每片区域自己的空气：飘雪、落花、孢子、余烬。一次绘制调用，位置全在显卡上推算 */
export const AmbientMotes = ({ count }: { count: number }) => {
  const town = useTown();
  const points = useRef<THREE.Points>(null);
  const kind = useRef<MoteKind | null>(null);
  const shown = useRef(0);
  const [geometry, material] = useMemo(() => {
    const rng = mulberry32(501);
    const seeds = Float32Array.from({ length: count * 3 }, rng);
    const g = new THREE.BufferGeometry().setAttribute('seed', new THREE.BufferAttribute(seeds, 3)).setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const m = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
      uniforms: {
        time: { value: 0 }, center: { value: new THREE.Vector3() }, rise: { value: 0 }, sway: { value: 0 }, size: { value: 0 }, scale: { value: 1 },
        color: { value: new THREE.Color() }, opacity: { value: 0 }, flat_: { value: 0 },
      },
    });
    return [g, m] as const;
  }, [count]);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  useFrame(({ gl, camera }, dt) => {
    const { pos } = town.self;
    const wanted = regionOf(chunkAt(pos)).biome.mote;
    const u = material.uniforms;
    // 换区域时先淡出旧的，再换成新的
    shown.current += ((kind.current === wanted ? 1 : 0) - shown.current) * Math.min(1, dt * 2.5);
    if (kind.current !== wanted && shown.current < 0.04) {
      kind.current = wanted;
      const look = LOOKS[wanted];
      (u.color!.value as THREE.Color).set(look.color).multiplyScalar(look.isGlowing ? 1.8 : 1);
      Object.assign(u.rise!, { value: look.rise });
      Object.assign(u.sway!, { value: look.sway });
      Object.assign(u.size!, { value: look.size });
      Object.assign(u.flat_!, { value: wanted === 'leaf' || wanted === 'petal' ? 0.9 : 0 });
      material.blending = look.isGlowing ? THREE.AdditiveBlending : THREE.NormalBlending;
      geometry.setDrawRange(0, Math.round(count * look.density));
    }
    const isDim = kind.current && !LOOKS[kind.current].isGlowing;
    u.opacity!.value = shown.current * (air.room.value.w > 0 ? 0 : 0.9) * (isDim ? 1 - air.night.value * 0.65 : 1);
    u.time!.value = air.time.value;
    (u.center!.value as THREE.Vector3).set(pos.x, air.focus.value.y - 1.4, pos.z);
    u.scale!.value = gl.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2));
  });
  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />;
};
