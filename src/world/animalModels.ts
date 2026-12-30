import * as THREE from 'three';
import type { AnimalSpecies } from '../../packages/core/src/protocol/ecology';
import { box, cone, cylinder, mergeParts, pebble, speck } from './geometry';

export interface AnimalPartAnchors {
  headPos: readonly [number, number, number];
  tailPos: readonly [number, number, number];
  legPositions: ReadonlyArray<readonly [number, number, number]>;
  hasEarPivots: boolean;
  earPositions?: readonly [readonly [number, number, number], readonly [number, number, number]];
  babyHeadScale: number;
  babyBodyScale: number;
  babyLegScale: number;
  babyTailScale: number;
  readyPos: readonly [number, number, number];
}

export interface AnimalModelGeos {
  body: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  legs: THREE.BufferGeometry[];
  tail: THREE.BufferGeometry;
  earL?: THREE.BufferGeometry;
  earR?: THREE.BufferGeometry;
  anchors: AnimalPartAnchors;
  dispose: () => void;
}

export type AnimalModelKey = 'chicken' | 'sheep_full' | 'sheep_sheared' | 'rabbit' | 'boar';

const countTris = (geo: THREE.BufferGeometry): number => {
  const pos = geo.getAttribute('position');
  if (!pos) return 0;
  return geo.index ? geo.index.count / 3 : pos.count / 3;
};

export const totalAnimalTriangles = (model: AnimalModelGeos): number =>
  countTris(model.body) +
  countTris(model.head) +
  model.legs.reduce((s, l) => s + countTris(l), 0) +
  countTris(model.tail) +
  (model.earL ? countTris(model.earL) : 0) +
  (model.earR ? countTris(model.earR) : 0);

