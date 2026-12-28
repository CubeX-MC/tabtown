import * as THREE from 'three';
import type { PlacedProp } from '../types/protocol';
import { PREFABS } from '../types/world';
import { box, mergeParts } from './geometry';
import { mulberry32 } from './random';
import { heightAt } from './relief';

/** 风化到底时保留的饱和度 */
const MIN_SATURATION = 0.55;
const MAX_MOSS = 16;
const MOSS = ['#5f7d45', '#6d8c4c', '#4f6b3e'] as const;
const MOTES_PER_PROP = 14;

export const seedOf = (id: string): number => [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** 褪色 + 程序化噪点 + 像素苔藓：全部烘焙进顶点色，不增加材质与绘制调用 */
export const weather = (geometry: THREE.BufferGeometry, wear: number, seed: number): THREE.BufferGeometry => {
  if (wear <= 0) return geometry;
  const rng = mulberry32(seed);
  const colors = geometry.getAttribute('color');
  const keep = 1 - (1 - MIN_SATURATION) * wear;
  for (let face = 0; face < colors.count; face += 3) {
    const grain = 1 - rng() * 0.28 * wear;
    for (let v = face; v < face + 3; v += 1) {
      const [r, g, b] = [colors.getX(v), colors.getY(v), colors.getZ(v)];
      const gray = r * 0.2126 + g * 0.7152 + b * 0.0722;
      colors.setXYZ(v, (gray + (r - gray) * keep) * grain, (gray + (g - gray) * keep) * grain, (gray + (b - gray) * keep) * grain);
    }
  }
  const positions = geometry.getAttribute('position');
  const moss = Array.from({ length: Math.round(MAX_MOSS * wear) }, () => {
    const v = Math.floor(rng() * positions.count);
    const size = 0.1 + rng() * 0.13;
    return box(size, size * 0.6, size, MOSS[Math.floor(rng() * MOSS.length)]!, { at: [positions.getX(v), Math.max(0.05, positions.getY(v)), positions.getZ(v)] });
  });
  return mergeParts([geometry, ...moss]);
};

/** 被遗忘之处：地面上一圈淡蓝残印 */
export const residue = ({ prefabId, pos }: PlacedProp): THREE.BufferGeometry => {
  const { radius } = PREFABS[prefabId];
  return new THREE.RingGeometry(radius * 0.8, radius, 28).rotateX(-Math.PI / 2).translate(pos.x, 0.07 + heightAt(pos.x, pos.z), pos.z);
};

/** 虚影周围上飘的微粒：起点烘焙，上升由着色器完成 */
export const motes = (props: readonly PlacedProp[]): THREE.BufferGeometry => {
  const points: number[] = [];
  const phases: number[] = [];
  for (const { id, prefabId, pos } of props) {
    const rng = mulberry32(seedOf(id));
    const radius = PREFABS[prefabId].radius + 0.3;
    for (let i = 0; i < MOTES_PER_PROP; i += 1) {
      const angle = rng() * Math.PI * 2;
      const reach = Math.sqrt(rng()) * radius;
      points.push(pos.x + Math.cos(angle) * reach, 0, pos.z + Math.sin(angle) * reach);
      phases.push(rng());
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    .setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
};
