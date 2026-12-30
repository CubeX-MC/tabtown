import * as THREE from 'three';
import type { Parts } from './buildings';
import { blob, box, cone, cylinder, leaf, paint, shade, speck } from './geometry';
import type { LayoutItem } from './layout';

const TRUNK = '#a08472';
const BIRCH = '#e4ddd0';
const DEADWOOD = '#7d6f66';

/** 从一点指向另一点的枝干 */
const limb = (from: readonly [number, number, number], to: readonly [number, number, number], r: number, color: string, sides = 5) => {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const way = b.clone().sub(a);
  const turn = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize()));
  const mid = a.add(b).multiplyScalar(0.5);
  return cylinder(r * 0.6, r, way.length(), sides, color, { at: [mid.x, mid.y, mid.z], rot: [turn.x, turn.y, turn.z] });
};

const oak = ({ size: [s], color }: LayoutItem): Parts => {
  const roots = [0.2, 2.3, 4.4].map((a) =>
    limb([Math.cos(a) * 0.14 * s, 0.34 * s, Math.sin(a) * 0.14 * s], [Math.cos(a) * 0.42 * s, -0.02 * s, Math.sin(a) * 0.42 * s], 0.11 * s, TRUNK, 5),
  );
  return {
    solid: [
      cylinder(0.15 * s, 0.32 * s, 1.8 * s, 7, TRUNK, { at: [0, 0.9 * s, 0] }),
      ...roots,
      limb([0, 1.3 * s, 0], [0.78 * s, 2.62 * s, 0.22 * s], 0.11 * s, TRUNK),
      limb([0, 1.2 * s, 0], [-0.72 * s, 2.25 * s, -0.35 * s], 0.095 * s, TRUNK),
      limb([0, 1.45 * s, 0], [-0.25 * s, 2.85 * s, 0.55 * s], 0.08 * s, TRUNK),
    ],
    foliage: [
      // Multi-cluster sculpted low-poly canopy with warm sunlit top-to-bottom gradient
      shade(leaf(1.22 * s, color, { at: [0, 2.48 * s, 0], scale: [1.05, 0.82, 1.05] }), () => 0.76),
      shade(leaf(0.98 * s, color, { at: [0.82 * s, 3.05 * s, 0.28 * s], scale: [1.05, 0.86, 1.0] }), () => 1.02),
      shade(leaf(0.9 * s, color, { at: [-0.84 * s, 2.72 * s, -0.44 * s], scale: [1.0, 0.88, 1.0] }), () => 0.9),
      shade(leaf(0.76 * s, color, { at: [-0.46 * s, 2.8 * s, 0.82 * s], scale: [1.15, 0.82, 0.95] }), () => 1.06),
      shade(leaf(0.74 * s, color, { at: [0.46 * s, 2.72 * s, -0.78 * s], scale: [1.0, 0.84, 1.0] }), () => 0.88),
      shade(leaf(0.98 * s, color, { at: [-0.08 * s, 3.68 * s, -0.18 * s], scale: [1.18, 0.82, 1.08] }), () => 1.18),
      shade(leaf(0.62 * s, color, { at: [0.22 * s, 4.18 * s, 0.1 * s], scale: [1.1, 0.78, 1.1] }), () => 1.26),
    ],
    glow: [],
  };
};
const birch = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.09 * s, 0.15 * s, 3 * s, 6, BIRCH, { at: [0, 1.5 * s, 0] }),
    ...[0.6, 1.1, 1.7, 2.1].map((y, i) => box(0.15 * s, 0.05 * s, 0.05 * s, '#4a4540', { at: [0, y * s, (i % 2 ? -1 : 1) * 0.11 * s] })),
  ],
  foliage: [[0.7, 2.5, 0.2], [0.85, 3.3, -0.1], [0.55, 4.1, 0.05]].map(([r, y, x]) => leaf(r! * s, color, { at: [x! * s, y! * s, 0], scale: [0.85, 1.1, 0.85] })),
  glow: [],
});
/** 每层下暗上亮，树尖最亮，配根部外扩树干与五层针叶冠 */
const pine = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.13 * s, 0.25 * s, 1.15 * s, 7, TRUNK, { at: [0, 0.56 * s, 0] }),
    ...[0.4, 2.5, 4.6].map((a) =>
      limb([Math.cos(a) * 0.11 * s, 0.28 * s, Math.sin(a) * 0.11 * s], [Math.cos(a) * 0.34 * s, -0.02 * s, Math.sin(a) * 0.34 * s], 0.09 * s, TRUNK, 4),
    ),
  ],
  foliage: [[1.52, 1.38, 1.32], [1.32, 1.32, 2.02], [1.08, 1.24, 2.72], [0.82, 1.14, 3.38], [0.52, 1.02, 4.02]].map(([r, h, y], i) => {
    const layer = cone(r! * s, h! * s, 9, color, { at: [0, y! * s, 0], rot: [0, i * 0.68, 0] });
    const at = layer.getAttribute('position');
    return shade(layer, (k) => 0.64 + i * 0.08 + 0.4 * ((at.getY(k) / s - y! + h! / 2) / h!));
  }),
  glow: [],
});

