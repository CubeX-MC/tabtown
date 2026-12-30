import * as THREE from 'three';
import { NOTE_SCALE } from '../app/noteBox';
import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, chunkCenter } from '../types/world';
import { blend, blendRgb, sharesAt } from './biomes';
import { house, library, type Parts } from './buildings';
import { FLORA } from './flora';
import { blob, box, cone, cylinder, gable, ground, halo, mergeParts, paint } from './geometry';
import { layoutOf, PLOT_SIZE, type LayoutItem, type PlotCorner } from './layout';
import { BULBS, buildPrefab } from './prefabs';
import { heightAt, RELIEF_CELLS, reliefOf } from './relief';
import { wonder } from './wonders';

const GLASS = '#ffe2ab';
const STONE = '#cfc3ad';
const STONE_DARK = '#b5a890';

const BRASS = '#dca653';
const JADE = '#347975';
const IVORY = '#f2dfbb';

const fountain = (): Parts => ({
  solid: [
    cylinder(3.56, 3.7, 0.18, 24, STONE_DARK, { at: [0, 0.09, 0] }),
    cylinder(3.42, 3.5, 0.43, 24, JADE, { at: [0, 0.385, 0] }),
    cylinder(3.58, 3.42, 0.14, 24, STONE, { at: [0, 0.63, 0] }),
    ...Array.from({ length: 24 }, (_, i) => {
      const a = (i + 0.5) * Math.PI / 12;
      return box(0.86, 0.13, 0.48, i % 2 ? IVORY : '#e6d1ae', {
        at: [3.34 * Math.sin(a), 0.745, 3.34 * Math.cos(a)], rot: [0, a, 0],
      });
    }),
    cylinder(0.62, 0.86, 0.32, 12, STONE, { at: [0, 0.86, 0] }),
    cylinder(0.39, 0.55, 0.88, 12, JADE, { at: [0, 1.44, 0] }),
    cylinder(0.58, 0.46, 0.13, 12, BRASS, { at: [0, 1.8, 0] }),
    cylinder(1.46, 0.55, 0.4, 16, STONE, { at: [0, 2.04, 0] }),
    cylinder(1.52, 1.46, 0.1, 16, BRASS, { at: [0, 2.29, 0] }),
    cylinder(0.18, 0.36, 0.55, 8, JADE, { at: [0, 2.62, 0] }),
    cylinder(0.27, 0.18, 0.12, 8, BRASS, { at: [0, 2.92, 0] }),
  ],
  glow: [],
});

const board = ({ color, accent }: LayoutItem): Parts => ({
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

/** 共鸣钟楼的木架；钟体会摆动，由 ResonanceBell 单独绘制 */
const bellTower = ({ color, accent }: LayoutItem): Parts => ({
  solid: [
    cylinder(1.5, 1.7, 0.35, 8, STONE_DARK, { at: [0, 0.17, 0] }),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.2, 3.4, 0.2, color, { at: [x * 0.85, 1.95, z * 0.85], rot: [z * 0.05, 0, -x * 0.05] }))),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) =>
      box(0.44, 0.46, 0.44, STONE, { at: [x * 0.92, 0.54, z * 0.92] }))),
    box(2.4, 0.18, 2.4, color, { at: [0, 3.49, 0] }),
    box(2.54, 0.09, 2.54, BRASS, { at: [0, 3.61, 0] }),
    cone(1.75, 1.1, 4, accent, { at: [0, 4.2, 0], rot: [0, Math.PI / 4, 0] }),
    blob(0.16, '#d9a441', { at: [0, 4.85, 0] }),
  ],
  glow: [],
});

/** 图灵摊位：条纹棚、柜台，台面上两张牌——一张真人、一张 AI，猜哪张是哪张 */
const stall = ({ color, accent }: LayoutItem): Parts => ({
  solid: [
    box(2.6, 0.12, 1.4, STONE_DARK, { at: [0, 0.06, 0.2] }),
    box(2.2, 0.95, 0.8, color, { at: [0, 0.48, 0] }),
    box(2.4, 0.09, 1, '#f0dfc0', { at: [0, 1, 0] }),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.14, 2.5, 0.14, color, { at: [x * 1.25, 1.25, z * 0.55] }))),
    // 条纹棚顶：五条斜板交替两色，朝广场一侧（+z）倾斜
    ...[-2, -1, 0, 1, 2].map((i) => box(0.62, 0.07, 1.9, i % 2 ? '#f0dfc0' : accent, {
      at: [i * 0.62, 2.62, 0], rot: [0.32, 0, 0],
    })),
    ...[-2, -1, 0, 1, 2].map((i) => cylinder(0.31, 0.31, 0.07, 12, i % 2 ? '#f0dfc0' : accent, {
      at: [i * 0.62, 2.29, 0.88], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.65],
    })),
    ...[-1, 1].map((s) => box(0.86, 0.55, 0.05, accent, { at: [s * 0.52, 0.55, 0.41] })),
    box(0.25, 0.25, 0.08, BRASS, { at: [0, 0.56, 0.47], rot: [0, 0, Math.PI / 4] }),
    cylinder(0.025, 0.025, 0.46, 6, color, { at: [0, 2.34, 0.3] }),
    // 台面两张立牌：暖白与青绿，分别对应真人与 AI（不写字，靠猜）
    box(0.44, 0.58, 0.04, '#ffffff', { at: [-0.5, 1.34, 0.18], rot: [-0.12, 0.15, 0] }),
    box(0.44, 0.58, 0.04, '#a9cfc4', { at: [0.5, 1.34, 0.18], rot: [-0.12, -0.15, 0] }),
    ...[-0.7, 0.7].map((x) => cylinder(0.3, 0.34, 0.5, 8, STONE, { at: [x, 0.25, 1.15] })),
  ],
  glow: [blob(0.13, GLASS, { at: [0, 2.05, 0.3] })],
});

