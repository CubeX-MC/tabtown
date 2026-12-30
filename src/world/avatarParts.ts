import * as THREE from 'three';
import { gem, loft, meshOf, mirror, panel, shard, strip, type Part, type Ring, type Vec } from './facets';
import { box, cone, cylinder } from './geometry';

/** 人物的零件：头、发型、帽饰与随身物。造型都是自己定的；每件只用一两个整块，靠轮廓认人 */
export interface Tones { skin: string; hair: string; coat: string; inner: string; sleeve: string; pants: string; cape: string; torso: readonly Ring[] }

/** 头的原点在两眼之间 */
export const HEAD_Y = 1.64;
const GOLD = '#e3b34f';
const DARK = '#2f2b3a';
const PAPER = '#fbf4e4';
const LEATHER = '#8a5f45';
const STEEL = '#a9b6c4';
const up = ([x, y, z]: Vec): Vec => [x, HEAD_Y + y, z];
/** 以头为原点的一块 */
const block = (rings: readonly Ring[], color: string, chamfer?: number): Part => loft(rings.map(([y, w, d, z = 0, x = 0]) => [HEAD_Y + y, w, d, z, x] as const), color, chamfer);
const spike = (from: Vec, to: Vec, width: number, color: string, shape?: Parameters<typeof shard>[4]) => shard(up(from), up(to), width, color, shape);
const darker = (hex: string, k: number): string => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;

