import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, chunkCenter, parseChunkKey, TOWN_SEED } from '../types/world';
import { breathe } from './atmosphere';
import { blend, blendRgb, sharesAt } from './biomes';
import { layoutOf, PLOT_SIZE, ROAD_HALF_WIDTH, type ChunkLayout } from './layout';
import { hashSeed, mulberry32 } from './random';
import { heightAt } from './relief';

const FADE_FROM_M = 24;
const FADE_TO_M = 40;
const EDGE_M = 0.35;
const DRY_LOW = [0.3, 0.29, 0.13];
const DRY_HIGH = [0.5, 0.45, 0.22];

const walker = { value: new THREE.Vector3() };

/** 一簇草：几片朝向各异的细长三角 */
const tuftGeometry = (blades: number): THREE.BufferGeometry => {
  // 叶片多时每片收窄，近看才不像三角旗
  const half = 0.028 * Math.min(1, 6 / blades + 0.12);
  const points = Array.from({ length: blades }, (_, i) => {
    const turn = i * 2.4 + 0.4;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const [x, z] = [c * 0.07 * Math.sqrt(i + 1), s * 0.07 * Math.sqrt(i + 1)];
    const high = 0.75 + 0.25 * ((i * 3) % 4) / 3;
    return [x - s * half, 0, z + c * half, x + s * half, 0, z - c * half, x + c * 0.1, high, z + s * 0.1];
  }).flat();
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  // 法线一律朝上，草与地面受光一致，不会显得脏
  return geometry.setAttribute('normal', new THREE.Float32BufferAttribute(points.map((_, i) => Number(i % 3 === 1)), 3));
};

