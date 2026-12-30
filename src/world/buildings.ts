import * as THREE from 'three';
import { mushroomCap } from './flora';
import { box, cone, cylinder, gable, paint } from './geometry';
import type { LayoutItem } from './layout';
import { DOOR_HEIGHT, doorHalf, furnitureSlabs, roomSeats, wallSlabs, WALL_M, type RoomKind, type Slab } from './rooms';

const TIMBER = '#9b7f6b';
const FLOOR = '#c9a783';
const GLASS = '#ffe2ab';
const STONE = '#ded6c8';
const STONE_DARK = '#c8beae';
const CREAM = '#f7f0e2';
const BOOKS = ['#c8553d', '#4f8a8b', '#d9a441', '#6d7fae', '#7fa855'] as const;

export interface Parts {
  solid: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
  /** 会随风摆动的部分 */
  foliage?: THREE.BufferGeometry[];
}

const block = ({ x, z, hx, hz }: Slab, from: number, to: number, color: string) =>
  box(hx * 2, to - from, hz * 2, color, { at: [x, (from + to) / 2, z] });

/** 屋顶随区域而变；都比墙体宽出一圈檐 */
const roofOf = ({ size: [w, h, d], accent, color, roof = 'gable' }: LayoutItem): THREE.BufferGeometry[] => {
  const ridge = (rise: number, tone: string, lift = 0, grow = 0) => gable(w + 0.9 + grow, rise, d + 1.1 + grow, tone, { at: [0, h + lift, 0] });
  const eaves = (rise: number) => {
    const run = (d + 1.1) / 2;
    const slope = Math.atan2(rise, run);
    return [
      box(w + 1.26, 0.18, 0.28, TIMBER, { at: [0, h + rise, 0] }),
      ...[-1, 1].flatMap((s) => [
        box(w + 1.1, 0.2, 0.2, TIMBER, { at: [0, h, s * run] }),
        ...[-1, 1].map((end) => box(0.16, 0.18, Math.hypot(run, rise), CREAM, {
          at: [end * (w / 2 + 0.47), h + rise / 2, s * run / 2], rot: [s * slope, 0, 0],
        })),
        ...[0.33, 0.66].map((t) => box(w + 0.87, 0.09, 0.14, accent, {
          at: [0, h + rise * t, s * run * (1 - t)], rot: [s * slope, 0, 0],
        })),
      ]),
    ];
  };
  switch (roof) {
    case 'snowy': return [ridge(d * 0.5, accent), gable(w + 1.05, d * 0.5 * 0.86, (d + 1.1) * 0.86, '#f2f7fb', { at: [0, h + d * 0.5 * 0.2, 0] })];
    case 'tall': return [ridge(d * 0.62, accent), ...eaves(d * 0.62)];
    case 'thatch': return [ridge(d * 0.56, accent, -0.15, 0.7), ridge(d * 0.4, '#a9834a', -0.3, 1), box(w + 1.7, 0.24, 0.4, '#a9834a', { at: [0, h + d * 0.55 - 0.15, 0] })];
    case 'flat': return [
      box(w, 0.2, d, color, { at: [0, h + 0.1, 0] }),
      ...[-1, 1].flatMap((s) => [box(w + 0.3, 0.55, 0.3, color, { at: [0, h + 0.3, s * (d / 2)] }), box(0.3, 0.55, d, color, { at: [s * (w / 2), h + 0.3, 0] })]),
      ...[-1.6, -0.5, 0.6, 1.7].map((x) => cylinder(0.09, 0.09, 0.8, 6, TIMBER, { at: [x, h - 0.25, d / 2 + 0.2], rot: [Math.PI / 2, 0, 0] })),
      box(w * 0.42, 1.1, d * 0.5, accent, { at: [-w * 0.2, h + 0.75, -d * 0.1] }),
    ];
    case 'dome': return [
      box(w + 0.6, 0.26, d + 0.6, accent, { at: [0, h + 0.1, 0] }),
      paint(new THREE.SphereGeometry(d * 0.5, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2), accent, { at: [0, h + 0.2, 0], scale: [w / d, 0.8, 1] }), cone(0.2, 1.1, 6, '#e6d9a8', { at: [0, h + d * 0.4 + 0.6, 0] }),
    ];
    case 'cap': return mushroomCap(1, accent, 0).map((g) => g.scale(w * 0.78, d * 0.62, d * 0.86).translate(0, h, 0));
    default: return [ridge(d * 0.42, accent), ...eaves(d * 0.42)];
  }
};
const hasChimney = (roof: LayoutItem['roof']) => !roof || roof === 'gable' || roof === 'snowy' || roof === 'tall';

