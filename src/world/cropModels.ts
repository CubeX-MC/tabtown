import * as THREE from 'three';
import type { CropType } from '../../packages/core/src/protocol/farming';
import { box, cone, cylinder, mergeParts, pebble, speck } from './geometry';

export interface CropBedLibrary {
  dryBed: THREE.BufferGeometry;
  wetBed: THREE.BufferGeometry;
  stageGeo: (cropType: CropType, stage: 0 | 1 | 2 | 3) => THREE.BufferGeometry;
  dispose: () => void;
}

/** Raised softly beveled furrowed garden bed with warm timber corner edging. */
export const buildGardenBedGeo = (watered: boolean): THREE.BufferGeometry => {
  const soil = watered ? '#47301f' : '#7b583a';
  const furrowDark = watered ? '#362315' : '#65452c';
  const soilTop = watered ? '#523825' : '#896342';
  const wood = '#a5794d';
  const woodPost = '#825c37';

  return mergeParts([
    // Beveled base mound
    box(0.92, 0.08, 0.92, soil, { at: [0, 0.04, 0] }),
    // Soft raised soil loam pad
    box(0.84, 0.045, 0.84, furrowDark, { at: [0, 0.082, 0] }),
    // Three neat tilled longitudinal soil furrows
    box(0.18, 0.042, 0.78, soilTop, { at: [-0.25, 0.1, 0] }),
    box(0.18, 0.042, 0.78, soilTop, { at: [0, 0.1, 0] }),
    box(0.18, 0.042, 0.78, soilTop, { at: [0.25, 0.1, 0] }),
    // Subtle wooden side rails
    box(0.94, 0.075, 0.048, wood, { at: [0, 0.048, -0.455] }),
    box(0.94, 0.075, 0.048, wood, { at: [0, 0.048, 0.455] }),
    box(0.048, 0.075, 0.87, wood, { at: [-0.455, 0.048, 0] }),
    box(0.048, 0.075, 0.87, wood, { at: [0.455, 0.048, 0] }),
    // Four tiny corner edging posts
    box(0.078, 0.125, 0.078, woodPost, { at: [-0.455, 0.062, -0.455] }),
    box(0.078, 0.125, 0.078, woodPost, { at: [0.455, 0.062, -0.455] }),
    box(0.078, 0.125, 0.078, woodPost, { at: [-0.455, 0.062, 0.455] }),
    box(0.078, 0.125, 0.078, woodPost, { at: [0.455, 0.062, 0.455] }),
  ]);
};

const buildWheatStage = (stage: 0 | 1 | 2 | 3): THREE.BufferGeometry => {
  if (stage === 0) {
    return mergeParts([
      box(0.04, 0.025, 0.055, '#d9bb7a', { at: [-0.25, 0.02, -0.18], rot: [0, 0.3, 0] }),
      box(0.04, 0.025, 0.055, '#e3ca8a', { at: [-0.25, 0.02, 0.14], rot: [0, -0.2, 0] }),
      box(0.04, 0.025, 0.055, '#cfa963', { at: [0, 0.02, -0.04], rot: [0, 0.5, 0] }),
      box(0.04, 0.025, 0.055, '#e3ca8a', { at: [0, 0.02, 0.22], rot: [0, 0.1, 0] }),
      box(0.04, 0.025, 0.055, '#d9bb7a', { at: [0.25, 0.02, -0.12], rot: [0, -0.4, 0] }),
      box(0.04, 0.025, 0.055, '#cfa963', { at: [0.25, 0.02, 0.16], rot: [0, 0.2, 0] }),
    ]);
  }
  if (stage === 1) {
    const lime = '#84cf5c';
    const sprout = '#6eb848';
    const spots: Array<[number, number]> = [
      [-0.25, -0.16], [-0.25, 0.16],
      [0, -0.08], [0, 0.2],
      [0.25, -0.14], [0.25, 0.14],
    ];
    return mergeParts(
      spots.flatMap(([x, z], i) => [
        cone(0.022, 0.16, 4, lime, { at: [x - 0.02, 0.075, z], rot: [0.12, i * 0.6, 0.28] }),
        cone(0.02, 0.14, 4, sprout, { at: [x + 0.022, 0.068, z + 0.01], rot: [-0.1, i * 0.8, -0.3] }),
      ]),
    );
  }
  if (stage === 2) {
    const green = '#5ea646';
    const bright = '#7ec458';
    const spots: Array<[number, number, number]> = [
      [-0.25, -0.18, 0.08], [-0.24, 0.16, -0.06],
      [0, -0.14, -0.08], [0.02, 0.12, 0.1],
      [0.25, -0.1, 0.05], [0.24, 0.2, -0.09],
    ];
    return mergeParts(
      spots.flatMap(([x, z, lean], i) => [
        cylinder(0.018, 0.026, 0.42, 4, i % 2 ? green : bright, { at: [x, 0.2, z], rot: [lean * 0.6, 0, lean] }),
        cone(0.022, 0.16, 4, bright, { at: [x + 0.04, 0.24, z], rot: [0.2, i, -0.65] }),
      ]),
    );
  }
  // Stage 3: lush golden-amber curved stalks with heavy drooping grain ears!
  const stalk = '#c79a38';
  const stalkHi = '#d8b04c';
  const ear = '#edd06c';
  const earTip = '#f6df8f';
  const spots: Array<[number, number, number, number]> = [
    [-0.26, -0.16, 0.14, 0.2],
    [-0.23, 0.17, -0.12, -0.3],
    [-0.04, -0.22, 0.1, 0.1],
    [0.02, 0.02, -0.08, 0.4],
    [0.04, 0.22, 0.15, -0.2],
    [0.24, -0.12, -0.14, -0.35],
    [0.26, 0.16, 0.11, 0.25],
  ];
  return mergeParts(
    spots.flatMap(([x, z, leanX, leanZ], i) => {
      const h = 0.5 + (i % 3) * 0.055;
      const topX = x + Math.sin(leanZ) * h * 0.42;
      const topZ = z + Math.sin(leanX) * h * 0.42;
      return [
        cylinder(0.018, 0.024, h * 0.55, 4, stalk, { at: [x, h * 0.27, z], rot: [leanX * 0.45, 0, leanZ * 0.45] }),
        cylinder(0.015, 0.019, h * 0.5, 4, stalkHi, { at: [x + Math.sin(leanZ) * 0.08, h * 0.72, z + Math.sin(leanX) * 0.08], rot: [leanX * 1.15, 0, leanZ * 1.15] }),
        // Drooping plump golden grain ear
        pebble(0.044, 5, 4, i % 2 ? ear : earTip, {
          at: [topX + Math.sin(leanZ) * 0.06, h * 0.96, topZ + Math.sin(leanX) * 0.06],
          scale: [0.85, 1.85, 0.85],
          rot: [leanX * 2.1, 0, leanZ * 2.1],
        }),
      ];
    }),
  );
};

