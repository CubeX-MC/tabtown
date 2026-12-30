import * as THREE from 'three';
import { lookOf, type Mbti } from '../state/looks';
import * as P from './avatarParts';
import { cut, loft, meshOf, strip, type Part, type Ring } from './facets';
import { mergeParts } from './geometry';
import { choose, mulberry32, type Rng } from './random';

const SKINS = ['#f6cba6', '#e8ad80', '#c48a5e', '#96694c', '#fbdcc2'] as const;
const HAIRS = ['#3b2f33', '#6e4734', '#a8733f', '#dcb46a', '#d9d6da', '#2a2a38', '#8c3f32'] as const;

/** 大腿与小腿、上臂与前臂的分界，坐下、下蹲、抬手时在这里弯 */
export const HIP_Y = 0.88;
export const KNEE_DROP = 0.42;
export const SHOULDER_Y = 1.36;
export const SHOULDER_X = 0.2;
export const ELBOW_DROP = 0.28;
export const CAPE_AT = [0, 1.4, -0.06] as const;
/** 头比真人大一圈，整个人再缩回正常身高 */
const HEAD_SCALE = 1.26;
const CHIN_Y = 1.455;
export const FRAME_SCALE = 0.92;

/** 上衣的下摆：长外套、短袍、长裙、马甲 */
type Garment = 'coat' | 'tunic' | 'gown' | 'vest';
type Cape = 'long' | 'mid' | 'none';
interface Outfit {
  garment: Garment; coat: string; inner: string; sleeve: string; pants: string;
  cape: string; shape: Cape;
  hair: P.HairStyle;
  /** 肩宽与腰围的倍数 */
  build: readonly [number, number];
  /** 神情：[眉, 笑] */
  mood: readonly [number, number];
  held?: readonly [P.HeldKind, string];
  /** 戴在头上的，随头一起放大 */
  hat?: (tones: P.Tones) => Part[];
  /** 帽子把头顶整个盖住 */
  isCovered?: boolean;
  gear?: (tones: P.Tones) => Part[];
}
const LEATHER = '#8a5f45';
/** 四组色调：分析家紫、外交家绿、守护者蓝、探险家黄；每一型只留一两处标志，其余都是干净的大色块 */
const OUTFITS: Record<Mbti, Outfit> = {
  INTJ: { garment: 'coat', coat: '#5b4a8c', inner: '#2f2a45', sleeve: '#5b4a8c', pants: '#332e4a', cape: '#433570', shape: 'long', hair: 'sleek', build: [1.02, 0.96], mood: [1, -0.4], hat: P.glasses },
  INTP: { garment: 'coat', coat: '#ece6f6', inner: '#8d78c4', sleeve: '#ece6f6', pants: '#57497e', cape: '#8d78c4', shape: 'none', hair: 'messy', build: [0.94, 0.94], mood: [-0.6, 0.3], held: ['flask', '#7fe0c0'] },
  ENTJ: { garment: 'tunic', coat: '#74407f', inner: '#f0e2cf', sleeve: '#74407f', pants: '#2e2742', cape: '#a8385c', shape: 'long', hair: 'swept', build: [1.12, 1], mood: [1.1, 0.3], hat: P.circlet },
  ENTP: { garment: 'vest', coat: '#8a55b0', inner: '#f4eefb', sleeve: '#f4eefb', pants: '#3f3560', cape: '#b57ad6', shape: 'none', hair: 'swept', build: [1, 0.95], mood: [0.5, 1], held: ['spark', '#ffd75e'], gear: (t) => P.tie('#e3b34f', t) },
  INFJ: { garment: 'gown', coat: '#5f9f88', inner: '#e4f1e2', sleeve: '#5f9f88', pants: '#33564c', cape: '#2f6b5a', shape: 'long', hair: 'sleek', build: [0.92, 0.94], mood: [-0.3, 0.5], held: ['staff', '#fff0a8'], hat: P.hood, isCovered: true },
  INFP: { garment: 'tunic', coat: '#8fc08a', inner: '#f6f1dc', sleeve: '#f6f1dc', pants: '#6d7f5c', cape: '#5f9f6c', shape: 'mid', hair: 'long', build: [0.9, 0.92], mood: [-0.8, 0.7], hat: P.flowers },
  ENFJ: { garment: 'coat', coat: '#2f8f72', inner: '#fbf0d6', sleeve: '#2f8f72', pants: '#e6dcc2', cape: '#e0b04e', shape: 'long', hair: 'bun', build: [0.98, 0.94], mood: [0, 1], held: ['pennant', '#f2bf56'] },
  ENFP: { garment: 'vest', coat: '#4fae74', inner: '#fff3d2', sleeve: '#fff3d2', pants: '#3f7f8c', cape: '#7ccf86', shape: 'none', hair: 'curls', build: [0.95, 0.95], mood: [-0.7, 1.3], gear: () => P.backpack('#e8955a') },
  ISTJ: { garment: 'coat', coat: '#3d638c', inner: '#eef3f7', sleeve: '#3d638c', pants: '#27384d', cape: '#2c4a6b', shape: 'none', hair: 'short', build: [1.04, 1], mood: [0.4, 0], held: ['book', '#8c3f4e'], gear: (t) => P.tie('#a33d4c', t) },
  ISFJ: { garment: 'gown', coat: '#6fa6cc', inner: '#f3f7fa', sleeve: '#f3f7fa', pants: '#54718c', cape: '#4a83ad', shape: 'none', hair: 'bob', build: [0.92, 0.95], mood: [-0.6, 0.8], held: ['lantern', '#ffd978'], gear: (t) => P.apron('#fffaf0', t) },
  ESTJ: { garment: 'coat', coat: '#2f5478', inner: '#dfe8f0', sleeve: '#2f5478', pants: '#1f2f42', cape: '#234058', shape: 'none', hair: 'sleek', build: [1.12, 1.04], mood: [1, 0.1], hat: (t) => P.cap(t.coat), isCovered: true, gear: () => P.belt('#1f2f42') },
  ESFJ: { garment: 'gown', coat: '#4fa9bd', inner: '#fff6ea', sleeve: '#4fa9bd', pants: '#3d7a88', cape: '#f29b8c', shape: 'none', hair: 'bob', build: [0.94, 0.95], mood: [-0.4, 1.2], held: ['basket', '#dc7f6e'], hat: () => P.bow('#e8705f') },
  ISTP: { garment: 'vest', coat: '#8a6a3c', inner: '#e9c877', sleeve: '#e9c877', pants: '#4a4238', cape: '#b98632', shape: 'none', hair: 'short', build: [1.08, 1], mood: [0.6, -0.1], held: ['hammer', '#ffffff'], hat: () => P.goggles('#bfe0c0') },
  ISFP: { garment: 'tunic', coat: '#efc45a', inner: '#fff4dc', sleeve: '#fff4dc', pants: '#7c5f49', cape: '#d99b3a', shape: 'none', hair: 'long', build: [0.93, 0.93], mood: [-0.5, 0.5], held: ['brush', '#5f88cc'], hat: () => P.beret('#cf5f4c'), isCovered: true },
  ESTP: { garment: 'vest', coat: '#d9822f', inner: '#3f4452', sleeve: '#3f4452', pants: '#4f4a44', cape: '#c4502f', shape: 'none', hair: 'messy', build: [1.12, 1], mood: [0.9, 1], hat: () => P.headband('#c4412f'), gear: () => P.belt(LEATHER) },
  ESFP: { garment: 'tunic', coat: '#f0b02f', inner: '#fff2cf', sleeve: '#d9517a', pants: '#8c3f68', cape: '#ef8a3c', shape: 'mid', hair: 'tail', build: [0.96, 0.93], mood: [-0.5, 1.3], hat: () => P.plumeHat('#c43f6b'), isCovered: true },
};