const createMaterial = (): THREE.MeshLambertMaterial => {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.walker = walker;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tuft; attribute float rise; attribute vec3 low; attribute vec3 high; varying vec3 vLow; varying vec3 vHigh; uniform vec3 walker; varying float vTip;')
      .replace('#include <begin_vertex>', `
        float away = distance(cameraPosition.xz, (modelMatrix * vec4(tuft.x, 0.0, tuft.y, 1.0)).xz);
        float grow = tuft.w * (1.0 - smoothstep(${FADE_FROM_M.toFixed(1)}, ${FADE_TO_M.toFixed(1)}, away));
        float c = cos(tuft.z), s = sin(tuft.z);
        vec3 transformed = vec3(position.x * c - position.z * s, position.y * grow, position.x * s + position.z * c);
        transformed.y += grow > 0.01 ? rise : -9.0; vLow = low; vHigh = high;
        transformed.xz = transformed.xz * step(0.01, grow) + tuft.xy;
        vec2 base = (modelMatrix * vec4(tuft.x, 0.0, tuft.y, 1.0)).xz;
        float bend = position.y * position.y * grow;
        transformed.x += bend * (0.22 * sin(airTime * 1.7 + base.x * 0.45 + base.y * 0.3) + 0.08 * sin(airTime * 4.1 + base.x * 2.0));
        vec2 push = base - walker.xz; float near = 1.0 - smoothstep(0.2, 0.95, length(push));
        transformed.xz += normalize(push + 0.001) * near * position.y * 0.45; transformed.y -= position.y * grow * near * 0.6;
        vTip = position.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying float vTip; varying vec3 vLow; varying vec3 vHigh;\nvoid main() {')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = grassColor(vAir.xz, vLow, vHigh) * (0.94 + 0.34 * vTip * vTip);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  return breathe(material, { look: 'blade' });
};
const grassMaterial = createMaterial();

const isOnGrass = ({ plazaRadius, plot, footprints, wonder }: ChunkLayout, x: number, z: number): boolean => {
  if (Math.min(Math.abs(x), Math.abs(z)) < ROAD_HALF_WIDTH + EDGE_M || Math.hypot(x, z) < plazaRadius + 0.15) return false;
  if (x > plot.x - 0.2 && x < plot.x + PLOT_SIZE + 0.2 && z > plot.z - 0.2 && z < plot.z + PLOT_SIZE + 0.2) return false;
  if (wonder?.kind === 'pond' && Math.hypot(x - wonder.x, z - wonder.z) < wonder.r + 0.3) return false;
  return footprints.every((c) => (c.type === 'circle'
    ? Math.hypot(x - c.x, z - c.z) > c.r
    : Math.abs(x - c.x) > c.hx + 0.15 || Math.abs(z - c.z) > c.hz + 0.15));
};

const buildTufts = (chunk: ChunkKey, count: number, blades: number): THREE.InstancedBufferGeometry => {
  const layout = layoutOf(chunk);
  const rng = mulberry32(hashSeed(TOWN_SEED, ...parseChunkKey(chunk), 77));
  const center = chunkCenter(chunk);
  const data: number[] = [];
  const rises: number[] = [];
  const tints: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const [x, z, turn, high] = [(rng() - 0.5) * CHUNK_SIZE, (rng() - 0.5) * CHUNK_SIZE, rng() * 6.283, 0.2 + rng() ** 2 * 0.34];
    const keep = rng();
    if (!isOnGrass(layout, x, z)) continue;
    const shares = sharesAt(center.x + x, center.z + z);
    if (keep > blend(shares, (b) => b.grass)) continue;
    data.push(x, z, turn, high * blend(shares, (b) => b.grassHeight));
    rises.push(heightAt(center.x + x, center.z + z) - 0.02);
    // 荒漠与雪地里稀疏的草仍是草的颜色
    const dry = blend(shares, (b) => Math.max(b.sand, b.snow));
    const own = (rgb: readonly number[], plain: readonly number[]) => rgb.map((v, k) => Math.round(255 * (v * (1 - dry) + plain[k]! * dry)));
    tints.push(...own(blendRgb(shares, (b) => b.low), DRY_LOW), ...own(blendRgb(shares, (b) => b.high), DRY_HIGH));
  }
  const source = tuftGeometry(blades);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position'));
  geometry.setAttribute('normal', source.getAttribute('normal'));
  geometry.setAttribute('tuft', new THREE.InstancedBufferAttribute(new Float32Array(data), 4));
  geometry.setAttribute('rise', new THREE.InstancedBufferAttribute(new Float32Array(rises), 1));
  const colors = new THREE.InstancedInterleavedBuffer(new Uint8Array(tints), 6);
  geometry.setAttribute('low', new THREE.InterleavedBufferAttribute(colors, 3, 0, true));
  geometry.setAttribute('high', new THREE.InterleavedBufferAttribute(colors, 3, 3, true));
  geometry.instanceCount = data.length / 4;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), CHUNK_SIZE * 0.72);
  return geometry;
};

const ChunkGrass = memo(({ chunk, count, blades }: { chunk: ChunkKey; count: number; blades: number }) => {
  const town = useTown();
  const mesh = useRef<THREE.Mesh>(null);
  const geometry = useMemo(() => buildTufts(chunk, count, blades), [chunk, count, blades]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const { x, z } = chunkCenter(chunk);
  useFrame(() => {
    if (!mesh.current) return;
    // 整块都在淡出距离之外就不画
    const { pos } = town.self;
    const gap = Math.max(Math.abs(pos.x - x), Math.abs(pos.z - z)) - CHUNK_SIZE / 2;
    mesh.current.visible = gap < FADE_TO_M;
  });
  return <mesh ref={mesh} geometry={geometry} material={grassMaterial} position={[x, 0, z]} receiveShadow />;
});
ChunkGrass.displayName = 'ChunkGrass';

/** 草丛：每片街区一次绘制调用，摆动、避让脚步与远处淡出都在显卡上完成 */
export const GrassLayer = ({ count, blades }: { count: number; blades: number }) => {
  const town = useTown();
  const chunks = useTownStore((s) => s.window);
  useFrame(() => void walker.value.set(town.self.pos.x, 0, town.self.pos.z));
  return <>{chunks.map((chunk) => <ChunkGrass key={chunk} chunk={chunk} count={count} blades={blades} />)}</>;
};