const buildChicken = (): AnimalModelGeos => {
  const cream = '#f5ecd4';
  const warmBuff = '#e0caa8';
  const wingTip = '#cfb186';
  const comb = '#d84539';
  const beak = '#f0a630';
  const legOrange = '#e28b2c';

  const body = mergeParts([
    // Plump ovoid body
    pebble(0.18, 7, 5, cream, { at: [0, 0.25, 0], scale: [0.95, 0.88, 1.2] }),
    // Soft breast fluff
    pebble(0.12, 6, 4, '#fff9eb', { at: [0, 0.27, 0.13], scale: [0.95, 0.9, 0.7] }),
    // Layered tucked wings (left & right)
    pebble(0.12, 6, 4, warmBuff, { at: [-0.155, 0.26, -0.02], scale: [0.46, 0.72, 1.05], rot: [0.1, 0.14, 0.18] }),
    pebble(0.12, 6, 4, warmBuff, { at: [0.155, 0.26, -0.02], scale: [0.46, 0.72, 1.05], rot: [0.1, -0.14, -0.18] }),
    box(0.035, 0.06, 0.11, wingTip, { at: [-0.175, 0.23, -0.08], rot: [-0.18, 0.12, 0.15] }),
    box(0.035, 0.06, 0.11, wingTip, { at: [0.175, 0.23, -0.08], rot: [-0.18, -0.12, -0.15] }),
  ]);

  const head = mergeParts([
    // Sculpted head positioned relative to neck pivot
    pebble(0.095, 6, 5, '#fbf4e4', { at: [0, 0.065, 0.02], scale: [0.94, 1.02, 1.06] }),
    // Bright coral-red 3-lobe comb
    pebble(0.028, 5, 4, comb, { at: [0, 0.165, 0.04], scale: [0.7, 1.15, 1.0] }),
    pebble(0.026, 5, 4, comb, { at: [0, 0.155, 0.002], scale: [0.68, 1.0, 0.9] }),
    pebble(0.022, 5, 4, comb, { at: [0, 0.142, -0.032], scale: [0.65, 0.85, 0.8] }),
    // Wattle under chin
    pebble(0.022, 5, 4, comb, { at: [0, 0.0, 0.095], scale: [0.75, 1.15, 0.7] }),
    // Crisp yellow triangular beak (+Z forward)
    cone(0.034, 0.095, 4, beak, { at: [0, 0.048, 0.14], rot: [Math.PI / 2 + 0.08, Math.PI / 4, 0] }),
    // Expressive eyes
    box(0.022, 0.024, 0.02, '#241e1a', { at: [-0.062, 0.078, 0.078] }),
    box(0.022, 0.024, 0.02, '#241e1a', { at: [0.062, 0.078, 0.078] }),
  ]);

  const makeLeg = () => mergeParts([
    // Slender orange shank hanging down from hip pivot (y=0 -> -0.14)
    cylinder(0.014, 0.017, 0.12, 5, legOrange, { at: [0, -0.06, 0] }),
    // Foot pad & splayed front toes resting at -0.13
    box(0.055, 0.018, 0.075, legOrange, { at: [0, -0.122, 0.022] }),
    box(0.022, 0.016, 0.045, legOrange, { at: [-0.022, -0.122, 0.05], rot: [0, 0.35, 0] }),
    box(0.022, 0.016, 0.045, legOrange, { at: [0.022, -0.122, 0.05], rot: [0, -0.35, 0] }),
  ]);

  const tail = mergeParts([
    cone(0.048, 0.16, 4, cream, { at: [0, 0.07, -0.04], rot: [-0.65, Math.PI / 4, 0] }),
    cone(0.036, 0.14, 4, wingTip, { at: [-0.038, 0.055, -0.035], rot: [-0.52, 0.25, 0.3] }),
    cone(0.036, 0.14, 4, wingTip, { at: [0.038, 0.055, -0.035], rot: [-0.52, -0.25, -0.3] }),
  ]);

  const legs = [makeLeg(), makeLeg()];
  return {
    body,
    head,
    legs,
    tail,
    anchors: {
      headPos: [0, 0.36, 0.155],
      tailPos: [0, 0.31, -0.19],
      legPositions: [
        [-0.068, 0.132, 0.01],
        [0.068, 0.132, 0.01],
      ],
      hasEarPivots: false,
      babyHeadScale: 0.82,
      babyBodyScale: 0.62,
      babyLegScale: 0.68,
      babyTailScale: 0.65,
      readyPos: [0.23, 0.075, 0.1],
    },
    dispose: () => {
      body.dispose();
      head.dispose();
      tail.dispose();
      legs.forEach((l) => l.dispose());
    },
  };
};