/** 墙体、门楣、墙脚石、转角木柱与屋顶：房子和图书馆共用的骨架 */
const shell = (kind: RoomKind, item: LayoutItem): THREE.BufferGeometry[] => {
  const { size, color } = item;
  const [w, h, d] = size;
  const gap = doorHalf(kind);
  const walls = wallSlabs(kind, size);
  const front = d / 2 - WALL_M / 2;
  return [
    ...walls.map((s) => block(s, 0, h, color)),
    ...walls.map((s) => block({ ...s, hx: s.hx + 0.07, hz: s.hz + 0.07 }, 0, 0.42, STONE_DARK)),
    box(gap * 2, h - DOOR_HEIGHT, WALL_M, color, { at: [0, (h + DOOR_HEIGHT) / 2, front] }),
    // 门框
    ...[-1, 1].map((s) => box(0.18, DOOR_HEIGHT, WALL_M + 0.16, TIMBER, { at: [s * (gap - 0.03), DOOR_HEIGHT / 2, front] })),
    box(gap * 2 + 0.3, 0.2, WALL_M + 0.18, TIMBER, { at: [0, DOOR_HEIGHT, front] }),
    ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.24, h, 0.24, TIMBER, { at: [x * (w / 2 - 0.06), h / 2, z * (d / 2 - 0.06)] }))),
    box(w - WALL_M, 0.06, d - WALL_M, FLOOR, { at: [0, 0.05, 0] }),
    box(gap * 2.4, 0.08, 0.8, STONE, { at: [0, 0.04, d / 2 + 0.4] }),
    ...roofOf(item),
  ];
};

/** 窗玻璃内外各一片，外侧带窗框、窗台 */
const windowsAt = (spots: readonly { x: number; y: number; z: number; side?: boolean }[], w: number, h: number): Parts => ({
  solid: spots.flatMap(({ x, y, z, side }) => {
    const out = side ? Math.sign(x) : 0;
    const along = (len: number, high: number, deep: number, dy: number, da = 0) => (side
      ? box(deep, high, len, TIMBER, { at: [x + out * 0.05, y + dy, z + da] })
      : box(len, high, deep, TIMBER, { at: [x + da, y + dy, z + 0.05] }));
    return [
      along(w + 0.24, 0.12, 0.26, -h / 2 - 0.05),
      along(w + 0.24, 0.1, 0.16, h / 2 + 0.05),
      ...[-1, 0, 1].map((s) => along(0.09, h, 0.12, 0, (s * w) / 2)),
      // Subtle painted wooden shutters flanking each window
      ...[-1, 1].map((s) => (side
        ? box(0.07, h + 0.02, 0.19, '#5e7e72', { at: [x + out * 0.09, y, z + s * (w / 2 + 0.12)] })
        : box(0.19, h + 0.02, 0.07, '#5e7e72', { at: [x + s * (w / 2 + 0.12), y, z + 0.09] }))),
    ];
  }),
  glow: spots.flatMap(({ x, y, z, side }) => {
    const inward = side ? -Math.sign(x) * (WALL_M + 0.04) : -(WALL_M + 0.04);
    return [0, inward].map((shift) => (side
      ? box(0.04, h, w, GLASS, { at: [x + shift, y, z] })
      : box(w, h, 0.04, GLASS, { at: [x, y, z + shift] })));
  }),
});

