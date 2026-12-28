import type * as THREE from 'three';
import { lookOf, type Mbti } from '../state/looks';
import { blob, box, cone, cylinder, mergeParts } from './geometry';
import { choose, mulberry32, type Rng } from './random';

const SKINS = ['#f2c9a1', '#e0a878', '#b97a50', '#8a5638', '#f7d9bd'] as const;
const SHIRTS = ['#c8553d', '#4f8a8b', '#d9a441', '#6d7fae', '#8a5a83', '#7fa855', '#e08e79', '#39556b'] as const;
const PANTS = ['#4a4e69', '#6b4f3a', '#3f4a4a', '#7a6f5d'] as const;
const HAIRS = ['#3a2a21', '#6b4226', '#a9713f', '#d8b26e', '#8f8f8f', '#25252b'] as const;
const STRAW = '#e3c98f';
const CREAM = '#fffaf0';
const GOLD = '#f0c24a';
const STEEL = '#aab6bd';
const DARK = '#2f2a26';

type Part = THREE.BufferGeometry;
interface Tones { skin: string; shirt: string; pants: string; hair: string }

/** 大腿与小腿的分界，坐下和下蹲时在这里弯 */
export const HIP_Y = 0.56;
export const KNEE_DROP = 0.25;
export const SHOULDER_Y = 1.27;

// ---------- 头发与帽子 ----------
const shortHair = ({ hair }: Tones): Part[] => [blob(0.3, hair, { at: [0, 1.72, -0.03], scale: [1.05, 0.75, 1.05] })];
const bun = (t: Tones): Part[] => [blob(0.3, t.hair, { at: [0, 1.72, -0.03], scale: [1.05, 0.7, 1.05] }), blob(0.15, t.hair, { at: [0, 1.98, -0.1] })];
const longHair = (t: Tones): Part[] => [...shortHair(t), box(0.54, 0.62, 0.14, t.hair, { at: [0, 1.42, -0.26] })];
const spiky = ({ hair }: Tones): Part[] => [[-0.15, 0.04, 0.35], [0.02, -0.08, 0], [0.16, 0.06, -0.35], [0, 0.13, 0.05]]
  .map(([x, z, lean]) => cone(0.13, 0.34, 5, hair, { at: [x!, 1.86, z!], rot: [0, 0, lean!] })).concat(shortHair({ hair } as Tones));
const strawHat = ({ shirt }: Tones): Part[] => [
  cylinder(0.43, 0.46, 0.05, 12, STRAW, { at: [0, 1.76, 0] }),
  cylinder(0.23, 0.28, 0.24, 12, STRAW, { at: [0, 1.89, 0] }),
  cylinder(0.268, 0.285, 0.065, 12, shirt, { at: [0, 1.82, 0] }),
];
const partyHat = ({ shirt }: Tones): Part[] => [cone(0.3, 0.42, 7, shirt, { at: [0, 1.96, 0] }), blob(0.08, CREAM, { at: [0, 2.17, 0] })];
const cap = (color: string): Part[] => [cylinder(0.27, 0.3, 0.17, 8, color, { at: [0, 1.8, 0] }), box(0.36, 0.04, 0.24, color, { at: [0, 1.74, 0.29] })];
const wizardHat = (color: string): Part[] => [cylinder(0.44, 0.44, 0.05, 9, color, { at: [0, 1.77, 0] }), cone(0.28, 0.62, 7, color, { at: [0, 2.08, -0.04], rot: [-0.14, 0, 0] })];
const crown = (): Part[] => [cylinder(0.27, 0.26, 0.13, 8, GOLD, { at: [0, 1.82, 0] }),
  ...[0, 1, 2, 3, 4].map((i) => cone(0.06, 0.15, 4, GOLD, { at: [Math.sin(i * 1.257) * 0.24, 1.95, Math.cos(i * 1.257) * 0.24] }))];
