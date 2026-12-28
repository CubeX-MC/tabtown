import * as THREE from 'three';
import type { Wonder } from './biomes';
import type { Parts } from './buildings';
import { elderTree, shard } from './flora';
import { box, cone, cylinder, leaf, paint } from './geometry';
import type { LayoutItem } from './layout';
import { POND_DEPTH } from './relief';

/** 稀有景观：走远了才会遇见，每种都能从一条街外认出来 */
const ring = <T>(count: number, make: (angle: number, i: number) => T): T[] => Array.from({ length: count }, (_, i) => make((i / count) * Math.PI * 2, i));

const pond = ({ color, accent }: LayoutItem): Parts => ({
  solid: [
    ...ring(17, (a, i) => leaf(0.34 + ((i * 7) % 5) * 0.08, accent, { at: [Math.cos(a) * (4.7 + (i % 3) * 0.2), 0.02, Math.sin(a) * (4.7 + (i % 3) * 0.2)], scale: [1.2, 0.6, 1] })),
    paint(new THREE.CircleGeometry(4.7, 32), '#3f93a8', { at: [0, -POND_DEPTH * 0.32, 0], rot: [-Math.PI / 2, 0, 0] }),
    ...[[1.6, 0.8], [-1.9, -0.6], [0.4, -2.2], [-0.6, 2.4]].flatMap(([x, z], i) => [
      cylinder(0.36, 0.36, 0.03, 9, '#5f9a55', { at: [x!, -POND_DEPTH * 0.32 + 0.03, z!] }),
      ...(i % 2 ? [] : [cone(0.14, 0.2, 6, '#f7c4d4', { at: [x!, -POND_DEPTH * 0.32 + 0.14, z!], rot: [Math.PI, 0, 0] })]),
    ]),
  ],
  foliage: ring(5, (a) => leaf(0.55, color, { at: [Math.cos(a + 0.5) * 5.8, 0.3, Math.sin(a + 0.5) * 5.8], scale: [1.2, 0.8, 1] })),
  glow: [],
});
const monolith = ({ accent }: LayoutItem): Parts => ({
  solid: [
    box(1.5, 5.2, 0.7, accent, { at: [0, 2.9, 0], rot: [0, 0.35, 0.04] }), cylinder(2.1, 2.5, 0.35, 8, accent, { at: [0, 0.15, 0] }),
    ...ring(7, (a, i) => box(0.55, 1.5 + (i % 3) * 0.55, 0.45, accent, { at: [Math.cos(a) * 5.2, 0.7 + (i % 3) * 0.27, Math.sin(a) * 5.2], rot: [0.05 * (i % 2 ? 1 : -1), -a, 0.06] })),
  ],
  glow: [0, 1, 2, 3].flatMap((i) => [-1, 1].map((s) => box(i % 2 ? 0.5 : 0.85, 0.09, 0.03, '#8fe8ff', { at: [0, 0, s * 0.37] }).rotateZ(0.04).rotateY(0.35).translate(0, 1.7 + i * 0.75, 0))),
});
const ruins = ({ color }: LayoutItem): Parts => {
  const stone = '#c9bfa9';
  return {
    solid: [
      box(8, 0.24, 8, '#b5a890', { at: [0, 0.1, 0] }), box(6.6, 0.22, 6.6, stone, { at: [0, 0.3, 0] }),
      ...ring(8, (a, i) => {
        const h = [3.6, 3.6, 1.4, 2.6, 0.8, 3.6, 2, 3.6][i]!;
        return [cylinder(0.32, 0.38, h, 9, stone, { at: [Math.cos(a) * 2.9, 0.4 + h / 2, Math.sin(a) * 2.9] }), ...(h > 3 ? [box(0.95, 0.25, 0.95, stone, { at: [Math.cos(a) * 2.9, 0.5 + h, Math.sin(a) * 2.9], rot: [0, -a, 0] })] : [])];
      }).flat(),
      cylinder(0.33, 0.35, 2.3, 9, stone, { at: [1.1, 0.72, 0.4], rot: [Math.PI / 2, 0, 0.7] }),
      box(2.5, 0.45, 0.8, stone, { at: [2.45, 4.35, 1.05], rot: [0, 0.4 + Math.PI / 2, 0] }),
    ],
    foliage: [leaf(0.6, color, { at: [-2.6, 0.7, -1.8], scale: [1.1, 0.7, 1] }), leaf(0.42, color, { at: [2.9, 4.6, 1.2], scale: [1.4, 0.5, 1] })],
    glow: [],
  };
};
/** 天然石拱：可以从下面走过去 */
const arch = ({ accent }: LayoutItem): Parts => ({
  solid: Array.from({ length: 11 }, (_, i) => {
    const a = (i / 10) * Math.PI;
    const thick = 1.35 - Math.sin(a) * 0.45;
    return leaf(thick, accent, { at: [Math.cos(a) * 4.6, Math.sin(a) * 5 - 0.2, Math.sin(i * 1.7) * 0.25], scale: [1.05, 1.05, 0.95] });
  }),
  glow: [],
});
const RIB = '#efe6d2';
const ribs = (): Parts => ({
  solid: [
    ...Array.from({ length: 7 }, (_, i) => {
      const size = 2.6 - Math.abs(i - 2.6) * 0.36;
      return [-1, 1].flatMap((side) => [0, 1, 2, 3].map((k) => {
        const [a, b] = [k * 0.42 + 0.05, (k + 1) * 0.42 + 0.05];
        const at = (t: number): [number, number] => [Math.cos(t) * size * side, Math.sin(t) * size * 1.15 - 0.1];
        const [[x1, y1], [x2, y2]] = [at(a), at(b)];
        return cylinder(0.12 - k * 0.018, 0.14 - k * 0.018, Math.hypot(x2 - x1, y2 - y1) * 1.12, 6, RIB, { at: [(x1 + x2) / 2, (y1 + y2) / 2, i * 1.35 - 4], rot: [0, 0, Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2] });
      }));
    }).flat(),
    leaf(1.15, RIB, { at: [0, 0.75, 6.2], scale: [0.85, 0.75, 1.3] }), ...[-1, 1].map((s) => cone(0.22, 1.5, 6, '#d9cdb2', { at: [s * 0.55, 0.35, 7.6], rot: [1.9, 0, s * 0.15] })),
  ],
  glow: [],
});
const windmill = (): Parts => ({
  solid: [
    cylinder(1.35, 1.95, 5.6, 10, '#f0e6d2', { at: [0, 2.8, 0] }), cylinder(2.02, 2.1, 0.5, 10, '#b5a890', { at: [0, 0.22, 0] }), cone(1.7, 1.6, 10, '#b5653f', { at: [0, 6.4, 0] }),
    cylinder(1.7, 1.58, 0.18, 10, '#764831', { at: [0, 5.52, 0] }),
    cylinder(1.78, 1.83, 0.14, 10, '#9c6541', { at: [0, 2.55, 0] }),
    cone(0.27, 0.55, 8, '#efb653', { at: [0, 7.18, 0] }),
    box(1, 1.8, 0.2, '#7a5236', { at: [0, 0.95, 1.86], rot: [-0.1, 0, 0] }), cylinder(0.12, 0.12, 1.1, 6, '#5a4a3a', { at: [0, 5.4, 1.6], rot: [Math.PI / 2, 0, 0] }),
  ],
  glow: [box(0.5, 0.6, 0.06, '#ffd98a', { at: [0, 3.6, 1.62], rot: [-0.1, 0, 0] })],
});
/** 风车的叶轮单独转动 */
export const MILL_HUB = [0, 5.4, 2.15] as const;
export const millSails = (): THREE.BufferGeometry[] => [
  cylinder(0.27, 0.32, 0.28, 10, '#714730', { at: [0, 0, 0.08], rot: [Math.PI / 2, 0, 0] }),
  cylinder(0.12, 0.15, 0.09, 8, '#ecb558', { at: [0, 0, 0.23], rot: [Math.PI / 2, 0, 0] }),
  ...ring(4, (a) => [
    box(0.12, 3.6, 0.08, '#7a5236', { at: [0, 1.8, 0] }),
    box(0.85, 2.7, 0.03, '#f7f0e2', { at: [0.46, 2.1, 0] }),
    box(0.06, 2.78, 0.07, '#9d6037', { at: [0.89, 2.1, 0] }),
    ...[0.75, 1.65, 2.55, 3.45].map((y) => box(1.02, 0.07, 0.08, '#9d6037', { at: [0.47, y, 0.02] })),
  ].map((g) => g.rotateZ(a))).flat(),
];

const spire = ({ color }: LayoutItem): Parts => {
  const shards = [
    shard(1.35, 9.5, color, [0, -0.3, 0], [0.03, 0.05]), shard(0.85, 6.2, color, [1.4, -0.3, 0.4], [0.1, -0.24]), shard(0.75, 5, color, [-1.3, -0.3, 0.7], [0.18, 0.28]),
    shard(0.6, 3.8, color, [0.2, -0.3, -1.5], [-0.32, 0.04]), ...ring(6, (a, i) => shard(0.28, 1.4 + (i % 3) * 0.5, color, [Math.cos(a) * 3.6, -0.2, Math.sin(a) * 3.6], [Math.sin(a) * 0.3, -Math.cos(a) * 0.3])),
  ];
  return { solid: shards.flatMap((x) => x.solid), glow: shards.flatMap((x) => x.glow) };
};

const BUILDERS: Record<Wonder, (item: LayoutItem) => Parts> = { pond, monolith, ruins, arch, ribs, windmill, elder: ({ color }) => elderTree(color), spire };
export const wonder = (item: LayoutItem): Parts => BUILDERS[item.wonder!](item);
