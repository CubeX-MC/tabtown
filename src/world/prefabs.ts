import type * as THREE from 'three';
import type { PrefabId } from '../types/protocol';
import { blob, box, cone, cylinder, gable, mergeParts } from './geometry';

const WOOD = '#9a6a43';
const DARK = '#3f4a4a';
const STONE = '#a39b8f';
const PLASTER = '#f0dfc0';

const legs = (dx: number, h: number, dz: number, color: string) =>
  [-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.1, h, 0.1, color, { at: [x * dx, h / 2, z * dz] })));

const BUILDERS: Record<PrefabId, (color: string) => THREE.BufferGeometry[]> = {
  bench: (c) => [
    box(1.7, 0.09, 0.5, c, { at: [0, 0.48, 0] }),
    box(1.7, 0.4, 0.08, c, { at: [0, 0.82, -0.24], rot: [-0.15, 0, 0] }),
    ...legs(0.72, 0.46, 0.18, DARK),
  ],
  lamp: (c) => [
    cylinder(0.16, 0.22, 0.25, 6, c, { at: [0, 0.12, 0] }),
    cylinder(0.05, 0.07, 2.8, 6, c, { at: [0, 1.5, 0] }),
    cone(0.34, 0.24, 6, c, { at: [0, 3.24, 0] }),
  ],
  tree: (c) => [
    cylinder(0.14, 0.24, 1.3, 5, WOOD, { at: [0, 0.65, 0] }),
    blob(1.05, c, { at: [0, 2, 0], scale: [1, 1.1, 1] }),
    blob(0.7, c, { at: [0.55, 2.6, 0.2] }),
  ],
  signpost: (c) => [
    cylinder(0.07, 0.09, 1.7, 5, WOOD, { at: [0, 0.85, 0] }),
    box(1.3, 0.55, 0.09, c, { at: [0, 1.5, 0.06] }),
  ],
  stall: (c) => [
    box(2.4, 0.9, 1, WOOD, { at: [0, 0.45, 0.2] }),
    ...legs(1.15, 2.3, 0.75, DARK),
    gable(2.7, 0.6, 2, c, { at: [0, 2.25, 0] }),
    blob(0.16, '#e07a5f', { at: [-0.6, 1.02, 0.3] }),
    blob(0.16, '#f2cc8f', { at: [-0.25, 1.02, 0.25] }),
    blob(0.16, '#94ad4e', { at: [0.4, 1.02, 0.3] }),
  ],
  lighthouse: (c) => [
    cylinder(1.25, 1.5, 0.5, 10, STONE, { at: [0, 0.25, 0] }),
    cylinder(0.82, 1.1, 1.7, 10, PLASTER, { at: [0, 1.35, 0] }),
    cylinder(0.68, 0.82, 1.3, 10, c, { at: [0, 2.85, 0] }),
    cylinder(0.56, 0.68, 1.2, 10, PLASTER, { at: [0, 4.1, 0] }),
    cylinder(0.92, 0.92, 0.12, 10, DARK, { at: [0, 4.76, 0] }),
    ...[0, 1, 2, 3].map((i) => box(0.07, 0.75, 0.07, DARK, { at: [Math.cos(i * 1.571 + 0.785) * 0.52, 5.2, Math.sin(i * 1.571 + 0.785) * 0.52] })),
    cone(0.82, 0.7, 10, c, { at: [0, 5.92, 0] }),
    box(0.6, 1.1, 0.12, WOOD, { at: [0, 1.05, 1.12] }),
  ],
  knowledge_pavilion: (c) => [
    cylinder(1.9, 2, 0.28, 6, STONE, { at: [0, 0.14, 0] }),
    ...[0, 1, 2, 3, 4, 5].map((i) => cylinder(0.09, 0.11, 2.2, 6, WOOD, { at: [Math.cos(i * 1.047) * 1.55, 1.35, Math.sin(i * 1.047) * 1.55] })),
    cone(2.35, 1.05, 6, c, { at: [0, 2.95, 0] }),
    blob(0.2, '#d9a441', { at: [0, 3.6, 0] }),
    cylinder(0.14, 0.24, 0.8, 6, WOOD, { at: [0, 0.68, 0] }),
    box(0.95, 0.07, 0.62, PLASTER, { at: [0, 1.12, 0], rot: [0.3, 0, 0] }),
  ],
  portal_gate: (c) => [
    cylinder(1.45, 1.6, 0.2, 10, STONE, { at: [0, 0.1, 0] }),
    ...[-1, 1].map((s) => box(0.42, 2.2, 0.5, STONE, { at: [s * 1.05, 1.25, 0] })),
    ...[-1, 0, 1].map((s) => box(0.78, 0.42, 0.52, STONE, { at: [s * 0.72, 2.62 - Math.abs(s) * 0.16, 0], rot: [0, 0, -s * 0.42] })),
    box(1.7, 2.15, 0.06, c, { at: [0, 1.28, 0] }),
  ],
  sculpture: (c) => [
    cylinder(1.2, 1.4, 0.4, 8, STONE, { at: [0, 0.2, 0] }),
    cylinder(0.55, 0.8, 0.7, 6, STONE, { at: [0, 0.75, 0] }),
    // 三个相互倚靠的人形，纪念一起点亮它的人
    ...[0, 1, 2].flatMap((i) => {
      const a = i * 2.094;
      return [
        cone(0.3, 1.7, 5, c, { at: [Math.cos(a) * 0.32, 1.9, Math.sin(a) * 0.32], rot: [Math.sin(a) * 0.22, 0, -Math.cos(a) * 0.22] }),
        blob(0.22, c, { at: [Math.cos(a) * 0.2, 2.75, Math.sin(a) * 0.2] }),
      ];
    }),
    blob(0.3, '#f2cc8f', { at: [0, 3.3, 0] }),
  ],
  cube_block: (c) => [box(1, 1, 1, c, { at: [0, 0.5, 0] })],
};

export const buildPrefab = (id: PrefabId, color: string): THREE.BufferGeometry => mergeParts(BUILDERS[id](color));

/** 夜间发光部位 */
export const BULBS: Partial<Record<PrefabId, { radius: number; y: number }>> = {
  lamp: { radius: 0.2, y: 3.02 },
  lighthouse: { radius: 0.36, y: 5.2 },
};