const beret = (color: string): Part[] => [cylinder(0.33, 0.27, 0.11, 9, color, { at: [0.06, 1.82, -0.02], rot: [0, 0, -0.16] }), cylinder(0.02, 0.02, 0.08, 4, color, { at: [0.08, 1.91, -0.02] })];
const flowerCrown = (): Part[] => Array.from({ length: 8 }, (_, i) => blob(0.07, ['#f08fa8', '#f6d365', '#ffffff', '#b79af0'][i % 4]!, { at: [Math.sin(i * 0.785) * 0.3, 1.77, Math.cos(i * 0.785) * 0.3] }));
const topHat = (color: string): Part[] => [cylinder(0.4, 0.4, 0.04, 10, color, { at: [0, 1.77, 0] }), cylinder(0.27, 0.25, 0.4, 10, color, { at: [0, 1.98, 0] }), cylinder(0.262, 0.262, 0.07, 10, GOLD, { at: [0, 1.83, 0] })];
const helmet = (color: string): Part[] => [blob(0.33, color, { at: [0, 1.74, 0], scale: [1, 0.72, 1.08] }), box(0.09, 0.07, 0.62, CREAM, { at: [0, 1.93, 0] })];
const hood = (color: string): Part[] => [blob(0.36, color, { at: [0, 1.66, -0.1], scale: [1, 1.02, 0.95] }), cone(0.14, 0.26, 5, color, { at: [0, 1.97, -0.2], rot: [-0.7, 0, 0] })];
const antlers = (): Part[] => [-1, 1].flatMap((s) => [cylinder(0.02, 0.035, 0.34, 4, '#a98a62', { at: [s * 0.2, 1.98, 0], rot: [0, 0, -s * 0.4] }), cylinder(0.015, 0.02, 0.17, 4, '#a98a62', { at: [s * 0.29, 2.04, 0], rot: [0, 0, -s * 1.2] })]);
const headphones = (color: string): Part[] => [...[-1, 1].map((s) => cylinder(0.11, 0.11, 0.09, 8, color, { at: [s * 0.28, 1.55, 0], rot: [0, 0, Math.PI / 2] })), box(0.6, 0.05, 0.08, DARK, { at: [0, 1.93, 0] }),
  ...[-1, 1].map((s) => box(0.05, 0.36, 0.08, DARK, { at: [s * 0.29, 1.76, 0] }))];
const goggles = (): Part[] => [cylinder(0.31, 0.31, 0.06, 8, '#6b4226', { at: [0, 1.74, 0] }), ...[-1, 1].map((s) => cylinder(0.08, 0.08, 0.07, 8, '#7fd0d8', { at: [s * 0.1, 1.74, 0.29], rot: [Math.PI / 2, 0, 0] }))];

// ---------- 随身物件 ----------
const cape = (color: string): Part[] => [box(0.56, 0.86, 0.05, color, { at: [0, 0.88, -0.3], rot: [0.14, 0, 0] }), box(0.5, 0.09, 0.3, color, { at: [0, 1.29, -0.12] })];
const glasses = (): Part[] => [...[-1, 1].flatMap((s) => [box(0.15, 0.02, 0.02, DARK, { at: [s * 0.11, 1.63, 0.265] }), box(0.15, 0.02, 0.02, DARK, { at: [s * 0.11, 1.51, 0.265] }), box(0.02, 0.13, 0.02, DARK, { at: [s * 0.18, 1.57, 0.265] })]), box(0.06, 0.02, 0.02, DARK, { at: [0, 1.58, 0.265] })];
const scarf = (color: string): Part[] => [cylinder(0.27, 0.3, 0.12, 8, color, { at: [0, 1.31, 0] }), box(0.12, 0.42, 0.05, color, { at: [0.12, 1.08, 0.27], rot: [0.15, 0, 0.08] })];
const satchel = (color: string): Part[] => [box(0.14, 0.26, 0.32, color, { at: [0.36, 0.68, 0.02] }), box(0.05, 0.78, 0.04, color, { at: [0.02, 1, 0.27], rot: [0.1, 0, 0.72] })];
const tie = (color: string): Part[] => [box(0.09, 0.34, 0.03, color, { at: [0, 1.1, 0.27], rot: [0.12, 0, 0] }), box(0.12, 0.07, 0.04, color, { at: [0, 1.28, 0.24] })];
const apron = (color: string): Part[] => [box(0.3, 0.6, 0.03, color, { at: [0, 0.86, 0.255], rot: [-0.17, 0, 0] })];
const backpack = (color: string): Part[] => [box(0.42, 0.48, 0.22, color, { at: [0, 1.02, -0.36] }), box(0.3, 0.18, 0.08, CREAM, { at: [0, 0.94, -0.5] })];
const lute = (): Part[] => [blob(0.22, '#a9713f', { at: [0.05, 0.9, -0.36], scale: [1, 1.2, 0.45] }), box(0.06, 0.56, 0.05, '#6b4226', { at: [-0.12, 1.32, -0.36], rot: [0, 0, 0.42] })];
const toolBelt = (): Part[] => [cylinder(0.33, 0.33, 0.09, 8, '#6b4226', { at: [0, 0.7, 0] }), box(0.09, 0.22, 0.09, STEEL, { at: [0.32, 0.62, 0.06] }), box(0.12, 0.13, 0.08, '#a9713f', { at: [-0.31, 0.66, 0.08] })];
const medal = (): Part[] => [box(0.05, 0.13, 0.02, '#c8553d', { at: [-0.12, 1.12, 0.265] }), cylinder(0.055, 0.055, 0.03, 8, GOLD, { at: [-0.12, 1.02, 0.285], rot: [Math.PI / 2, 0, 0] })];