const buildSheep = (sheared: boolean): AnimalModelGeos => {
  const wool = sheared ? '#dfd0b8' : '#f6f2e9';
  const woolShadow = sheared ? '#cfc0a8' : '#ebe4d6';
  const face = '#3d352f';
  const legDark = '#362e29';

  const body = sheared
    ? mergeParts([
      pebble(0.19, 7, 5, wool, { at: [0, 0.38, 0], scale: [0.95, 0.84, 1.32] }),
      speck(0.09, woolShadow, { at: [0, 0.43, 0.14], scale: [1.1, 0.75, 0.9] }),
      speck(0.08, woolShadow, { at: [-0.08, 0.42, -0.06], scale: [0.9, 0.75, 1.0] }),
    ])
    : mergeParts([
      // Multi-lobe fluffy cloud fleece silhouette
      pebble(0.24, 6, 4, wool, { at: [0, 0.41, 0], scale: [1.12, 0.96, 1.28] }),
      speck(0.145, wool, { at: [-0.14, 0.43, 0.08], scale: [1.0, 0.95, 1.05] }),
      speck(0.145, wool, { at: [0.14, 0.43, 0.08], scale: [1.0, 0.95, 1.05] }),
      speck(0.14, woolShadow, { at: [-0.13, 0.41, -0.14], scale: [0.95, 0.95, 1.0] }),
      speck(0.14, woolShadow, { at: [0.13, 0.41, -0.14], scale: [0.95, 0.95, 1.0] }),
      speck(0.15, wool, { at: [0, 0.51, -0.02], scale: [1.12, 0.72, 1.15] }),
      speck(0.12, wool, { at: [0, 0.46, 0.21], scale: [1.15, 0.88, 0.78] }),
    ]);

  const head = mergeParts([
    // Sculpted dark warm-charcoal face
    pebble(0.11, 6, 5, face, { at: [0, 0.01, 0.075], scale: [0.92, 0.9, 1.24] }),
    // Soft pale muzzle highlight
    pebble(0.055, 5, 4, '#5a4e45', { at: [0, -0.018, 0.17], scale: [1.02, 0.75, 0.65] }),
    // Little wool cap puff
    speck(0.068, wool, { at: [0, 0.095, 0.05], scale: [1.15, 0.65, 1.05] }),
    // Drooping side ears
    pebble(0.045, 5, 4, face, { at: [-0.12, 0.02, 0.055], scale: [1.35, 0.45, 0.62], rot: [0.1, 0.15, 0.52] }),
    pebble(0.045, 5, 4, face, { at: [0.12, 0.02, 0.055], scale: [1.35, 0.45, 0.62], rot: [0.1, -0.15, -0.52] }),
    // Eyes
    box(0.024, 0.026, 0.02, '#f4efe6', { at: [-0.074, 0.036, 0.145] }),
    box(0.024, 0.026, 0.02, '#f4efe6', { at: [0.074, 0.036, 0.145] }),
    box(0.016, 0.02, 0.016, '#181412', { at: [-0.076, 0.036, 0.154] }),
    box(0.016, 0.02, 0.016, '#181412', { at: [0.076, 0.036, 0.154] }),
  ]);

  const makeLeg = () => mergeParts([
    cylinder(0.036, 0.03, 0.22, 5, legDark, { at: [0, -0.11, 0] }),
    cylinder(0.032, 0.035, 0.04, 5, '#221d19', { at: [0, -0.23, 0] }),
  ]);

  const tail = mergeParts([
    speck(0.068, wool, { at: [0, -0.02, -0.04], scale: [0.85, 1.0, 1.05] }),
  ]);

  const legs = [makeLeg(), makeLeg(), makeLeg(), makeLeg()];
  return {
    body,
    head,
    legs,
    tail,
    anchors: {
      headPos: [0, 0.45, 0.24],
      tailPos: [0, 0.39, -0.29],
      legPositions: [
        [-0.115, 0.25, 0.14],
        [0.115, 0.25, 0.14],
        [-0.115, 0.25, -0.15],
        [0.115, 0.25, -0.15],
      ],
      hasEarPivots: false,
      babyHeadScale: 0.82,
      babyBodyScale: 0.62,
      babyLegScale: 0.65,
      babyTailScale: 0.68,
      readyPos: [0, 0.62, 0],
    },
    dispose: () => {
      body.dispose();
      head.dispose();
      tail.dispose();
      legs.forEach((l) => l.dispose());
    },
  };
};