const frond = (s: number, turn: number, color: string): THREE.BufferGeometry[] => [0, 1, 2].map((i) => {
  const [near, far] = [0.15 + i * 0.6, 0.15 + (i + 1) * 0.6];
  const drop = (r: number) => 0.32 * r - 0.42 * r * r;
  const slope = Math.atan2(drop(far) - drop(near), far - near);
  const width = [0.34, 0.42, 0.24][i]!;
  return paint(new THREE.BoxGeometry(0.64, 0.04, width), color, { at: [(near + far) / 2, (drop(near) + drop(far)) / 2, 0], rot: [0, 0, slope] })
    .rotateY(turn).scale(s, s, s);
});
const palm = ({ size: [s], color }: LayoutItem): Parts => {
  const joints = [[0, 0], [0.1, 0.9], [0.3, 1.8], [0.6, 2.7], [1, 3.5]] as const;
  const [tipX, tipY] = joints[4];
  return {
    solid: [
      ...joints.slice(1).map(([x, y], i) => limb([joints[i]![0] * s, joints[i]![1] * s, 0], [x * s, y * s, 0], (0.2 - i * 0.025) * s, i % 2 ? '#a9825a' : '#9a744e', 7)),
      ...[0, 2.1, 4.2].map((a) => blob(0.13 * s, '#7a5236', { at: [(tipX + Math.cos(a) * 0.17) * s, (tipY - 0.12) * s, Math.sin(a) * 0.17 * s] })),
    ],
    foliage: Array.from({ length: 8 }, (_, i) => frond(s * (i % 2 ? 0.9 : 1.05), (i / 8) * Math.PI * 2, color)).flat().map((g) => g.translate(tipX * s, tipY * s, 0)),
    glow: [],
  };
};
const cactus = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.24 * s, 0.28 * s, 2.2 * s, 8, color, { at: [0, 1.1 * s, 0] }), blob(0.25 * s, color, { at: [0, 2.2 * s, 0] }),
    ...[[1, 1.1, 0.75], [-1, 0.75, 0.95]].flatMap(([side, y, high]) => [
      limb([side! * 0.15 * s, y! * s, 0], [side! * 0.62 * s, (y! + 0.12) * s, 0], 0.17 * s, color, 7),
      cylinder(0.15 * s, 0.16 * s, high! * s, 7, color, { at: [side! * 0.62 * s, (y! + high! / 2 + 0.05) * s, 0] }), blob(0.155 * s, color, { at: [side! * 0.62 * s, (y! + high! + 0.05) * s, 0] }),
    ]),
    blob(0.11 * s, '#f07aa0', { at: [0, 2.46 * s, 0] }),
  ],
  glow: [],
});
const cap = (r: number, color: string, y: number): THREE.BufferGeometry => {
  const dome = paint(new THREE.SphereGeometry(r, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2), color, { at: [0, y, 0], scale: [1, 0.72, 1] });
  const at = dome.getAttribute('position');
  return shade(dome, (i) => 0.72 + 0.4 * ((at.getY(i) - y) / (r * 0.72)));
};
export const mushroomCap = (r: number, color: string, y: number): THREE.BufferGeometry[] => [
  cap(r, color, y),
  cylinder(r * 0.98, r * 0.3, r * 0.16, 12, '#efe3cf', { at: [0, y - r * 0.07, 0] }),
  ...[[0.2, 0.3], [0.62, 1.9], [0.68, 3.6], [0.55, 5.2]].map(([d, a]) => blob(r * 0.13, '#fff6e6', {
    at: [Math.cos(a!) * d! * r, y + r * 0.72 * Math.sqrt(1 - d! * d!) * 0.98, Math.sin(a!) * d! * r], scale: [1, 0.45, 1],
  })),
];
const mushroom = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    cylinder(0.2 * s, 0.34 * s, 2 * s, 9, '#eadfcb', { at: [0, 1 * s, 0] }), cylinder(0.42 * s, 0.24 * s, 0.1 * s, 9, '#d9cbb3', { at: [0, 1.55 * s, 0] }), ...mushroomCap(1.35 * s, color, 1.95 * s),
    ...[[0.6, 0.35], [-0.5, 0.6]].flatMap(([x, z]) => [cylinder(0.06 * s, 0.08 * s, 0.4 * s, 6, '#eadfcb', { at: [x! * s, 0.2 * s, z! * s] }), ...mushroomCap(0.24 * s, color, 0.38 * s).map((g) => g.translate(x! * s, 0, z! * s))]),
  ],
  glow: [0, 2.1, 4.2].map((a) => blob(0.07 * s, '#8ff5dc', { at: [Math.cos(a) * 0.75 * s, 1.74 * s, Math.sin(a) * 0.75 * s] })),
});
/** 六棱晶柱：尖端发亮 */
export const shard = (r: number, h: number, color: string, at: readonly [number, number, number], lean: readonly [number, number]): { solid: THREE.BufferGeometry[]; glow: THREE.BufferGeometry[] } => {
  const place = (g: THREE.BufferGeometry) => g.rotateX(lean[0]).rotateZ(lean[1]).translate(...at);
  const body = cylinder(r * 0.8, r, h * 0.72, 6, color, { at: [0, h * 0.36, 0] });
  const y = body.getAttribute('position');
  return {
    solid: [place(shade(body, (i) => 0.5 + 0.55 * (y.getY(i) / (h * 0.72)))), place(cone(r * 0.8, h * 0.28, 6, color, { at: [0, h * 0.86, 0] }))],
    glow: [place(cone(r * 0.3, h * 0.12, 6, color, { at: [0, h * 0.97, 0] }))],
  };
};
export const cluster = (s: number, color: string): Parts => {
  const shards = [shard(0.34 * s, 2.7 * s, color, [0, -0.1, 0], [0.06, 0.05]), shard(0.24 * s, 1.7 * s, color, [0.36 * s, -0.1, 0.12 * s], [0.12, -0.38]), shard(0.2 * s, 1.35 * s, color, [-0.34 * s, -0.1, 0.1 * s], [0.2, 0.45]), shard(0.17 * s, 1 * s, color, [0, -0.1, -0.34 * s], [-0.5, 0.1])];
  return { solid: shards.flatMap((x) => x.solid), glow: shards.flatMap((x) => x.glow) };
};
const deadtree = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    limb([0, 0, 0], [0.1 * s, 1.5 * s, 0], 0.24 * s, color), limb([0.1 * s, 1.4 * s, 0], [-0.1 * s, 2.9 * s, 0.15 * s], 0.15 * s, color),
    ...([[0.1, 1.3, 0, 1, 2.2, 0.3], [0.05, 1.7, 0, -0.9, 2.5, -0.3], [0, 2.1, 0.1, 0.5, 3, -0.5], [1, 2.2, 0.3, 1.3, 2.8, 0.1], [-0.9, 2.5, -0.3, -1.1, 3.1, -0.1]] as const)
      .map(([a, b, c, d, e, f]) => limb([a * s, b * s, c * s], [d * s, e * s, f * s], 0.085 * s, color, 4)),
  ],
  glow: [],
});
const acacia = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [limb([0, 0, 0], [0.25 * s, 1.7 * s, 0], 0.2 * s, DEADWOOD), limb([0.25 * s, 1.6 * s, 0], [1.1 * s, 2.9 * s, 0.2 * s], 0.11 * s, DEADWOOD), limb([0.25 * s, 1.6 * s, 0], [-0.8 * s, 2.7 * s, -0.2 * s], 0.1 * s, DEADWOOD)],
  foliage: [leaf(1.25 * s, color, { at: [1 * s, 3.05 * s, 0.2 * s], scale: [1.15, 0.32, 1.05] }), leaf(1.05 * s, color, { at: [-0.8 * s, 2.85 * s, -0.2 * s], scale: [1.15, 0.32, 1] }), leaf(0.8 * s, color, { at: [0.2 * s, 3.3 * s, -0.5 * s], scale: [1.1, 0.34, 1] })],
  glow: [],
});