interface Outfit { shirt: string; pants: string; extras: (tones: Tones) => Part[] }
/** 四组色调：分析家紫、外交家绿、守护者蓝、探险家黄；每一型各有一件一眼认得出的行头 */
const OUTFITS: Record<Mbti, Outfit> = {
  INTJ: { shirt: '#5b4a86', pants: '#2f2b45', extras: (t) => [...shortHair(t), ...wizardHat('#3b2f63'), ...cape('#3b2f63'), ...glasses()] },
  INTP: { shirt: '#8a78b8', pants: '#4a4e69', extras: (t) => [...spiky(t), ...goggles(), ...satchel('#6b4f3a')] },
  ENTJ: { shirt: '#6a3f7d', pants: '#2b2738', extras: (t) => [...shortHair(t), ...crown(), ...cape('#8c2f4a')] },
  ENTP: { shirt: '#9a5fb0', pants: '#4a3a5e', extras: (t) => [...shortHair(t), ...topHat('#4a2f66'), ...tie('#f0c24a')] },
  INFJ: { shirt: '#4f8a72', pants: '#2f4a44', extras: () => [...hood('#3a6b58'), ...scarf('#b9dcc4')] },
  INFP: { shirt: '#8fbf8a', pants: '#6b5a48', extras: (t) => [...longHair(t), ...flowerCrown(), ...satchel('#a8683f')] },
  ENFJ: { shirt: '#3f9a74', pants: '#e8dcc4', extras: (t) => [...bun(t), ...scarf('#f0c24a'), ...medal()] },
  ENFP: { shirt: '#6fc27a', pants: '#3f6a8a', extras: (t) => [...spiky(t), ...headphones('#f08fa8'), ...backpack('#f0a04a')] },
  ISTJ: { shirt: '#4a6f94', pants: '#2f3b4a', extras: (t) => [...shortHair(t), ...glasses(), ...tie('#8c2f3a')] },
  ISFJ: { shirt: '#7fa8c8', pants: '#5a6b7a', extras: (t) => [...bun(t), ...apron('#fffaf0')] },
  ESTJ: { shirt: '#35597f', pants: '#26313d', extras: () => [...cap('#26415f'), ...medal(), ...toolBelt()] },
  ESFJ: { shirt: '#5fb0c4', pants: '#e3d3bd', extras: (t) => [...longHair(t), ...beret('#e08e79'), ...apron('#ffe3c9')] },
  ISTP: { shirt: '#c99a3a', pants: '#4b4338', extras: (t) => [...shortHair(t), ...goggles(), ...toolBelt()] },
  ISFP: { shirt: '#e6bf5a', pants: '#7a5c48', extras: (t) => [...longHair(t), ...beret('#c8553d'), ...lute()] },
  ESTP: { shirt: '#e08a2e', pants: '#39424a', extras: () => [...helmet('#d6452f'), ...backpack('#39556b')] },
  ESFP: { shirt: '#f0b429', pants: '#b04a7a', extras: (t) => [...spiky(t), ...partyHat({ ...t, shirt: '#e0557a' }), ...scarf('#7fd0d8')] },
};
/** INFJ 的兜帽下偶尔长着鹿角，算是稀有的那一型的小彩蛋 */
const EASTER_EGG_CHANCE = 0.2;