// ---------- 躯干 ----------
/** 下摆一圈：[高度, 半宽, 半厚] */
const HEMS: Record<Garment, Ring> = { coat: [0.54, 0.205, 0.18], tunic: [0.72, 0.185, 0.155], gown: [0.4, 0.245, 0.225], vest: [0.9, 0.15, 0.115] };
/** 下摆、腰、胸、领口四圈，正面只折两次 */
const torsoOf = ([shoulder, waist]: Outfit['build'], garment: Garment): Ring[] => [
  HEMS[garment], [1.05, 0.132 * waist, 0.102 * waist], [1.34, 0.188 * shoulder, 0.118], [1.42, 0.092, 0.07, -0.01],
];
const bodyOf = (tones: P.Tones, garment: Garment): Part[] => [
  loft(tones.torso, tones.coat), ...(garment === 'vest' ? [loft([[0.8, 0.136, 0.102], [0.93, 0.142, 0.108]], tones.pants)] : []), loft([[1.38, 0.06, 0.058, -0.006], [1.5, 0.058, 0.058, 0.004]], tones.skin),
  // 领口一块三角露出里衣
  strip([[1.41, -0.056, 0.056], [1.34, -0.056, 0.056], [1.12, -0.002, 0.002]], tones.torso, tones.inner),
];
const shadeOf = (hex: string, k: number): string => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;