const buildRabbit = (): AnimalModelGeos => {
  const sand = '#d8b994';
  const cream = '#f5eee0';
  const pink = '#f0b2ba';

  const body = mergeParts([
    // Soft teardrop body tilted gently upward at chest
    pebble(0.155, 6, 5, sand, { at: [0, 0.18, -0.02], scale: [0.95, 0.88, 1.24], rot: [-0.14, 0, 0] }),
    // Plump haunches (rear thighs)
    pebble(0.105, 5, 4, sand, { at: [-0.088, 0.16, -0.1], scale: [0.76, 0.92, 1.05] }),
    pebble(0.105, 5, 4, sand, { at: [0.088, 0.16, -0.1], scale: [0.76, 0.92, 1.05] }),
    // Cream chest fluff
    pebble(0.095, 5, 4, cream, { at: [0, 0.18, 0.11], scale: [0.9, 0.88, 0.65] }),
  ]);

  const head = mergeParts([
    pebble(0.105, 6, 5, '#dfc29e', { at: [0, 0.04, 0.035], scale: [1.04, 0.96, 1.05] }),
    // Plump cheeks
    pebble(0.055, 5, 4, cream, { at: [-0.06, 0.015, 0.085], scale: [0.85, 0.72, 0.75] }),
    pebble(0.055, 5, 4, cream, { at: [0.06, 0.015, 0.085], scale: [0.85, 0.72, 0.75] }),
    // Tiny rosy button nose (+Z)
    pebble(0.02, 5, 4, pink, { at: [0, 0.022, 0.142], scale: [1.1, 0.82, 0.75] }),
    // Eyes
    box(0.022, 0.026, 0.018, '#281f1b', { at: [-0.068, 0.06, 0.115] }),
    box(0.022, 0.026, 0.018, '#281f1b', { at: [0.068, 0.06, 0.115] }),
  ]);

  // Independent tall V-shaped ears with pale pink inner faces for idle twitching!
  const makeEar = (side: -1 | 1) => mergeParts([
    pebble(0.042, 5, 4, sand, { at: [0, 0.105, 0], scale: [0.78, 2.55, 0.42], rot: [-0.14, 0, side * 0.18] }),
    pebble(0.026, 4, 3, pink, { at: [0, 0.102, 0.014], scale: [0.7, 2.15, 0.25], rot: [-0.14, 0, side * 0.18] }),
  ]);

  const makeFrontPaw = () => mergeParts([
    cylinder(0.026, 0.024, 0.1, 5, sand, { at: [0, -0.05, 0] }),
    pebble(0.028, 5, 3, cream, { at: [0, -0.1, 0.02], scale: [0.95, 0.55, 1.3] }),
  ]);

  const makeHindFoot = () => mergeParts([
    pebble(0.036, 5, 3, cream, { at: [0, -0.06, 0.048], scale: [0.9, 0.46, 1.85] }),
  ]);

  const tail = mergeParts([
    pebble(0.062, 5, 4, '#fffaf2', { at: [0, 0.01, -0.03] }),
  ]);

  const legs = [makeFrontPaw(), makeFrontPaw(), makeHindFoot(), makeHindFoot()];
  const earL = makeEar(-1);
  const earR = makeEar(1);
  return {
    body,
    head,
    legs,
    tail,
    earL,
    earR,
    anchors: {
      headPos: [0, 0.26, 0.145],
      tailPos: [0, 0.19, -0.21],
      legPositions: [
        [-0.068, 0.115, 0.1],
        [0.068, 0.115, 0.1],
        [-0.095, 0.08, -0.09],
        [0.095, 0.08, -0.09],
      ],
      hasEarPivots: true,
      earPositions: [
        [-0.052, 0.11, 0.02],
        [0.052, 0.11, 0.02],
      ],
      babyHeadScale: 0.84,
      babyBodyScale: 0.62,
      babyLegScale: 0.68,
      babyTailScale: 0.72,
      readyPos: [0, 0.36, 0],
    },
    dispose: () => {
      body.dispose();
      head.dispose();
      tail.dispose();
      earL.dispose();
      earR.dispose();
      legs.forEach((l) => l.dispose());
    },
  };
};