const randomOutfit = (rng: Rng, tones: Tones): Part[] =>
  choose(rng, [shortHair, bun, strawHat, partyHat, (t: Tones) => cap(t.pants)])(tones);

const lookParts = (seed: number): { tones: Tones; extras: Part[] } => {
  const look = lookOf(seed);
  const rng = mulberry32(look ? look.variation : seed);
  const base = { skin: choose(rng, SKINS), shirt: choose(rng, SHIRTS), pants: choose(rng, PANTS), hair: choose(rng, HAIRS) };
  if (!look) return { tones: base, extras: randomOutfit(rng, base) };
  const { shirt, pants, extras } = OUTFITS[look.type];
  const tones = { ...base, shirt, pants };
  return { tones, extras: [...extras(tones), ...(look.type === 'INFJ' && rng() < EASTER_EGG_CHANCE ? antlers() : [])] };
};

/** 角色外观完全由 avatarSeed 决定，且不透露人/AI 身份，以便“图灵视角”成立 */
export const buildAvatar = (seed: number) => {
  const { tones: { skin, shirt, pants, hair }, extras } = lookParts(seed);
  return {
    body: mergeParts([
      cylinder(0.24, 0.30, 0.63, 8, shirt, { at: [0, 1, 0] }),
      cylinder(0.305, 0.293, 0.17, 8, pants, { at: [0, 0.625, 0] }),
      cylinder(0.305, 0.315, 0.045, 8, CREAM, { at: [0, 0.715, 0] }),
      cylinder(0.19, 0.25, 0.085, 8, CREAM, { at: [0, 1.29, 0] }),
      cylinder(0.285, 0.245, 0.43, 8, skin, { at: [0, 1.55, 0], rot: [0, Math.PI / 8, 0] }),
      blob(0.285, hair, { at: [0, 1.61, -0.115], scale: [1.04, 0.88, 0.68] }),
      box(0.25, 0.08, 0.09, hair, { at: [-0.048, 1.70, 0.226], rot: [0, 0, 0.14] }),
      ...[-1, 1].flatMap((s) => [
        blob(0.064, skin, { at: [s * 0.251, 1.51, 0] }),
        blob(0.10, hair, { at: [s * 0.214, 1.68, 0.093], scale: [0.7, 1.28, 1.18] }),
        box(0.057, 0.082, 0.024, DARK, { at: [s * 0.095, 1.565, 0.251] }),
        box(0.02, 0.022, 0.008, CREAM, { at: [s * 0.095 - 0.01, 1.586, 0.265] }),
        box(0.06, 0.027, 0.015, '#e58970', { at: [s * 0.148, 1.49, 0.198], rot: [0, s * Math.PI / 4, 0] }),
        box(0.045, 0.016, 0.02, '#673d36', { at: [s * 0.02, 1.463, 0.239], rot: [0, 0, s * 0.24] }),
      ]),
      ...extras,
    ]),
    arm: mergeParts([
      blob(0.102, shirt, { at: [0, -0.025, 0] }),
      cylinder(0.095, 0.074, 0.38, 6, shirt, { at: [0, -0.197, 0] }),
      cylinder(0.084, 0.087, 0.055, 6, CREAM, { at: [0, -0.38, 0] }),
      blob(0.085, skin, { at: [0, -0.45, 0] }),
    ]),
    thigh: cylinder(0.119, 0.1, 0.27, 6, pants, { at: [0, -0.12, 0] }),
    shin: mergeParts([
      cylinder(0.1, 0.085, 0.25, 6, pants, { at: [0, -0.1, 0] }),
      cylinder(0.108, 0.1, 0.086, 6, '#694636', { at: [0, -0.19, 0] }),
      box(0.19, 0.09, 0.275, '#654333', { at: [0, -0.244, 0.045] }),
      box(0.2, 0.03, 0.29, DARK, { at: [0, -0.295, 0.045] }),
    ]),
  };
};
export type Avatar = ReturnType<typeof buildAvatar>;