// ---------- 披风 ----------
/** [离肩的高度, 半径] */
const CAPES: Record<Exclude<Cape, 'none'>, readonly (readonly [number, number])[]> = {
  long: [[0.03, 0.09], [-0.04, 0.205], [-1.08, 0.39]],
  mid: [[0.03, 0.09], [-0.04, 0.205], [-0.62, 0.32]],
};
const CAPE_ARC = 3.1;
const CAPE_SIDES = 4;
/** 四块平整的大面，下摆齐平 */
const capeOf = (color: string, shape: Cape): THREE.BufferGeometry => {
  if (shape === 'none') return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  const rows = CAPES[shape];
  const point = ([y, r]: readonly [number, number], i: number) => {
    const turn = Math.PI + (i / CAPE_SIDES - 0.5) * CAPE_ARC;
    return new THREE.Vector3(Math.sin(turn) * r, y, Math.cos(turn) * r * 0.84);
  };
  return cut(meshOf(rows.slice(1).flatMap((low, row) => Array.from({ length: CAPE_SIDES }, (_, i) => {
    const [a, b, c, d] = [point(rows[row]!, i), point(rows[row]!, i + 1), point(low, i + 1), point(low, i)];
    return [a, d, c, a, c, b];
  }).flat()), color));
};

// ---------- 四肢：全是四棱柱 ----------
const armOf = (sleeve: string) => loft([[-ELBOW_DROP, 0.054, 0.058], [0.045, 0.066, 0.07]], sleeve, 0);
const foreOf = ({ sleeve, skin }: P.Tones): Part[] => [loft([[-0.225, 0.06, 0.063], [0.015, 0.053, 0.057]], sleeve, 0), loft([[-0.34, 0.032, 0.046, 0.008], [-0.215, 0.036, 0.044]], skin, 0)];
const shinOf = (pants: string, boot: string): Part[] => [loft([[-0.32, 0.056, 0.06], [0.02, 0.062, 0.068]], pants, 0), loft([[-0.46, 0.064, 0.13, 0.05], [-0.4, 0.062, 0.12, 0.042], [-0.3, 0.062, 0.068]], boot, 0)];
const HAND_Y = -0.28;

/** 没选类型的人：衣着、发型与配件随种子搭配 */
const randomOutfit = (rng: Rng): Outfit => {
  const types = Object.keys(OUTFITS) as Mbti[];
  const [form, colors] = [OUTFITS[choose(rng, types)], OUTFITS[choose(rng, types)]];
  const wear = choose(rng, [{}, { hat: P.strawHat, isCovered: true }, { gear: () => P.scarf(colors.cape) }, { gear: () => P.satchel('#a9774f') }]);
  return { ...colors, hat: undefined, isCovered: false, gear: undefined, garment: form.garment, shape: form.shape, build: form.build, mood: form.mood, held: undefined, hair: choose(rng, ['short', 'bob', 'messy', 'bun', 'tail', 'sleek'] as const), ...wear };
};
const HAIR_TINT = 0.22;
const dress = (seed: number): { tones: P.Tones; outfit: Outfit } => {
  const look = lookOf(seed);
  const rng = mulberry32(look ? look.variation : seed);
  const [skin, hair] = [choose(rng, SKINS), choose(rng, HAIRS)];
  const outfit = look ? OUTFITS[look.type] : randomOutfit(rng);
  const { coat, inner, sleeve, pants, cape } = outfit;
  // 发色里掺一点这一型的主色，整个人成一个色系
  const tinted = `#${new THREE.Color(hair).lerp(new THREE.Color(coat), HAIR_TINT).getHexString()}`;
  return { tones: { skin, hair: tinted, coat, inner, sleeve, pants, cape, torso: torsoOf(outfit.build, outfit.garment) }, outfit };
};

