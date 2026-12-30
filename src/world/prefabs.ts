import type * as THREE from 'three';
import type { PrefabId } from '../types/protocol';
import { blob, box, cone, cylinder, gable, leaf, mergeParts } from './geometry';

const BRASS = '#d9a441';

const WOOD = '#9a6a43';
const DARK = '#3f4a4a';
const STONE = '#a39b8f';
const PLASTER = '#f0dfc0';

const legs = (dx: number, h: number, dz: number, color: string, width = 0.1) =>
  [-1, 1].flatMap((x) => [-1, 1].map((z) => box(width, h, width, color, { at: [x * dx, h / 2, z * dz] })));

const BUILDERS: Record<PrefabId, (color: string) => THREE.BufferGeometry[]> = {
  bench: (c) => [
    // Contoured 3-slat seat facing canonical +Z
    box(1.74, 0.075, 0.15, c, { at: [0, 0.47, -0.175], rot: [0.06, 0, 0] }),
    box(1.74, 0.075, 0.15, c, { at: [0, 0.46, 0] }),
    box(1.74, 0.075, 0.15, c, { at: [0, 0.475, 0.175], rot: [-0.1, 0, 0] }),
    // Slatted gently curved backrest on -Z side
    box(1.74, 0.15, 0.07, c, { at: [0, 0.72, -0.255], rot: [-0.18, 0, 0] }),
    box(1.74, 0.16, 0.07, c, { at: [0, 0.91, -0.295], rot: [-0.26, 0, 0] }),
    // Sculpted cast-iron/dark-wood side frames, curved armrests & leg scrolls
    ...legs(0.74, 0.45, 0.19, DARK, 0.085),
    ...[-0.74, 0.74].flatMap((x) => [
      box(0.085, 0.56, 0.075, DARK, { at: [x, 0.72, -0.28], rot: [-0.2, 0, 0] }),
      box(0.08, 0.24, 0.075, DARK, { at: [x, 0.58, 0.19] }),
      box(0.085, 0.06, 0.42, DARK, { at: [x, 0.06, 0] }),
      box(0.115, 0.055, 0.52, WOOD, { at: [x, 0.7, -0.04], rot: [0.04, 0, 0] }),
      blob(0.036, BRASS, { at: [x, 0.91, -0.26] }),
      blob(0.024, BRASS, { at: [x, 0.515, 0.175] }),
    ]),
  ],
  lamp: (c) => [
    // Stepped octagonal plinth base + ornate collar
    cylinder(0.17, 0.25, 0.22, 8, STONE, { at: [0, 0.11, 0] }),
    cylinder(0.14, 0.19, 0.16, 8, c, { at: [0, 0.29, 0] }),
    cylinder(0.1, 0.145, 0.42, 8, c, { at: [0, 0.56, 0] }),
    cylinder(0.12, 0.12, 0.06, 8, BRASS, { at: [0, 0.78, 0] }),
    // Fluted slender post
    cylinder(0.05, 0.072, 1.98, 8, c, { at: [0, 1.78, 0] }),
    cylinder(0.095, 0.095, 0.045, 8, BRASS, { at: [0, 2.66, 0] }),
    // Beveled hexagonal lantern cage housing warm glowing core
    cylinder(0.24, 0.09, 0.12, 6, c, { at: [0, 2.75, 0] }),
    ...[0, 1, 2, 3, 4, 5].map((i) => {
      const a = (i / 6) * Math.PI * 2;
      return box(0.032, 0.4, 0.032, c, { at: [Math.cos(a) * 0.195, 3.01, Math.sin(a) * 0.195], rot: [0, -a, 0] });
    }),
    cylinder(0.27, 0.27, 0.045, 6, BRASS, { at: [0, 3.22, 0] }),
    cone(0.32, 0.24, 6, c, { at: [0, 3.36, 0] }),
    blob(0.058, BRASS, { at: [0, 3.49, 0] }),
  ],
  tree: (c) => [
    cylinder(0.14, 0.24, 1.3, 5, WOOD, { at: [0, 0.65, 0] }),
    ...[-1, 1].map((s) => cylinder(0.065, 0.12, 0.8, 5, WOOD, { at: [s * 0.27, 1.21, 0], rot: [0, 0, -s * 0.83] })),
    leaf(0.92, c, { at: [0, 2, 0], scale: [1, 1.1, 1] }),
    leaf(0.66, c, { at: [0.47, 2.6, 0.2] }),
    leaf(0.57, c, { at: [-0.57, 1.86, -0.24] }),
  ],
  signpost: (c) => [
    cylinder(0.12, 0.16, 0.22, 6, STONE, { at: [0, 0.11, 0] }),
    cylinder(0.07, 0.09, 1.23, 6, WOOD, { at: [0, 0.615, 0] }),
    box(1.3, 0.55, 0.09, c, { at: [0, 1.5, 0.06] }),
    // 牌面两侧都要留出正文贴图的位置。
    ...[-1, 1].flatMap((s) => [
      box(0.06, 0.55, 0.13, WOOD, { at: [s * 0.65, 1.5, 0.06] }),
      box(1.38, 0.06, 0.15, WOOD, { at: [0, 1.5 + s * 0.29, 0.06] }),
      box(0.065, 0.5, 0.075, WOOD, { at: [s * 0.19, 1.07, 0.04], rot: [0, 0, -s * 0.98] }),
    ]),
    gable(1.44, 0.095, 0.28, c, { at: [0, 1.82, 0.06] }),
  ],
  stall: (c) => [
    box(2.4, 0.9, 1, WOOD, { at: [0, 0.45, 0.2] }),
    ...legs(1.15, 2.3, 0.75, DARK),
    box(2.48, 0.08, 1.1, PLASTER, { at: [0, 0.92, 0.2] }),
    ...[-3, -2, -1, 0, 1, 2, 3].flatMap((i) => {
      const cloth = i % 2 === 0 ? PLASTER : c;
      return [
        gable(0.38, 0.6, 2, cloth, { at: [i * 0.38, 2.25, 0] }),
        box(0.375, 0.22, 0.055, cloth, { at: [i * 0.38, 2.15, 0.97] }),
      ];
    }),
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
    cylinder(0.84, 0.62, 0.24, 10, DARK, { at: [0, 4.58, 0] }),
    cylinder(0.78, 0.78, 0.08, 10, BRASS, { at: [0, 5.56, 0] }),
    box(0.6, 1.1, 0.18, WOOD, { at: [0, 1.05, 1.03], rot: [-0.16, 0, 0] }),
    box(0.78, 0.11, 0.44, DARK, { at: [0, 1.62, 1.04] }),
    ...[2.86, 3.96].flatMap((y) => {
      const z = y > 3.5 ? 0.64 : 0.75;
      return [
        cylinder(0.21, 0.21, 0.13, 8, BRASS, { at: [0, y, z], rot: [Math.PI / 2, 0, 0] }),
        cylinder(0.15, 0.15, 0.14, 8, DARK, { at: [0, y, z], rot: [Math.PI / 2, 0, 0] }),
      ];
    }),
  ],
  knowledge_pavilion: (c) => [
    cylinder(1.9, 2, 0.28, 6, STONE, { at: [0, 0.14, 0] }),
    ...[0, 1, 2, 3, 4, 5].map((i) => cylinder(0.09, 0.11, 2.2, 6, WOOD, { at: [Math.cos(i * 1.047) * 1.55, 1.35, Math.sin(i * 1.047) * 1.55] })),
    cylinder(1.95, 1.88, 0.14, 6, DARK, { at: [0, 2.39, 0] }),
    cylinder(2.32, 2.35, 0.065, 6, BRASS, { at: [0, 2.43, 0] }),
    cone(2.35, 1.05, 6, c, { at: [0, 2.95, 0] }),
    cone(1.36, 0.58, 6, c, { at: [0, 3.29, 0] }),
    blob(0.2, '#d9a441', { at: [0, 3.6, 0] }),
    cylinder(0.14, 0.24, 0.8, 6, WOOD, { at: [0, 0.68, 0] }),
    box(0.95, 0.07, 0.62, PLASTER, { at: [0, 1.12, 0], rot: [0.3, 0, 0] }),
  ],
  portal_gate: (c) => [
    cylinder(1.45, 1.6, 0.2, 10, STONE, { at: [0, 0.1, 0] }),
    ...[-1, 1].map((s) => box(0.42, 2.2, 0.5, STONE, { at: [s * 1.05, 1.25, 0] })),
    ...[-1, 0, 1].map((s) => box(0.78, 0.42, 0.52, STONE, { at: [s * 0.72, 2.62 - Math.abs(s) * 0.16, 0], rot: [0, 0, -s * 0.42] })),
    ...[-1, 1].flatMap((s) => [
      box(0.55, 0.29, 0.64, DARK, { at: [s * 1.05, 0.34, 0] }),
      box(0.5, 0.1, 0.58, BRASS, { at: [s * 1.05, 2.12, 0] }),
      box(0.12, 1.42, 0.52, c, { at: [s * 1.05, 1.25, 0] }),
    ]),
    box(0.36, 0.36, 0.6, BRASS, { at: [0, 2.68, 0], rot: [0, 0, Math.PI / 4] }),
    box(1.7, 2.15, 0.06, c, { at: [0, 1.28, 0] }),
  ],
  sculpture: (c) => [
    cylinder(1.2, 1.4, 0.4, 8, STONE, { at: [0, 0.2, 0] }),
    cylinder(0.55, 0.8, 0.7, 6, STONE, { at: [0, 0.75, 0] }),
    cylinder(0.73, 0.62, 0.1, 6, BRASS, { at: [0, 1.06, 0] }),
    ...[-1, 1].map((s) => box(0.47, 0.24, 0.095, BRASS, { at: [0, 0.21, s * 1.27], rot: [-s * 0.46, 0, 0] })),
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
  native_cradle: (c) => [
    cylinder(1.1, 1.3, 0.25, 10, STONE, { at: [0, 0.12, 0] }),
    cylinder(0.85, 0.45, 0.55, 8, c, { at: [0, 0.55, 0] }),
    cylinder(0.9, 0.9, 0.08, 10, BRASS, { at: [0, 0.86, 0] }),
    // 三根向内合拢的支柱托着一枚新芽
    ...[0, 1, 2].map((i) => {
      const a = i * 2.094;
      return cone(0.12, 1.5, 5, BRASS, { at: [Math.cos(a) * 0.75, 1.4, Math.sin(a) * 0.75], rot: [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35] });
    }),
    blob(0.28, c, { at: [0, 1.3, 0] }),
  ],
  cube_block: (c) => [box(1, 1, 1, c, { at: [0, 0.5, 0] })],
};

export const buildPrefab = (id: PrefabId, color: string): THREE.BufferGeometry => mergeParts(BUILDERS[id](color));

/** 夜间发光部位 */
export const BULBS: Partial<Record<PrefabId, { radius: number; y: number }>> = {
  lamp: { radius: 0.2, y: 3.02 },
  lighthouse: { radius: 0.36, y: 5.2 },
};
