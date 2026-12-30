import * as THREE from 'three';
import { NOTE_SCALE } from '../app/noteBox';
import { blob, box, cone, cylinder, gable, ground, halo, lathe, mergeParts, speck } from './geometry';

const GLASS = '#ffe2ab';
const STONE = '#cfc3ad';
const STONE_DARK = '#b5a890';
const BRASS = '#dca653';
const JADE = '#347975';
const IVORY = '#f2dfbb';

export interface LandmarkParts {
  solid: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
}

const BASIN_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.42, 0.0],
  [0.54, 0.12],
  [0.86, 0.24],
  [1.32, 0.34],
  [1.54, 0.44],
  [1.48, 0.5],
  [1.24, 0.42],
  [0.32, 0.2],
];

const UPPER_BASIN_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.18, 0.0],
  [0.32, 0.12],
  [0.56, 0.22],
  [0.72, 0.3],
  [0.64, 0.34],
  [0.2, 0.18],
];

/** Stepped octagonal carved stone rim + tiered scalloped central pedestal basins (< 700 tris). */
export const fountainParts = (): LandmarkParts => ({
  solid: [
    // Stepped octagonal stone plinth & jade basin wall
    cylinder(3.56, 3.74, 0.18, 12, STONE_DARK, { at: [0, 0.09, 0] }),
    cylinder(3.42, 3.52, 0.44, 12, JADE, { at: [0, 0.39, 0] }),
    cylinder(3.58, 3.42, 0.13, 12, STONE, { at: [0, 0.64, 0] }),
    // Alternating carved ivory capstones around octagonal basin rim
    ...Array.from({ length: 12 }, (_, i) => {
      const a = ((i + 0.5) * Math.PI) / 6;
      return box(1.66, 0.13, 0.46, i % 2 ? IVORY : '#e6d1ae', {
        at: [3.34 * Math.sin(a), 0.75, 3.34 * Math.cos(a)],
        rot: [0, a, 0],
      });
    }),
    // Sculpted central pedestal + tiered LatheGeometry basins
    cylinder(0.58, 0.86, 0.36, 8, STONE, { at: [0, 0.88, 0] }),
    cylinder(0.38, 0.52, 0.82, 8, JADE, { at: [0, 1.44, 0] }),
    lathe(BASIN_PROFILE, 12, STONE, { at: [0, 1.78, 0] }),
    cylinder(1.56, 1.5, 0.075, 12, BRASS, { at: [0, 2.26, 0] }),
    cylinder(0.24, 0.34, 0.46, 8, JADE, { at: [0, 2.48, 0] }),
    lathe(UPPER_BASIN_PROFILE, 10, IVORY, { at: [0, 2.66, 0] }),
    cylinder(0.73, 0.68, 0.055, 10, BRASS, { at: [0, 2.97, 0] }),
    cone(0.18, 0.28, 6, BRASS, { at: [0, 3.12, 0] }),
  ],
  glow: [],
});

export const boardParts = (color = '#a8683f', accent = '#f0dfc0'): LandmarkParts => ({
  solid: [
    box(0.18, 2.6, 0.18, color, { at: [-1.4, 1.3, 0] }),
    box(0.18, 2.6, 0.18, color, { at: [1.4, 1.3, 0] }),
    box(2.7, 1.5, 0.12, accent, { at: [0, 1.65, 0] }),
    gable(3.4, 0.5, 0.9, '#d98f7c', { at: [0, 2.55, 0] }),
    box(3.32, 0.12, 0.84, color, { at: [0, 2.49, 0] }),
    box(2.96, 0.13, 0.32, color, { at: [0, 0.91, 0.05] }),
    ...[-1.4, 1.4].map((x) => box(0.32, 0.38, 0.32, STONE, { at: [x, 0.19, 0] })),
    ...[[-0.8, 2.02], [0.05, 2.07], [0.8, 1.82]].map(([x, y]) => blob(0.055, '#9a3926', { at: [x!, y!, 0.11] })),
    box(0.6, 0.75, 0.03, '#ffffff', { at: [-0.8, 1.75, 0.08], rot: [0, 0, 0.06] }),
    box(0.65, 0.5, 0.03, '#f2cc8f', { at: [0.05, 1.9, 0.08], rot: [0, 0, -0.05] }),
    box(0.6, 0.6, 0.03, '#a9cfc4', { at: [0.8, 1.6, 0.08], rot: [0, 0, 0.04] }),
  ],
  glow: [],
});

