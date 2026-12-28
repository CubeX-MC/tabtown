import * as THREE from 'three';
import { NOTE_SCALE } from '../app/noteBox';
import type { ChunkKey } from '../types/protocol';
import { CHUNK_SIZE, parseChunkKey, TOWN_SEED } from '../types/world';
import { blob, box, cone, cylinder, disc, gable, mergeParts, paint } from './geometry';
import { layoutOf, PLOT_SIZE, ROAD_HALF_WIDTH, type LayoutItem, type PlotCorner } from './layout';
import { BULBS, buildPrefab } from './prefabs';
import { hashSeed, mulberry32 } from './random';

const TRUNK = '#8a5f3e';
const DOOR = '#6b4630';
const GLASS = '#ffd98a';
const ROAD = '#dcc9a3';
const STONE = '#cfc3ad';
const STONE_DARK = '#b5a890';
const PLOT_FRAME = '#a8683f';
const GRASS = ['#8fb36a', '#96b86c', '#88ab66'] as const;
const GROUND_TILES = 16;

interface Parts {
  solid: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
  /** 会随风摆动的部分 */
  foliage?: THREE.BufferGeometry[];
}

const house = ({ size: [w, h, d], color, accent }: LayoutItem): Parts => {
  const front = d / 2 + 0.03;
  const windows = [-1, 1].map((s) => ({ at: [s * w * 0.3, h * 0.55, front] as const }));
  return {
    solid: [
      box(w, h, d, color, { at: [0, h / 2, 0] }),
      box(w + 0.2, 0.35, d + 0.2, STONE_DARK, { at: [0, 0.17, 0] }),
      gable(w + 0.9, d * 0.42, d + 1.1, accent, { at: [0, h, 0] }),
      box(0.7, d * 0.36, 0.7, '#a58a73', { at: [w * 0.28, h + d * 0.28, -d * 0.18] }),
      box(1.15, 2, 0.1, DOOR, { at: [0, 1.1, front] }),
      box(1.7, 0.15, 0.8, STONE, { at: [0, 0.08, d / 2 + 0.4] }),
      ...windows.map(({ at }) => box(1.25, 0.12, 0.22, accent, { at: [at[0], at[1] - 0.6, at[2]] })),
    ],
    glow: windows.map(({ at }) => box(1, 1.05, 0.08, GLASS, { at })),
  };
};

const library = ({ size: [w, h, d], color, accent }: LayoutItem): Parts => {
  const front = d / 2;
  const columns = [-4.2, -2.1, 2.1, 4.2];
  return {
    solid: [
      box(w, h, d, color, { at: [0, h / 2, 0] }),
      box(w + 1, 0.4, d + 3, STONE, { at: [0, 0.2, 0.8] }),
      gable(w + 1.2, 2.6, d + 3, accent, { at: [0, h, 0.6] }),
      ...columns.map((x) => cylinder(0.28, 0.34, h - 0.4, 8, '#f7f0e2', { at: [x, h / 2 + 0.2, front + 1.5] })),
      box(w + 0.6, 0.5, 1.2, '#f7f0e2', { at: [0, h - 0.1, front + 1.4] }),
      box(2.2, 3.2, 0.1, DOOR, { at: [0, 1.9, front + 0.04] }),
      // 山墙上的“翻开的书”
      box(1.2, 0.9, 0.12, '#f7f0e2', { at: [-0.62, h + 1.1, front + 1.75], rot: [0, 0.25, 0] }),
      box(1.2, 0.9, 0.12, '#f7f0e2', { at: [0.62, h + 1.1, front + 1.75], rot: [0, -0.25, 0] }),
    ],
    glow: [-3.6, 3.6].map((x) => box(1.7, 2.6, 0.08, GLASS, { at: [x, 2.9, front + 0.04] })),
  };
};

const fountain = (): Parts => ({
  solid: [
    cylinder(3.5, 3.7, 0.65, 12, STONE_DARK, { at: [0, 0.32, 0] }),
    cylinder(3.1, 3.1, 0.1, 12, '#6fb7c4', { at: [0, 0.64, 0] }),
    cylinder(0.45, 0.65, 1.9, 8, STONE, { at: [0, 1.1, 0] }),
    cylinder(1.5, 0.6, 0.4, 10, STONE, { at: [0, 2.1, 0] }),
    cylinder(1.3, 1.3, 0.06, 10, '#8ccad4', { at: [0, 2.31, 0] }),
    cylinder(0.18, 0.28, 0.7, 6, STONE_DARK, { at: [0, 2.6, 0] }),
  ],
  glow: [],
});