const rosette = (x: number, y: number, z: number, r: number, color: string, count = 4): THREE.BufferGeometry[] =>
  Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 + (x + z) * 2;
    return pebble(r, 4, 3, color, {
      at: [x + Math.cos(a) * r * 0.9, y, z + Math.sin(a) * r * 0.9],
      scale: [1.3, 0.42, 0.8],
      rot: [0.25 * Math.sin(a), -a, 0.25 * Math.cos(a)],
    });
  });

const buildHerbStage = (stage: 0 | 1 | 2 | 3): THREE.BufferGeometry => {
  if (stage === 0) {
    return mergeParts([
      box(0.042, 0.024, 0.042, '#809b6c', { at: [-0.22, 0.02, -0.1], rot: [0, 0.4, 0] }),
      box(0.042, 0.024, 0.042, '#6c8858', { at: [0.18, 0.02, 0.14], rot: [0, -0.3, 0] }),
      box(0.038, 0.022, 0.038, '#90ac78', { at: [0.02, 0.02, -0.18], rot: [0, 0.2, 0] }),
      box(0.038, 0.022, 0.038, '#6c8858', { at: [-0.08, 0.02, 0.16], rot: [0, -0.5, 0] }),
    ]);
  }
  if (stage === 1) {
    return mergeParts([
      ...rosette(-0.18, 0.04, -0.06, 0.065, '#6fbf7a', 4),
      ...rosette(0.18, 0.04, 0.08, 0.06, '#5ea86a', 4),
    ]);
  }
  if (stage === 2) {
    return mergeParts([
      ...rosette(-0.2, 0.06, -0.1, 0.088, '#4e9e6d', 5),
      ...rosette(0.18, 0.07, 0.08, 0.09, '#5cb47e', 5),
      ...rosette(0, 0.13, 0, 0.072, '#73c693', 4),
    ]);
  }
  // Stage 3: lush sage/teal aromatic leaf clusters + tiny lavender/white blossoms!
  return mergeParts([
    ...rosette(-0.2, 0.06, -0.1, 0.098, '#3f8c64', 5),
    ...rosette(0.2, 0.065, 0.1, 0.095, '#4da074', 5),
    ...rosette(-0.02, 0.14, 0.02, 0.088, '#66be8e', 5),
    ...rosette(0.16, 0.14, -0.14, 0.07, '#58b080', 4),
    // Blooming lavender & cream botanical tips
    speck(0.045, '#b89be6', { at: [-0.2, 0.19, -0.1] }),
    speck(0.04, '#d7c5f7', { at: [-0.14, 0.22, -0.04] }),
    speck(0.048, '#b89be6', { at: [0.0, 0.26, 0.02] }),
    speck(0.042, '#fff5e6', { at: [0.2, 0.2, 0.1] }),
    speck(0.038, '#d7c5f7', { at: [0.16, 0.24, -0.14] }),
    speck(0.035, '#fff5e6', { at: [-0.24, 0.16, 0.06] }),
  ]);
};