/** 音符盒：木箱共鸣腔上斜排八根彩色音条（低音长、高音短，颜色与界面音垫一致），侧面一只摇柄 */
const noteBox = ({ color, accent }: LayoutItem): Parts => ({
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
    ...NOTE_SCALE.map((note, i) => box(0.19, 0.06, 0.95 - i * 0.07, note.color, {
      at: [-0.8 + i * 0.23, 1.52 + i * 0.035, 0.05], rot: [-0.18, 0, 0],
    })),
    // 摇柄：轴 + 曲臂 + 木把手
    cylinder(0.05, 0.05, 0.35, 6, '#6d7683', { at: [1.08, 0.72, 0], rot: [0, 0, Math.PI / 2] }),
    box(0.07, 0.42, 0.07, '#6d7683', { at: [1.24, 0.55, 0] }),
    cylinder(0.06, 0.06, 0.3, 6, accent, { at: [1.38, 0.36, 0], rot: [0, 0, Math.PI / 2] }),
    ...[-0.7, 0.7].map((x) => cylinder(0.3, 0.34, 0.5, 8, STONE, { at: [x, 0.25, 1.15] })),
  ],
  glow: NOTE_SCALE.map((note, i) => blob(0.055, note.color, {
    at: [-0.8 + i * 0.23, 1.62 + i * 0.035, 0.42 - i * 0.03],
  })),
});

const portal = ({ color, accent }: LayoutItem): Parts => {
  const stones = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * Math.PI;
    return box(0.75, 0.6, 0.7, i % 2 ? color : '#cdc6ba', {
      at: [Math.cos(a) * 1.7, 1.5 + Math.sin(a) * 1.7, 0],
      rot: [0, 0, a + Math.PI / 2],
    });
  });
  return {
    solid: [
      ...stones,
      ...[-1, 1].flatMap((s) => [
        box(0.7, 1.5, 0.7, color, { at: [s * 1.7, 0.75, 0] }),
        box(0.94, 0.34, 0.94, STONE, { at: [s * 1.7, 0.36, 0] }),
        box(0.82, 0.11, 0.82, BRASS, { at: [s * 1.7, 1.18, 0] }),
        paint(new THREE.RingGeometry(1.19, 1.23, 32), IVORY, {
          at: [0, 1.5, s * 0.025], rot: [0, s < 0 ? Math.PI : 0, 0],
        }),
      ]),
      box(0.54, 0.54, 0.8, BRASS, { at: [0, 3.2, 0], rot: [0, 0, Math.PI / 4] }),
      box(0.33, 0.33, 0.85, JADE, { at: [0, 3.2, 0], rot: [0, 0, Math.PI / 4] }),
      box(4.6, 0.2, 1.6, STONE_DARK, { at: [0, 0.1, 0] }),
    ],
    glow: [
      halo(1.4, accent, { at: [0, 1.5, 0] }),
      halo(1.4, accent, { at: [0, 1.5, 0], rot: [0, Math.PI, 0] }),
    ],
  };
};

const fence = ({ size: [length], color }: LayoutItem): Parts => ({
  solid: [
    ...[0.45, 0.85].map((y) => box(length, 0.1, 0.07, color, { at: [0, y, 0] })),
    ...Array.from({ length: Math.round(length / 1.75) + 1 }, (_, i, ) =>
      box(0.14, 1.1, 0.14, color, { at: [-length / 2 + (i * length) / Math.round(length / 1.75), 0.55, 0] })),
  ],
  glow: [],
});

const lamp = (): Parts => ({ solid: [buildPrefab('lamp', '#6d7683')], glow: [blob(BULBS.lamp!.radius, GLASS, { at: [0, BULBS.lamp!.y, 0] })] });
const BUILDERS: Partial<Record<LayoutItem['kind'], (item: LayoutItem) => Parts>> = {
  ...FLORA, house, library, fountain, board, bell: bellTower, stall, notebox: noteBox, portal, fence, lamp, wonder,
};
const buildItem = (item: LayoutItem): Parts => BUILDERS[item.kind]!(item);