const board = ({ color, accent }: LayoutItem): Parts => ({
  solid: [
    box(0.18, 2.6, 0.18, color, { at: [-1.4, 1.3, 0] }),
    box(0.18, 2.6, 0.18, color, { at: [1.4, 1.3, 0] }),
    box(2.7, 1.5, 0.12, accent, { at: [0, 1.65, 0] }),
    gable(3.4, 0.5, 0.9, '#c8553d', { at: [0, 2.55, 0] }),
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
    box(2, 0.2, 0.2, color, { at: [0, 3.5, 0] }),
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
    box(1.7, 0.42, 0.08, '#f7f0e2', { at: [0, 2.18, 0.62] }),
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
    // 两根斜撑托起音条排，朝广场一侧（+z）倾斜
    ...[-0.85, 0.85].map((x) => box(0.1, 0.55, 0.1, '#6b4630', { at: [x, 1.42, -0.32], rot: [0.5, 0, 0] })),
    ...NOTE_SCALE.map((note, i) => box(0.19, 0.06, 0.95 - i * 0.07, note.color, {
      at: [-0.8 + i * 0.23, 1.52 + i * 0.035, 0.05], rot: [-0.18, 0, 0],
    })),
    // 摇柄：轴 + 曲臂 + 木把手
    cylinder(0.05, 0.05, 0.35, 6, '#3f4a4a', { at: [1.08, 0.72, 0], rot: [0, 0, Math.PI / 2] }),
    box(0.07, 0.42, 0.07, '#3f4a4a', { at: [1.24, 0.55, 0] }),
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
    return box(0.75, 0.6, 0.7, i % 2 ? color : '#a39b8f', {
      at: [Math.cos(a) * 1.7, 1.5 + Math.sin(a) * 1.7, 0],
      rot: [0, 0, a + Math.PI / 2],
    });
  });
  return {
    solid: [
      ...stones,
      ...[-1, 1].map((s) => box(0.7, 1.5, 0.7, color, { at: [s * 1.7, 0.75, 0] })),
      box(4.6, 0.2, 1.6, STONE_DARK, { at: [0, 0.1, 0] }),
    ],
    glow: [
      paint(new THREE.CircleGeometry(1.4, 14), accent, { at: [0, 1.5, 0] }),
      paint(new THREE.CircleGeometry(1.4, 14), accent, { at: [0, 1.5, 0], rot: [0, Math.PI, 0] }),
    ],
  };
};

const tree = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.16 * s, 0.28 * s, 1.7 * s, 5, TRUNK, { at: [0, 0.85 * s, 0] }),
  ],
  foliage: [
    blob(1.35 * s, color, { at: [0, 2.6 * s, 0], scale: [1, 1.1, 1] }),
    blob(0.9 * s, color, { at: [0.75 * s, 3.2 * s, 0.25 * s] }),
    blob(0.8 * s, color, { at: [-0.65 * s, 2.3 * s, -0.4 * s] }),
  ],
  glow: [],
});

const pine = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.14 * s, 0.22 * s, 1 * s, 5, TRUNK, { at: [0, 0.5 * s, 0] }),
  ],
  foliage: [
    ...[[1.4, 1.7, 1.6], [1.1, 1.5, 2.6], [0.75, 1.3, 3.5]].map(([r, h, y]) =>
      cone(r! * s, h! * s, 7, color, { at: [0, y! * s, 0] })),
  ],
  glow: [],
});

const flowers = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [],
  foliage: Array.from({ length: 5 }, (_, i) => {
    const a = i * 2.4;
    const r = 0.16 + i * 0.09;
    return [
      cylinder(0.02, 0.02, 0.3 * s, 3, '#6d9a4f', { at: [Math.cos(a) * r, 0.15 * s, Math.sin(a) * r] }),
      blob(0.1 * s, color, { at: [Math.cos(a) * r, 0.34 * s, Math.sin(a) * r] }),
    ];
  }).flat(),
  glow: [],
});