export const bellTowerParts = (color = '#9a6a43', accent = '#c8553d'): LandmarkParts => ({
  solid: [
    // Stepped octagonal carved stone base
    cylinder(1.46, 1.72, 0.36, 8, STONE_DARK, { at: [0, 0.18, 0] }),
    cylinder(1.36, 1.44, 0.12, 8, STONE, { at: [0, 0.4, 0] }),
    // Four sturdy tapered corner timber pillars + stone plinth shoes
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.22, 3.32, 0.22, color, { at: [x * 0.85, 2.0, z * 0.85], rot: [z * 0.04, 0, -x * 0.04] }))),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.42, 0.42, 0.42, STONE, { at: [x * 0.92, 0.56, z * 0.92] }))),
    // Exposed timber eaves & cross-beam rafters
    box(2.58, 0.16, 2.58, color, { at: [0, 3.48, 0] }),
    box(2.74, 0.08, 0.16, '#7a5233', { at: [0, 3.42, -0.82] }),
    box(2.74, 0.08, 0.16, '#7a5233', { at: [0, 3.42, 0.82] }),
    box(0.16, 0.08, 2.74, '#7a5233', { at: [-0.82, 3.42, 0] }),
    box(0.16, 0.08, 2.74, '#7a5233', { at: [0.82, 3.42, 0] }),
    // Brass cornice band & pitched terracotta hip roof
    box(2.68, 0.085, 2.68, BRASS, { at: [0, 3.6, 0] }),
    cone(2.05, 0.72, 4, accent, { at: [0, 3.98, 0], rot: [0, Math.PI / 4, 0] }),
    cone(1.22, 0.68, 4, '#b84933', { at: [0, 4.48, 0], rot: [0, Math.PI / 4, 0] }),
    blob(0.16, '#e2b254', { at: [0, 4.88, 0] }),
  ],
  glow: [],
});

export const stallParts = (color = '#a8683f', accent = '#5b7a8c'): LandmarkParts => ({
  solid: [
    box(2.6, 0.12, 1.4, STONE_DARK, { at: [0, 0.06, 0.2] }),
    box(2.2, 0.95, 0.8, color, { at: [0, 0.48, 0] }),
    box(2.4, 0.09, 1, '#f0dfc0', { at: [0, 1, 0] }),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.14, 2.32, 0.14, color, { at: [x * 1.25, 1.16, z * 0.55] }))),
    ...[-2, -1, 0, 1, 2].map((i) => box(0.62, 0.07, 1.9, i % 2 ? '#f0dfc0' : accent, { at: [i * 0.62, 2.62, 0], rot: [0.32, 0, 0] })),
    ...[-2, -1, 0, 1, 2].map((i) => cylinder(0.31, 0.31, 0.07, 12, i % 2 ? '#f0dfc0' : accent, { at: [i * 0.62, 2.29, 0.88], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.65] })),
    ...[-1, 1].map((s) => box(0.86, 0.55, 0.05, accent, { at: [s * 0.52, 0.55, 0.41] })),
    box(0.25, 0.25, 0.08, BRASS, { at: [0, 0.56, 0.47], rot: [0, 0, Math.PI / 4] }),
    cylinder(0.025, 0.025, 0.32, 6, color, { at: [0, 2.2, 0.3] }),
    box(0.44, 0.58, 0.04, '#ffffff', { at: [-0.5, 1.34, 0.18], rot: [-0.12, 0.15, 0] }),
    box(0.44, 0.58, 0.04, '#a9cfc4', { at: [0.5, 1.34, 0.18], rot: [-0.12, -0.15, 0] }),
    ...[-0.7, 0.7].map((x) => cylinder(0.3, 0.34, 0.5, 8, STONE, { at: [x, 0.25, 1.15] })),
  ],
  glow: [blob(0.13, GLASS, { at: [0, 2.05, 0.3] })],
});