const flowers = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: Array.from({ length: 7 }, (_, i) => {
    const a = i * 2.4;
    const r = 0.16 * s * Math.sqrt(i) * 1.5;
    const h = (0.28 + 0.12 * ((i * 5) % 3) / 2) * s;
    const at = (dx: number, dz: number, y: number): [number, number, number] => [Math.cos(a) * r + dx, y, Math.sin(a) * r + dz];
    return [
      cylinder(0.012, 0.016, h, 3, '#5f8f46', { at: at(0, 0, h / 2) }),
      paint(new THREE.OctahedronGeometry(0.105 * s), '#75a349', {
        at: at(Math.cos(a) * 0.072 * s, Math.sin(a) * 0.072 * s, h * 0.55), scale: [1, 0.17, 0.45], rot: [0, -a, 0.55],
      }),
      ...Array.from({ length: 5 }, (_, k) => {
        const turn = a + k * Math.PI * 0.4;
        return paint(new THREE.OctahedronGeometry(0.072 * s), color, {
          at: at(Math.cos(turn) * 0.059 * s, Math.sin(turn) * 0.059 * s, h), scale: [1, 0.36, 0.7], rot: [0, -turn, 0.38],
        });
      }),
      speck(0.035 * s, '#f2cc5f', { at: at(0, 0, h + 0.02) }),
    ];
  }).flat(),
  glow: [],
});
const bush = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [], glow: [],
  foliage: [
    shade(leaf(0.68 * s, color, { at: [0, 0.36 * s, 0], scale: [1.22, 0.8, 1.05] }), () => 0.86),
    leaf(0.46 * s, color, { at: [0.56 * s, 0.28 * s, 0.18 * s], scale: [1.05, 0.82, 0.96] }),
    leaf(0.4 * s, color, { at: [-0.48 * s, 0.3 * s, -0.22 * s], scale: [1.0, 0.8, 1.0] }),
    shade(leaf(0.42 * s, color, { at: [0.06 * s, 0.56 * s, -0.05 * s], scale: [1.1, 0.72, 1.05] }), () => 1.16),
    // Tiny sunlit blossom specks tucked on shrub top
    speck(0.055 * s, '#fff5d8', { at: [0.22 * s, 0.62 * s, 0.24 * s] }),
    speck(0.048 * s, '#ffd1dc', { at: [-0.26 * s, 0.56 * s, 0.18 * s] }),
  ],
});
/** Layered mossy river boulder with flat slate base, companion pebble, and lush moss cap. */
const rock = ({ size: [s], color }: LayoutItem): Parts => ({
  solid: [
    shade(leaf(0.82 * s, color, { at: [0, 0.2, 0], scale: [1.22, 0.45, 1.05] }), () => 0.82),
    leaf(0.58 * s, color, { at: [-0.1 * s, 0.42 * s, -0.04 * s], scale: [1.05, 0.74, 0.92], rot: [0.08, 0.4, 0.06] }),
    leaf(0.32 * s, color, { at: [0.68 * s, 0.14 * s, 0.32 * s], scale: [1.15, 0.62, 0.95] }),
    // Soft mossy cushion cap resting gently on top face
    shade(leaf(0.46 * s, '#779d58', { at: [-0.12 * s, 0.66 * s, -0.06 * s], scale: [1.08, 0.34, 0.9] }), () => 1.06),
    speck(0.14 * s, '#89b065', { at: [0.56 * s, 0.28 * s, 0.3 * s], scale: [1.2, 0.42, 1.0] }),
  ],
  glow: [],
});