const fence = ({ size: [length], color }: LayoutItem): Parts => ({
  solid: [
    ...[0.45, 0.85].map((y) => box(length, 0.1, 0.07, color, { at: [0, y, 0] })),
    ...Array.from({ length: Math.round(length / 1.75) + 1 }, (_, i, ) =>
      box(0.14, 1.1, 0.14, color, { at: [-length / 2 + (i * length) / Math.round(length / 1.75), 0.55, 0] })),
  ],
  glow: [],
});

const buildItem = (item: LayoutItem): Parts => {
  const s = item.size[0];
  switch (item.kind) {
    case 'house': return house(item);
    case 'library': return library(item);
    case 'fountain': return fountain();
    case 'board': return board(item);
    case 'bell': return bellTower(item);
    case 'stall': return stall(item);
    case 'notebox': return noteBox(item);
    case 'portal': return portal(item);
    case 'tree': return tree(item);
    case 'pine': return pine(item);
    case 'flowers': return flowers(item);
    case 'fence': return fence(item);
    case 'bush': return { solid: [], foliage: [blob(0.7 * s, item.color, { at: [0, 0.4 * s, 0], scale: [1.2, 0.85, 1] })], glow: [] };
    case 'rock': return { solid: [blob(0.8 * s, item.color, { at: [0, 0.3 * s, 0], scale: [1.1, 0.7, 0.9] })], glow: [] };
    case 'lamp': return {
      solid: [buildPrefab('lamp', '#3f4a4a')],
      glow: [blob(BULBS.lamp!.radius, GLASS, { at: [0, BULBS.lamp!.y, 0] })],
    };
  }
};

const place = (geometry: THREE.BufferGeometry, item: LayoutItem) =>
  geometry.rotateY(item.rotY).translate(item.x, 0, item.z);

const ground = (key: ChunkKey): THREE.BufferGeometry => {
  const [cx, cz] = parseChunkKey(key);
  const rng = mulberry32(hashSeed(TOWN_SEED, cx, cz, 7));
  const plane = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, GROUND_TILES, GROUND_TILES);
  const geometry = paint(plane, GRASS[0], { rot: [-Math.PI / 2, 0, 0] });
  const color = new THREE.Color();
  const attribute = geometry.getAttribute('color');
  for (let face = 0; face < attribute.count; face += 3) {
    color.set(GRASS[Math.floor(rng() * GRASS.length)]!);
    for (let v = 0; v < 3; v += 1) attribute.setXYZ(face + v, color.r, color.g, color.b);
  }
  return geometry;
};

const paving = (plazaRadius: number): THREE.BufferGeometry[] => [
  box(ROAD_HALF_WIDTH * 2, 0.04, CHUNK_SIZE, ROAD, { at: [0, 0.01, 0] }),
  box(CHUNK_SIZE, 0.04, ROAD_HALF_WIDTH * 2, ROAD, { at: [0, 0.012, 0] }),
  disc(plazaRadius, 28, STONE_DARK, 0.04),
  disc(plazaRadius - 0.5, 28, STONE, 0.05),
  disc(plazaRadius * 0.62, 24, '#d8cdb8', 0.06),
];

/** 方块地块四周的矮木框 */
const plotFrame = ({ x, z }: PlotCorner): THREE.BufferGeometry[] => {
  const half = PLOT_SIZE / 2;
  return [
    ...[z, z + PLOT_SIZE].map((edge) => box(PLOT_SIZE + 0.18, 0.14, 0.18, PLOT_FRAME, { at: [x + half, 0.07, edge] })),
    ...[x, x + PLOT_SIZE].map((edge) => box(0.18, 0.14, PLOT_SIZE + 0.18, PLOT_FRAME, { at: [edge, 0.07, z + half] })),
  ];
};

/** 某区块的全部静态几何：solid 走光照材质，glow 走夜间发光材质 */
export const buildChunkGeometry = (key: ChunkKey) => {
  const { items, plazaRadius, plot } = layoutOf(key);
  const built = items.map((item) => ({ item, parts: buildItem(item) }));
  return {
    solid: mergeParts([
      ground(key),
      ...paving(plazaRadius),
      ...plotFrame(plot),
      ...built.flatMap(({ item, parts }) => parts.solid.map((g) => place(g, item))),
    ]),
    foliage: mergeParts(built.flatMap(({ item, parts }) => (parts.foliage ?? []).map((g) => place(g, item)))),
    glow: mergeParts(built.flatMap(({ item, parts }) => parts.glow.map((g) => place(g, item)))),
  };
};