const toWorld = (key: ChunkKey) => {
  const center = chunkCenter(key);
  return { height: (x: number, z: number) => heightAt(center.x + x, center.z + z) };
};
/** 长条形的篱笆两端随地势走，其余整件抬到所在地面 */
const place = (geometry: THREE.BufferGeometry, item: LayoutItem, height: (x: number, z: number) => number) =>
  geometry.rotateY(item.rotY).translate(item.x, item.kind === 'wonder' ? 0 : height(item.x, item.z), item.z);

/** 地面网格：高度与群落颜色都在这里定好，石板与草的纹理由着色器画 */
const groundMesh = (key: ChunkKey, plazaRadius: number): THREE.BufferGeometry => {
  const geometry = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, RELIEF_CELLS, RELIEF_CELLS).rotateX(-Math.PI / 2);
  const center = chunkCenter(key);
  const heights = reliefOf(key);
  const at = geometry.getAttribute('position');
  const [low, high, stone] = [0, 1, 2].map(() => new Float32Array(at.count * 3));
  const surface = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i += 1) {
    const [x, z] = [at.getX(i) + center.x, at.getZ(i) + center.z];
    const shares = sharesAt(x, z);
    at.setY(i, heights[i]!);
    low!.set(blendRgb(shares, (b) => b.low), i * 3);
    high!.set(blendRgb(shares, (b) => b.high), i * 3);
    stone!.set(blendRgb(shares, (b) => b.stone), i * 3);
    surface.set([plazaRadius, blend(shares, (b) => b.sand), blend(shares, (b) => b.snow)], i * 3);
  }
  Object.entries({ low, high, stone, surface }).forEach(([name, data]) => geometry.setAttribute(name, new THREE.BufferAttribute(data!, 3)));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
};

/** 方块/农园地块四周的低矮原木围边：带斜切感木梁、转角与分段短桩和垫脚石 */
const plotFrame = ({ x, z }: PlotCorner): THREE.BufferGeometry[] => {
  const half = PLOT_SIZE / 2;
  const postWood = '#7d5636';
  const railWood = '#a87c4e';
  const capWood = '#bd9260';
  const parts: THREE.BufferGeometry[] = [
    ...[z, z + PLOT_SIZE].flatMap((edge) => [
      box(PLOT_SIZE + 0.14, 0.14, 0.15, railWood, { at: [x + half, 0.075, edge] }),
      box(PLOT_SIZE + 0.18, 0.055, 0.19, capWood, { at: [x + half, 0.16, edge] }),
    ]),
    ...[x, x + PLOT_SIZE].flatMap((edge) => [
      box(0.15, 0.14, PLOT_SIZE + 0.14, railWood, { at: [edge, 0.075, z + half] }),
      box(0.19, 0.055, PLOT_SIZE + 0.18, capWood, { at: [edge, 0.16, z + half] }),
    ]),
  ];
  const steps = 4;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const isCorner = i === 0 || i === steps;
    const h = isCorner ? 0.34 : 0.25;
    const w = isCorner ? 0.24 : 0.17;
    const px = x + t * PLOT_SIZE;
    const pz = z + t * PLOT_SIZE;
    parts.push(
      box(w, h, w, postWood, { at: [px, h / 2, z] }),
      box(w, h, w, postWood, { at: [px, h / 2, z + PLOT_SIZE] }),
    );
    if (!isCorner) {
      parts.push(
        box(w, h, w, postWood, { at: [x, h / 2, pz] }),
        box(w, h, w, postWood, { at: [x + PLOT_SIZE, h / 2, pz] }),
      );
    } else {
      parts.push(
        box(0.32, 0.07, 0.32, STONE_DARK, { at: [px, 0.035, z] }),
        box(0.32, 0.07, 0.32, STONE_DARK, { at: [px, 0.035, z + PLOT_SIZE] }),
      );
    }
  }
  return parts;
};

/** 某区块的全部静态几何：solid 走光照材质，glow 走夜间发光材质 */
export const buildChunkGeometry = (key: ChunkKey) => {
  const { items, plazaRadius, plot } = layoutOf(key);
  const { height } = toWorld(key);
  const unified = new Set(['house', 'library', 'lamp', 'stall', 'fence', 'fountain', 'board', 'bell', 'notebox', 'portal']);
  const built = items.filter((item) => !unified.has(item.kind)).map((item) => ({ item, parts: buildItem(item) }));
  return {
    ground: groundMesh(key, plazaRadius),
    solid: mergeParts([
      ...plotFrame(plot),
      ...built.flatMap(({ item, parts }) => parts.solid.map((g) => place(ground(g), item, height))),
    ]),
    foliage: mergeParts(built.flatMap(({ item, parts }) => (parts.foliage ?? []).map((g) => place(g, item, height)))),
    glow: mergeParts(built.flatMap(({ item, parts }) => parts.glow.map((g) => place(g, item, height)))),
  };
};