const buildBoar = (): AnimalModelGeos => {
  const umber = '#5b3a29';
  const shoulder = '#6a4431';
  const mane = '#332017';
  const snout = '#bf9280';
  const tusk = '#f6efe0';
  const legDark = '#432b1f';

  const body = mergeParts([
    // Sturdy tapered barrel torso
    pebble(0.24, 6, 4, umber, { at: [0, 0.32, 0], scale: [1.0, 0.9, 1.38] }),
    pebble(0.2, 5, 4, shoulder, { at: [0, 0.34, 0.12], scale: [1.06, 0.94, 0.9] }),
    // Bristled dorsal ridge mane along spine
    cone(0.065, 0.15, 4, mane, { at: [0, 0.54, 0.14], rot: [-0.28, Math.PI / 4, 0] }),
    cone(0.058, 0.14, 4, mane, { at: [0, 0.53, 0.01], rot: [-0.34, Math.PI / 4, 0] }),
    cone(0.05, 0.12, 4, mane, { at: [0, 0.50, -0.11], rot: [-0.42, Math.PI / 4, 0] }),
    cone(0.04, 0.1, 4, mane, { at: [0, 0.46, -0.22], rot: [-0.5, Math.PI / 4, 0] }),
  ]);

  const head = mergeParts([
    pebble(0.135, 6, 4, shoulder, { at: [0, 0.01, 0.06], scale: [1.02, 0.92, 1.18] }),
    // Broad snout plate (+Z)
    cylinder(0.072, 0.088, 0.11, 6, snout, { at: [0, -0.025, 0.215], rot: [Math.PI / 2, 0, 0], scale: [1.18, 0.85, 1] }),
    // Nostrils
    box(0.018, 0.022, 0.012, '#3a241e', { at: [-0.028, -0.022, 0.272] }),
    box(0.018, 0.022, 0.012, '#3a241e', { at: [0.028, -0.022, 0.272] }),
    // Curved ivory tusks sweeping forward-up
    cone(0.02, 0.11, 4, tusk, { at: [-0.072, -0.032, 0.22], rot: [0.55, -0.28, 0.42] }),
    cone(0.02, 0.11, 4, tusk, { at: [0.072, -0.032, 0.22], rot: [0.55, 0.28, -0.42] }),
    // Small pointed ears
    cone(0.038, 0.095, 4, mane, { at: [-0.095, 0.115, 0.01], rot: [-0.22, 0, 0.45] }),
    cone(0.038, 0.095, 4, mane, { at: [0.095, 0.115, 0.01], rot: [-0.22, 0, -0.45] }),
    // Eyes
    box(0.022, 0.022, 0.02, '#1f1713', { at: [-0.095, 0.042, 0.12] }),
    box(0.022, 0.022, 0.02, '#1f1713', { at: [0.095, 0.042, 0.12] }),
  ]);

  const makeLeg = () => mergeParts([
    cylinder(0.046, 0.036, 0.18, 5, legDark, { at: [0, -0.09, 0] }),
    cylinder(0.038, 0.042, 0.04, 5, '#221712', { at: [0, -0.19, 0] }),
  ]);

  const tail = mergeParts([
    cylinder(0.018, 0.024, 0.09, 4, umber, { at: [0, 0.02, -0.035], rot: [0.9, 0, 0] }),
    cone(0.028, 0.08, 4, mane, { at: [0.02, 0.055, -0.075], rot: [-0.5, 0, -0.55] }),
  ]);

  const legs = [makeLeg(), makeLeg(), makeLeg(), makeLeg()];
  return {
    body,
    head,
    legs,
    tail,
    anchors: {
      headPos: [0, 0.34, 0.25],
      tailPos: [0, 0.32, -0.31],
      legPositions: [
        [-0.125, 0.21, 0.155],
        [0.125, 0.21, 0.155],
        [-0.125, 0.21, -0.165],
        [0.125, 0.21, -0.165],
      ],
      hasEarPivots: false,
      babyHeadScale: 0.82,
      babyBodyScale: 0.62,
      babyLegScale: 0.66,
      babyTailScale: 0.68,
      readyPos: [0, 0.56, 0],
    },
    dispose: () => {
      body.dispose();
      head.dispose();
      tail.dispose();
      legs.forEach((l) => l.dispose());
    },
  };
};

export interface AnimalModelLibrary {
  get: (species: AnimalSpecies, woolReady?: boolean) => AnimalModelGeos;
  dispose: () => void;
}

export const createAnimalModelLibrary = (): AnimalModelLibrary => {
  const models: Record<AnimalModelKey, AnimalModelGeos> = {
    chicken: buildChicken(),
    sheep_full: buildSheep(false),
    sheep_sheared: buildSheep(true),
    rabbit: buildRabbit(),
    boar: buildBoar(),
  };
  return {
    get: (species, woolReady = true) => {
      if (species === 'chicken') return models.chicken;
      if (species === 'sheep') return woolReady === false ? models.sheep_sheared : models.sheep_full;
      if (species === 'rabbit') return models.rabbit;
      return models.boar;
    },
    dispose: () => {
      Object.values(models).forEach((m) => m.dispose());
    },
  };
};