const buildBerryStage = (stage: 0 | 1 | 2 | 3): THREE.BufferGeometry => {
  if (stage === 0) {
    return mergeParts([
      box(0.048, 0.026, 0.048, '#6e4e35', { at: [-0.16, 0.02, -0.12], rot: [0, 0.3, 0] }),
      box(0.045, 0.026, 0.045, '#8a5a42', { at: [0.14, 0.02, 0.12], rot: [0, -0.2, 0] }),
      box(0.042, 0.024, 0.042, '#6e4e35', { at: [0.02, 0.02, -0.02], rot: [0, 0.5, 0] }),
    ]);
  }
  if (stage === 1) {
    return mergeParts([
      cylinder(0.022, 0.03, 0.18, 5, '#6e4c32', { at: [0, 0.085, 0], rot: [0.08, 0, -0.05] }),
      pebble(0.068, 5, 3, '#4c9c55', { at: [-0.045, 0.18, 0.02], scale: [1.1, 0.65, 0.9] }),
      pebble(0.064, 5, 3, '#5cb262', { at: [0.05, 0.165, -0.02], scale: [1.1, 0.65, 0.9] }),
    ]);
  }
  if (stage === 2) {
    return mergeParts([
      cylinder(0.03, 0.042, 0.18, 5, '#62422b', { at: [0, 0.09, 0] }),
      pebble(0.165, 6, 4, '#3a8446', { at: [0, 0.22, 0], scale: [1.1, 0.85, 1.05] }),
      pebble(0.115, 5, 4, '#4c9c54', { at: [-0.13, 0.19, 0.08], scale: [1.0, 0.85, 1.0] }),
      pebble(0.115, 5, 4, '#4c9c54', { at: [0.13, 0.2, -0.07], scale: [1.0, 0.85, 1.0] }),
      speck(0.028, '#fff2df', { at: [0.08, 0.3, 0.09] }),
      speck(0.025, '#fff2df', { at: [-0.12, 0.26, -0.04] }),
    ]);
  }
  // Stage 3: lush multi-cluster shrub studded with ruby & indigo berry clusters!
  const ruby = '#d9384a';
  const rubyBright = '#ee5362';
  const indigo = '#4e54a8';
  return mergeParts([
    cylinder(0.032, 0.046, 0.18, 5, '#5b3c27', { at: [0, 0.09, 0] }),
    pebble(0.19, 6, 4, '#2f6e3a', { at: [0, 0.24, 0], scale: [1.15, 0.9, 1.1] }),
    pebble(0.135, 5, 4, '#3f874a', { at: [-0.16, 0.2, 0.1], scale: [1.0, 0.85, 0.96] }),
    pebble(0.13, 5, 4, '#4c9956', { at: [0.15, 0.21, 0.09], scale: [0.98, 0.88, 1.0] }),
    pebble(0.125, 5, 4, '#367a41', { at: [0.02, 0.22, -0.15], scale: [1.15, 0.86, 0.95] }),
    pebble(0.115, 5, 4, '#50a058', { at: [-0.03, 0.34, 0.0], scale: [1.08, 0.78, 1.0] }),
    // Bright ruby & indigo berry clusters
    speck(0.042, ruby, { at: [-0.17, 0.24, 0.2] }),
    speck(0.036, rubyBright, { at: [-0.11, 0.27, 0.22] }),
    speck(0.04, ruby, { at: [0.16, 0.26, 0.18] }),
    speck(0.036, indigo, { at: [0.21, 0.22, 0.12] }),
    speck(0.042, indigo, { at: [-0.04, 0.4, 0.09] }),
    speck(0.036, rubyBright, { at: [0.03, 0.41, 0.05] }),
    speck(0.04, ruby, { at: [0.08, 0.28, -0.22] }),
    speck(0.035, indigo, { at: [-0.11, 0.25, -0.16] }),
  ]);
};

export const buildCropStageGeo = (cropType: CropType, stage: 0 | 1 | 2 | 3): THREE.BufferGeometry => {
  if (cropType === 'wheat') return buildWheatStage(stage);
  if (cropType === 'herb') return buildHerbStage(stage);
  return buildBerryStage(stage);
};

export const createCropBedLibrary = (): CropBedLibrary => {
  const dryBed = buildGardenBedGeo(false);
  const wetBed = buildGardenBedGeo(true);
  const cache = new Map<string, THREE.BufferGeometry>();
  return {
    dryBed,
    wetBed,
    stageGeo: (cropType, stage) => {
      const key = `${cropType}:${stage}`;
      let geo = cache.get(key);
      if (!geo) {
        geo = buildCropStageGeo(cropType, stage);
        cache.set(key, geo);
      }
      return geo;
    },
    dispose: () => {
      dryBed.dispose();
      wetBed.dispose();
      cache.forEach((g) => g.dispose());
      cache.clear();
    },
  };
};