/** 角色外观完全由 avatarSeed 决定，且不透露人/AI 身份，以便“图灵视角”成立 */
export const buildAvatar = (seed: number) => {
  const { tones, outfit } = dress(seed);
  const join = (parts: Part[]) => cut(mergeParts(parts));
  const headParts = [...P.head(tones, { brow: outfit.mood[0], smile: outfit.mood[1] }), ...(outfit.isCovered ? [] : [P.crown(tones.hair)]), ...P.HAIR[outfit.hair](tones.hair), ...(outfit.hat?.(tones) ?? [])]
    .map((g) => g.translate(0, -CHIN_Y, 0).scale(HEAD_SCALE, HEAD_SCALE, HEAD_SCALE).translate(0, CHIN_Y, 0));
  return {
    body: join([...bodyOf(tones, outfit.garment), ...headParts, ...(outfit.gear?.(tones) ?? [])]),
    cape: capeOf(tones.cape, outfit.shape),
    arm: join([armOf(tones.sleeve)]),
    foreL: join(foreOf(tones)),
    foreR: join([...foreOf(tones), ...(outfit.held ? P.HELD[outfit.held[0]](outfit.held[1]) : []).map((g) => g.translate(0, HAND_Y, 0.012))]),
    thigh: join([loft([[-KNEE_DROP, 0.063, 0.069], [0.02, 0.056, 0.078]], tones.pants, 0)]),
    shin: join(shinOf(tones.pants, shadeOf(tones.pants, 0.55))),
  };
};
export type Avatar = ReturnType<typeof buildAvatar>;

export const MAX_AVATAR_CACHE = 32;
interface CachedAvatarEntry {
  avatar: Avatar;
  refs: number;
  lastUsed: number;
}
const avatarCache = new Map<number, CachedAvatarEntry>();
let avatarClock = 0;

const disposeAvatar = (avatar: Avatar) => {
  Object.values(avatar).forEach((g) => g.dispose());
};

const evictAvatarOverflow = () => {
  while (avatarCache.size > MAX_AVATAR_CACHE) {
    let victimKey: number | null = null;
    let oldest = Infinity;
    for (const [k, entry] of avatarCache) {
      if (entry.refs <= 0 && entry.lastUsed < oldest) {
        oldest = entry.lastUsed;
        victimKey = k;
      }
    }
    if (victimKey === null) break;
    const victim = avatarCache.get(victimKey);
    avatarCache.delete(victimKey);
    if (victim) disposeAvatar(victim.avatar);
  }
};

/** Bounded ref-counted LRU cache for procedural avatar BufferGeometries (prevents join/leave GPU churn). */
export const acquireAvatar = (seed: number): Avatar => {
  const existing = avatarCache.get(seed);
  if (existing) {
    existing.refs += 1;
    existing.lastUsed = ++avatarClock;
    return existing.avatar;
  }
  const avatar = buildAvatar(seed);
  avatarCache.set(seed, { avatar, refs: 1, lastUsed: ++avatarClock });
  evictAvatarOverflow();
  return avatar;
};

export const releaseAvatar = (seed: number): void => {
  const entry = avatarCache.get(seed);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  entry.lastUsed = ++avatarClock;
  evictAvatarOverflow();
};

export const getAvatarCacheStats = () => {
  let activeRefs = 0;
  for (const entry of avatarCache.values()) activeRefs += entry.refs;
  return { size: avatarCache.size, activeRefs, maxSize: MAX_AVATAR_CACHE };
};

export const clearAvatarCache = (): void => {
  for (const entry of avatarCache.values()) disposeAvatar(entry.avatar);
  avatarCache.clear();
};