export const noteBoxParts = (color = '#8a5f3e', accent = '#c8553d'): LandmarkParts => ({
  solid: [
    cylinder(1.15, 1.3, 0.28, 10, STONE_DARK, { at: [0, 0.14, 0] }),
    box(1.9, 0.85, 1.15, color, { at: [0, 0.72, 0] }),
    box(2.05, 0.1, 1.3, '#6b4630', { at: [0, 1.18, 0] }),
    ...[-0.82, 0.82].map((x) => box(0.1, 0.79, 0.06, BRASS, { at: [x, 0.72, 0.58] })),
    cylinder(0.32, 0.32, 0.05, 12, BRASS, { at: [0, 0.72, 0.59], rot: [Math.PI / 2, 0, 0] }),
    cylinder(0.26, 0.26, 0.05, 12, '#412d28', { at: [0, 0.72, 0.61], rot: [Math.PI / 2, 0, 0] }),
    ...[-1, 0, 1].map((i) => box(0.04, i ? 0.39 : 0.5, 0.04, BRASS, { at: [i * 0.14, 0.72, 0.64] })),
    ...[-0.8, 0.81].map((x) => box(0.1, 0.42 + x * 0.15, 0.22, '#6b4630', { at: [x, 1.41 + x * 0.075, 0.05] })),
    box(1.86, 0.1, 0.28, '#6b4630', { at: [0, 1.57, 0.05], rot: [0, 0, 0.151] }),
    ...NOTE_SCALE.map((note, i) => box(0.19, 0.06, 0.95 - i * 0.07, note.color, { at: [-0.8 + i * 0.23, 1.52 + i * 0.035, 0.05], rot: [-0.18, 0, 0] })),
    cylinder(0.05, 0.05, 0.35, 6, '#6d7683', { at: [1.08, 0.72, 0], rot: [0, 0, Math.PI / 2] }),
    box(0.07, 0.42, 0.07, '#6d7683', { at: [1.24, 0.55, 0] }),
    cylinder(0.06, 0.06, 0.3, 6, accent, { at: [1.38, 0.36, 0], rot: [0, 0, Math.PI / 2] }),
    ...[-0.7, 0.7].map((x) => cylinder(0.3, 0.34, 0.5, 8, STONE, { at: [x, 0.25, 1.15] })),
  ],
  glow: NOTE_SCALE.map((note, i) => speck(0.055, note.color, { at: [-0.8 + i * 0.23, 1.62 + i * 0.035, 0.42 - i * 0.03] })),
});

export const portalParts = (color = '#d2cabd', accent = '#ffcf8a'): LandmarkParts => {
  // Beveled carved stone voussoir arch blocks matching passable multi pillar collider (±1.7m)
  const stones = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * Math.PI;
    const isKey = i === 4;
    return box(isKey ? 0.82 : 0.72, isKey ? 0.68 : 0.56, isKey ? 0.82 : 0.7, i % 2 ? '#cbc3b4' : color, {
      at: [Math.cos(a) * 1.7, 1.5 + Math.sin(a) * 1.7, 0],
      rot: [0, 0, a + Math.PI / 2],
    });
  });
  return {
    solid: [
      ...stones,
      ...[-1, 1].flatMap((s) => [
        // Pillar body + stepped plinth + brass impost capital
        box(0.7, 1.5, 0.7, color, { at: [s * 1.7, 0.75, 0] }),
        box(0.96, 0.28, 0.96, STONE_DARK, { at: [s * 1.7, 0.24, 0] }),
        box(0.86, 0.22, 0.86, STONE, { at: [s * 1.7, 0.48, 0] }),
        box(0.84, 0.11, 0.84, BRASS, { at: [s * 1.7, 1.38, 0] }),
      ]),
      // Rune diamond keystone emblem
      box(0.54, 0.54, 0.88, BRASS, { at: [0, 3.22, 0], rot: [0, 0, Math.PI / 4] }),
      box(0.32, 0.32, 0.94, JADE, { at: [0, 3.22, 0], rot: [0, 0, Math.PI / 4] }),
      // Flat threshold stepping stone slab
      box(4.6, 0.14, 1.55, STONE_DARK, { at: [0, 0.07, 0] }),
    ],
    glow: [
      halo(1.38, accent, { at: [0, 1.5, 0] }),
      halo(1.38, accent, { at: [0, 1.5, 0], rot: [0, Math.PI, 0] }),
    ],
  };
};

export const mergeLandmarkSolid = (parts: LandmarkParts): THREE.BufferGeometry =>
  mergeParts(parts.solid.map((g) => ground(g)));

export const mergeLandmarkGlow = (parts: LandmarkParts): THREE.BufferGeometry =>
  mergeParts(parts.glow);