export const FLORA: Partial<Record<LayoutItem['kind'], (item: LayoutItem) => Parts>> = {
  tree: oak, birch, pine, palm, cactus, mushroom, deadtree, acacia, flowers, bush, rock, crystal: ({ size: [s], color }) => cluster(s, color),
};
export const elderTree = (color: string): Parts => {
  const roots = [0.3, 1.6, 2.7, 4, 5.3].map((a) => limb([Math.cos(a) * 0.9, 1, Math.sin(a) * 0.9], [Math.cos(a) * 2.5, -0.15, Math.sin(a) * 2.5], 0.42, TRUNK, 6));
  const crowns = Array.from({ length: 9 }, (_, i) => {
    const a = i * 2.4;
    const r = i ? 1.6 + (i % 3) * 0.9 : 0;
    return { x: Math.cos(a) * r, y: 7.2 + ((i * 7) % 4) * 0.75 + (i ? 0 : 1.8), z: Math.sin(a) * r, size: 1.9 + ((i * 5) % 3) * 0.35 };
  });
  return {
    solid: [cylinder(0.75, 1.35, 5.4, 9, TRUNK, { at: [0, 2.7, 0] }), ...roots, ...crowns.slice(1, 6).map((c) => limb([0, 4.4, 0], [c.x, c.y - 0.6, c.z], 0.34, TRUNK, 6))],
    foliage: crowns.map((c) => leaf(c.size, color, { at: [c.x, c.y, c.z], scale: [1.15, 0.85, 1.15] })),
    // 枝头挂着的小灯笼
    glow: crowns.slice(1, 7).map((c) => cylinder(0.13, 0.1, 0.26, 6, '#ffd27a', { at: [c.x * 0.9, c.y - 2.3, c.z * 0.9] })),
  };
};