// ---------- 头 ----------
/** 神情：brow 为眉梢的倾斜，正数坚定，负数舒展；smile 为嘴角上扬的程度 */
export interface Mood { brow: number; smile: number }
/** 长而直的楔形鼻梁：两块侧面加一块底面 */
const nose = (skin: string): Part => {
  const [top, left, right, tip] = ([[0, 0.04, 0.142], [-0.026, -0.062, 0.144], [0.026, -0.062, 0.144], [0, -0.056, 0.182]] as Vec[]).map((v) => new THREE.Vector3(...up(v))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  return meshOf([top, left, tip, top, tip, right, left, right, tip], skin);
};
const flat = (points: readonly Vec[], color: string): Part => panel(points.map(up), color);
/** 整张脸只有一块正面、两块颊面和一个下巴 */
export const head = ({ skin, hair }: Tones, { brow, smile }: Mood): Part[] => {
  // 温和的眉平平地抬高，坚定的眉向内压低
  const [tilt, y] = [Math.max(0, brow) * 0.01, 0.04 + Math.max(0, -brow) * 0.012];
  return [
  block([[-0.185, 0.078, 0.078, 0.056], [-0.085, 0.132, 0.138, 0.008], [0.088, 0.132, 0.14, 0.002]], skin), nose(skin),
  flat([[-0.034, -0.108 + smile * 0.012, 0.15], [0, -0.108, 0.151], [0.034, -0.108 + smile * 0.012, 0.15], [0, -0.121, 0.15]], darker(skin, 0.55)),
  ...mirror((s) => [
    flat([[s * 0.042, -0.014, 0.1495], [s * 0.072, -0.014, 0.1495], [s * 0.072, 0.014, 0.149], [s * 0.042, 0.014, 0.149]], DARK),
    flat([[s * 0.03, y - tilt, 0.149], [s * 0.09, y + tilt, 0.149], [s * 0.09, y + 0.014 + tilt, 0.148], [s * 0.03, y + 0.014 - tilt, 0.148]], darker(hair, 0.72)),
  ]),
  ];
};

// ---------- 发型 ----------
type Hair = (color: string) => Part[];
/** 头顶的一块；戴着盖住头顶的帽子时不画 */
export const crown = (c: string): Part => block([[0.08, 0.151, 0.158, -0.006], [0.2, 0.124, 0.128, -0.014]], c);
const nape = (c: string, y = -0.1): Part => block([[y, 0.134, 0.068, -0.078], [0.086, 0.151, 0.09, -0.072]], c);
const sides = (c: string, y: number, z: number, depth: number): Part[] => mirror((s) => [block([[y, 0.022, depth, z, s * 0.144], [0.1, 0.022, depth, z, s * 0.14]], c, 0)]);

/** 头顶之外的部分：脑后一块，再加一处能认出来的形状 */
export const HAIR = {
  sleek: (c) => [nape(c)],
  short: (c) => [nape(c, -0.05), block([[0.12, 0.142, 0.15, -0.006, 0.008], [0.235, 0.1, 0.105, -0.01, 0.03]], c)],
  swept: (c) => [nape(c, -0.06), block([[0.14, 0.13, 0.09, 0.05], [0.3, 0.1, 0.06, 0.085, 0.025]], c)],
  messy: (c) => [nape(c, -0.06), ...([[-0.07, 0.04, -0.18, 0.31], [0.0, -0.02, 0.0, 0.38], [0.07, 0.04, 0.18, 0.31]] as const).map(([x, z, tx, ty]) => spike([x, 0.15, z], [tx, ty, z - 0.03], 0.1, c, { belly: 0.2, root: 0.9, thick: 0.8 }))],
  bob: (c) => [nape(c, -0.17), ...sides(c, -0.17, -0.015, 0.08)],
  long: (c) => [block([[-0.36, 0.12, 0.034, -0.142], [0.086, 0.151, 0.09, -0.072]], c), ...sides(c, -0.2, 0.0, 0.06)],
  bun: (c) => [nape(c), block([[0.19, 0.05, 0.05, -0.05], [0.26, 0.085, 0.085, -0.055], [0.33, 0.045, 0.045, -0.055]], c)],
  curls: (c) => [block([[0.075, 0.175, 0.165, -0.014], [0.17, 0.215, 0.2, -0.026], [0.31, 0.13, 0.125, -0.026]], c), block([[-0.12, 0.15, 0.07, -0.1], [0.1, 0.2, 0.115, -0.09]], c)],
  tail: (c) => [nape(c, -0.05), spike([0, 0.13, -0.14], [0, -0.38, -0.27], 0.1, c, { belly: 0.3, thick: 0.6 })],
} satisfies Record<string, Hair>;
export type HairStyle = keyof typeof HAIR;

// ---------- 帽饰 ----------
const band = (y: number, h: number, color: string): Part => block([[y, 0.158, 0.162, -0.006], [y + h, 0.156, 0.16, -0.008]], color);
export const circlet = (): Part[] => [band(0.085, 0.032, GOLD), flat([[-0.045, 0.117, 0.153], [0.045, 0.117, 0.153], [0, 0.18, 0.156]], GOLD)];
export const goggles = (lens: string): Part[] => [band(0.092, 0.04, LEATHER), ...mirror((s) => [box(0.084, 0.062, 0.04, lens, { at: up([s * 0.056, 0.114, 0.158]) })])];
/** 两个方框加一根横梁 */
export const glasses = (): Part[] => [
  ...mirror((s) => [...[0.03, -0.034].map((y) => box(0.068, 0.01, 0.01, DARK, { at: up([s * 0.057, y, 0.162]) })), ...[0.023, 0.091].map((x) => box(0.01, 0.074, 0.01, DARK, { at: up([s * x, -0.002, 0.162]) }))]),
  box(0.04, 0.01, 0.01, DARK, { at: up([0, 0.016, 0.164]) }),
];
export const flowers = (): Part[] => ([['#f2a9bb', 0.05, 0.062], ['#ffffff', 0.125, 0.046]] as const).map(([c, x, r], i) => gem(r, c, up([x, 0.128, 0.14 - i * 0.055])));
export const hood = ({ cape }: Tones): Part[] => [
  block([[0.09, 0.172, 0.17, -0.022], [0.25, 0.11, 0.12, -0.05]], cape), block([[-0.22, 0.15, 0.07, -0.1], [0.095, 0.172, 0.11, -0.082]], cape), ...sides(cape, -0.22, 0.02, 0.105),
];
export const beret = (color: string): Part[] => [block([[0.1, 0.155, 0.158, -0.006], [0.17, 0.215, 0.2, -0.02, 0.04], [0.215, 0.13, 0.12, -0.03, 0.05]], color)];
export const cap = (color: string): Part[] => [block([[0.085, 0.157, 0.161, -0.006], [0.15, 0.16, 0.162, -0.006], [0.225, 0.2, 0.185, 0]], color), block([[0.075, 0.115, 0.05, 0.19], [0.092, 0.115, 0.055, 0.185]], DARK), box(0.05, 0.05, 0.012, GOLD, { at: up([0, 0.155, 0.166]), rot: [0.2, 0, Math.PI / 4] })];
export const plumeHat = (color: string): Part[] => [block([[0.1, 0.27, 0.26, -0.01], [0.122, 0.27, 0.26, -0.01]], color), block([[0.12, 0.15, 0.15, -0.012], [0.27, 0.11, 0.11, -0.02]], color), spike([0.13, 0.15, 0], [0.24, 0.43, -0.2], 0.07, PAPER, { belly: 0.6, thick: 0.25 })];
export const headband = (color: string): Part[] => [band(0.085, 0.045, color), spike([0.02, 0.1, -0.15], [0.12, -0.1, -0.36], 0.05, color, { thick: 0.3 })];
export const bow = (color: string): Part[] => [...mirror((s) => [panel([up([0, 0.24, 0.05]), up([s * 0.15, 0.31, 0.03]), up([s * 0.15, 0.17, 0.03])], color, { isDouble: true })]), box(0.045, 0.055, 0.04, darker(color, 0.85), { at: up([0, 0.24, 0.05]) })];
export const strawHat = (): Part[] => [
  block([[0.095, 0.295, 0.285, -0.01], [0.104, 0.292, 0.282, -0.01]], '#b99c62'),
  block([[0.104, 0.295, 0.285, -0.01], [0.124, 0.292, 0.282, -0.01]], '#ead396'),
  band(0.124, 0.026, '#b8503c'),
  block([[0.145, 0.155, 0.155, -0.012], [0.235, 0.115, 0.115, -0.015]], '#e6cc8e'),
];

// ---------- 衣上与背后 ----------
export const tie = (color: string, { torso }: Tones): Part[] => [strip([[1.39, -0.016, 0.016], [1.15, -0.03, 0.03], [1.1, -0.004, 0.004]], torso, color, 0.014)];
export const apron = (color: string, { torso }: Tones): Part[] => [strip([[1.26, -0.08, 0.08], [1.06, -0.075, 0.075], [0.58, -0.13, 0.13]], torso, color, 0.012)];
export const scarf = (color: string): Part[] => [loft([[1.36, 0.125, 0.12, 0.01], [1.46, 0.1, 0.1, 0.01]], color)];
export const satchel = (color: string): Part[] => [loft([[0.76, 0.05, 0.1, 0, 0.23], [0.95, 0.05, 0.1, 0, 0.23]], color, 0)];
export const backpack = (color: string): Part[] => [loft([[0.98, 0.14, 0.085, -0.2], [1.33, 0.125, 0.075, -0.19]], color)];
export const belt = (color: string): Part[] => [loft([[1.01, 0.142, 0.112], [1.07, 0.14, 0.11]], color), box(0.06, 0.05, 0.014, GOLD, { at: [0, 1.04, 0.114] })];

// ---------- 手里拿的：坐标以手心为原点 ----------
export const HELD = {
  flask: (glow: string) => [cone(0.08, 0.15, 6, glow, { at: [0, 0.03, 0.05] }), cylinder(0.022, 0.022, 0.09, 6, PAPER, { at: [0, 0.12, 0.05] })],
  spark: (glow: string) => [gem(0.065, glow, [0, 0.08, 0.06], [0.8, 1.3, 0.8])],
  staff: (glow: string) => [cylinder(0.014, 0.018, 1.5, 5, LEATHER, { at: [0, 0.2, 0.03] }), gem(0.07, glow, [0, 1.03, 0.03], [0.8, 1.4, 0.8])],
  pennant: (color: string) => [cylinder(0.011, 0.013, 1, 5, PAPER, { at: [0, 0.27, 0.03] }), panel([[0.008, 0.76, 0.03], [0.008, 0.52, 0.03], [0.36, 0.64, -0.02]], color, { isDouble: true })],
  book: (color: string) => [box(0.052, 0.2, 0.15, color, { at: [0, 0.02, 0.07] }), box(0.036, 0.184, 0.154, PAPER, { at: [0, 0.02, 0.077] })],
  lantern: (glow: string) => [gem(0.07, glow, [0, -0.12, 0.03], [0.85, 1.15, 0.85]), cone(0.07, 0.055, 6, GOLD, { at: [0, -0.03, 0.03] })],
  basket: (color: string) => [cylinder(0.11, 0.075, 0.12, 6, '#c99d68', { at: [0, -0.11, 0.03] }), gem(0.075, color, [0, -0.045, 0.03])],
  hammer: () => [cylinder(0.014, 0.016, 0.3, 6, LEATHER, { at: [0, 0.02, 0.08], rot: [1, 0, 0] }), box(0.06, 0.07, 0.17, STEEL, { at: [0, 0.105, 0.205], rot: [1 - Math.PI / 2, 0, 0] })],
  brush: (color: string) => [cylinder(0.009, 0.013, 0.27, 5, '#d8b483', { at: [0, 0.03, 0.06], rot: [0.8, 0, 0] }), shard([0, 0.12, 0.15], [0, 0.19, 0.225], 0.024, color)],
} satisfies Record<string, (color: string) => Part[]>;
export type HeldKind = keyof typeof HELD;