const shelf = (slab: Slab, height: number): THREE.BufferGeometry[] => {
  const isWide = slab.hx > slab.hz;
  const length = (isWide ? slab.hx : slab.hz) * 2;
  const rows = Math.floor(height / 0.55);
  const books = Math.floor(length / 0.2);
  return [
    block(slab, 0, height, TIMBER),
    ...Array.from({ length: rows }, (_, row) => Array.from({ length: books }, (__, i) => {
      const along = -length / 2 + 0.12 + i * 0.2;
      const high = 0.3 + ((i * 7 + row * 3) % 5) * 0.03;
      const y = 0.18 + row * 0.55 + high / 2;
      const color = BOOKS[(i * 3 + row) % BOOKS.length]!;
      const out = isWide ? slab.hz + 0.02 : -Math.sign(slab.x) * (slab.hx + 0.02);
      return isWide
        ? box(0.15, high, 0.1, color, { at: [slab.x + along, y, slab.z + out] })
        : box(0.1, high, 0.15, color, { at: [slab.x + out, y, slab.z + along] });
    })).flat(),
  ];
};
const stools = (kind: RoomKind, size: LayoutItem['size']) => roomSeats(kind, size).filter((s) => s.y === 0.45)
  .flatMap(({ x, z }) => [cylinder(0.24, 0.24, 0.08, 9, '#c9955f', { at: [x, 0.41, z] }), cylinder(0.07, 0.13, 0.38, 6, TIMBER, { at: [x, 0.19, z] })]);
const table = (slab: Slab) => [
  block({ ...slab, hx: slab.hx + 0.06, hz: slab.hz + 0.06 }, 0.74, 0.82, '#c9955f'),
  ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.09, 0.74, 0.09, TIMBER, { at: [slab.x + x * (slab.hx - 0.06), 0.37, slab.z + z * (slab.hz - 0.06)] }))),
];

export const house = (item: LayoutItem): Parts => {
  const { size, accent } = item;
  const [w, h, d] = size;
  const items = furnitureSlabs('house', size);
  const bed = items.bed!;
  const span = (w / 2 - doorHalf('house')) / 2;
  const front = [-1, 1].map((s) => ({ x: s * (doorHalf('house') + span), y: 1.55, z: d / 2 + 0.03 }));
  const sides = [-1, 1].map((s) => ({ x: s * (w / 2 + 0.03), y: 1.6, z: 0.6, side: true }));
  const panes = windowsAt([...front, ...sides], Math.min(1, span * 1.3), 0.95);
  return {
    solid: [
      ...shell('house', item),
      box(2.42, 0.16, 1.12, accent, { at: [0, DOOR_HEIGHT + 0.27, d / 2 + 0.45], rot: [0.22, 0, 0] }),
      box(2.48, 0.12, 0.12, CREAM, { at: [0, DOOR_HEIGHT + 0.14, d / 2 + 1] }),
      ...[-1, 1].map((s) => box(0.12, 0.15, 0.94, TIMBER, {
        at: [s * (doorHalf('house') + 0.09), DOOR_HEIGHT - 0.14, d / 2 + 0.39], rot: [-0.54, 0, 0],
      })),
      ...panes.solid,
      ...(hasChimney(item.roof) ? [box(0.7, d * 0.5, 0.7, '#a58a73', { at: [w * 0.28, h + d * 0.28, -d * 0.18] }), box(0.86, 0.14, 0.86, STONE_DARK, { at: [w * 0.28, h + d * 0.53, -d * 0.18] })] : []),
      // 窗下花箱
      ...front.flatMap(({ x, y, z }) => [box(1.05, 0.2, 0.26, TIMBER, { at: [x, y - 0.66, z + 0.12] }),
        ...[-0.32, 0, 0.32].map((dx, i) => paint(cone(0.11, 0.2, 5, BOOKS[i]!), BOOKS[i]!, { at: [x + dx, y - 0.48, z + 0.13] }))]),
      // 屋里：床、书架、桌椅、地毯
      block(bed, 0.08, 0.38, TIMBER), block({ ...bed, hx: bed.hx - 0.05, hz: bed.hz - 0.05 }, 0.38, 0.54, CREAM),
      box(bed.hx * 1.9, 0.08, bed.hz * 1.2, accent, { at: [bed.x, 0.56, bed.z + 0.35] }),
      box(0.8, 0.12, 0.35, '#ffffff', { at: [bed.x, 0.6, bed.z - 0.7] }),
      ...shelf(items.shelf!, 1.7),
      ...table(items.table!), ...stools('house', size),
      cylinder(1.15, 1.15, 0.02, 18, accent, { at: [0, 0.09, 0.5] }), cylinder(0.85, 0.85, 0.02, 18, CREAM, { at: [0, 0.1, 0.5] }),
      cylinder(0.02, 0.02, h - 2.3, 4, TIMBER, { at: [0, (h + 2.3) / 2, 0] }),
    ],
    glow: [...panes.glow, cylinder(0.1, 0.24, 0.2, 8, GLASS, { at: [0, 2.3, 0] })],
  };
};

export const library = (item: LayoutItem): Parts => {
  const { size, accent } = item;
  const [w, h, d] = size;
  const items = furnitureSlabs('library', size);
  const front = d / 2;
  const columns = [-4.4, -2.2, 2.2, 4.4];
  const panes = windowsAt([...[-3.5, 3.5].map((x) => ({ x, y: 2.5, z: front + 0.03 })), ...[-1, 1].map((s) => ({ x: s * (w / 2 + 0.03), y: 3.6, z: 0, side: true }))], 1.7, 2);
  return {
    solid: [
      ...shell('library', item),
      ...panes.solid,
      box(w + 1, 0.08, 2.4, STONE, { at: [0, 0.04, front + 1.2] }),
      gable(w + 1.2, 2.6, 3.2, accent, { at: [0, h, front + 0.6] }),
      ...columns.flatMap((x) => [
        cylinder(0.27, 0.33, h - 0.5, 10, CREAM, { at: [x, h / 2, front + 1.7] }),
        box(0.85, 0.22, 0.85, CREAM, { at: [x, 0.15, front + 1.7] }), box(0.8, 0.2, 0.8, CREAM, { at: [x, h - 0.32, front + 1.7] }),
      ]),
      box(w + 0.6, 0.4, 1.2, CREAM, { at: [0, h - 0.05, front + 1.55] }),
      // 山墙上的“翻开的书”
      box(1.2, 0.9, 0.12, CREAM, { at: [-0.62, h + 1.1, front + 2.28], rot: [0, 0.25, 0] }),
      box(1.2, 0.9, 0.12, CREAM, { at: [0.62, h + 1.1, front + 2.28], rot: [0, -0.25, 0] }),
      ...shelf(items.shelfBack!, 3.3), ...shelf(items.shelfLeft!, 2.8), ...shelf(items.shelfRight!, 2.8),
      ...table(items.table!), ...stools('library', size),
      box(0.5, 0.05, 0.36, '#ffffff', { at: [-0.4, 0.85, -1.2], rot: [0, 0.3, 0] }), box(0.36, 0.09, 0.26, '#4f8a8b', { at: [0.6, 0.87, -1.3], rot: [0, -0.4, 0] }),
      box(3.4, 0.02, 3.6, '#8f4a3c', { at: [0, 0.09, 1.6] }),
      cylinder(0.02, 0.02, h - 2.4, 4, TIMBER, { at: [0, (h + 2.4) / 2, -1.2] }),
    ],
    glow: [...panes.glow, cylinder(0.14, 0.4, 0.28, 10, GLASS, { at: [0, 2.35, -1.2] })],
  };
};
