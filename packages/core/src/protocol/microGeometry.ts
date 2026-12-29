/**
 * Layer-2 Micro-Sculpting protocol (zero dependency on full-world voxel grids).
 * Compact self-contained pure-color PBR palette and surface finish table.
 */

export interface MicroPaintSwatch {
  id: number;
  name: string;
  hex: string;
}

/** 32 curated pastel-earthy pigments shared by micro-sculptures across 3D and 2D. */
export const MICRO_PAINT_COLORS: readonly MicroPaintSwatch[] = [
  { id: 0, name: 'white', hex: '#f4f1ea' },
  { id: 1, name: 'cream', hex: '#f6e8ce' },
  { id: 2, name: 'sand', hex: '#ead5ae' },
  { id: 3, name: 'ochre', hex: '#cf9f5c' },
  { id: 4, name: 'amber', hex: '#ffb953' },
  { id: 5, name: 'terracotta', hex: '#e87452' },
  { id: 6, name: 'brick', hex: '#c55443' },
  { id: 7, name: 'blush', hex: '#ff998b' },
  { id: 8, name: 'rose', hex: '#c96f84' },
  { id: 9, name: 'plum', hex: '#7f5872' },
  { id: 10, name: 'lavender', hex: '#a795c2' },
  { id: 11, name: 'slate_blue', hex: '#597cb0' },
  { id: 12, name: 'sky', hex: '#8db8d9' },
  { id: 13, name: 'prism', hex: '#7ad8e8' },
  { id: 14, name: 'teal', hex: '#4e8f8c' },
  { id: 15, name: 'water', hex: '#36d3ce' },
  { id: 16, name: 'sage', hex: '#a5cf75' },
  { id: 17, name: 'meadow', hex: '#80bc63' },
  { id: 18, name: 'moss', hex: '#559963' },
  { id: 19, name: 'pine', hex: '#43624d' },
  { id: 20, name: 'olive', hex: '#7e8352' },
  { id: 21, name: 'maple', hex: '#c26943' },
  { id: 22, name: 'oak', hex: '#b58454' },
  { id: 23, name: 'walnut', hex: '#7d5638' },
  { id: 24, name: 'bark', hex: '#5c412d' },
  { id: 25, name: 'pebble', hex: '#e0d6bf' },
  { id: 26, name: 'stone', hex: '#969692' },
  { id: 27, name: 'cobble', hex: '#7b8085' },
  { id: 28, name: 'iron', hex: '#555f6b' },
  { id: 29, name: 'charcoal', hex: '#3e4247' },
  { id: 30, name: 'dirt', hex: '#8a6b4c' },
  { id: 31, name: 'snow', hex: '#eef4f8' },
];

export const MICRO_SURFACE_FINISHES = [
  'matte',    // 0 plaster / unpainted white clay
  'wood',     // 1 warm satin wood
  'stone',    // 2 soft stone
  'glass',    // 3 translucent glass
  'emissive', // 4 glowing lantern / beacon
  'water',    // 5 glossy translucent water
  'metal',    // 6 brushed metal
  'foliage',  // 7 soft matte foliage
] as const;

export type MicroSurfaceFinishId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const MICRO_KINDS = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'wedge', 'arch'] as const;
export type MicroPrimKind = typeof MICRO_KINDS[number];
type Triple = [number, number, number];
export interface MicroPart {
  kind: MicroPrimKind;
  /** Local meters from the base center. */
  pos: Triple;
  /** XYZ Euler angles in radians. */
  rot: Triple;
  scale: Triple;
  color: number;
  finish: number;
}
export interface MicroGeometrySpec { version: 1; parts: MicroPart[] }
export interface MicroGeometryBounds { min: Triple; max: Triple; size: Triple; approxVolume: number }

const axes = [0, 1, 2] as const;
const triple = (fn: (i: typeof axes[number]) => number): Triple => [fn(0), fn(1), fn(2)];
// Rows of Rx Ry Rz, shared by the enclosing box and inverse (transpose).
function rotation([x, y, z]: Triple): [Triple, Triple, Triple] {
  const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
  return [[c * e, -c * f, d], [a * f + b * d * e, a * e - b * d * f, -b * c], [b * f - a * d * e, b * e + a * d * f, a * c]];
}

const pi = Math.PI;
const volume: Record<MicroPrimKind, number> = {
  box: 1, sphere: pi / 6, cylinder: pi / 4, cone: pi / 12, wedge: .5,
  torus: 2 * pi * pi * .38 * .12 ** 2, capsule: pi * .35 ** 2 * (.3 + 4 * .35 / 3), arch: .72 * (1 - pi * .32 ** 2 / 2),
};

export function computeMicroBounds(spec: MicroGeometrySpec): MicroGeometryBounds {
  const min = triple(() => Infinity), max = triple(() => -Infinity);
  let approxVolume = 0;
  for (const { kind, pos, rot, scale } of spec.parts) {
    const matrix = rotation(rot);
    const half: Triple = kind === 'torus' ? [.5, .5, .12] : kind === 'capsule' ? [.35, .5, .35]
      : kind === 'arch' ? [.5, .5, .36] : [.5, .5, .5];
    for (const i of axes) {
      const extent = axes.reduce<number>((sum, j) => sum + Math.abs(matrix[i][j]) * half[j] * scale[j], 0);
      min[i] = Math.min(min[i], pos[i] - extent);
      max[i] = Math.max(max[i], pos[i] + extent);
    }
    // Overlapping parts contribute independently.
    approxVolume += volume[kind] * scale[0] * scale[1] * scale[2];
  }
  return { min, max, size: triple(i => max[i] - min[i]), approxVolume };
}

function vector(raw: unknown, field: 'pos' | 'rot' | 'scale'): Triple | null {
  if (!Array.isArray(raw) || raw.length !== 3 || !axes.every(i => Number.isFinite(raw[i]))) return null;
  return triple(i => {
    const [lo, hi] = field === 'scale' ? [.04, 1.4] as const : field === 'rot' ? [-3.141, 3.141] as const
      : i === 1 ? [0, 1.5] as const : [-.75, .75] as const;
    return Math.min(hi, Math.max(lo, Math.round(raw[i] * 1000) / 1000));
  });
}

export function validateMicroGeometry(input: unknown): { ok: true; value: MicroGeometrySpec } | { ok: false; error: string } {
  const invalid = (reason: string) => ({ ok: false as const, error: 'invalid_micro_geometry:' + reason });
  const spec = input as Partial<MicroGeometrySpec> | null;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || spec.version !== 1) return invalid('version');
  if (!Array.isArray(spec.parts) || spec.parts.length < 1 || spec.parts.length > 12) return invalid('count');
  const parts: MicroPart[] = [];
  for (const part of spec.parts) {
    if (!part || !MICRO_KINDS.includes(part.kind)) return invalid('kind');
    const { kind, color, finish } = part;
    if (!Number.isInteger(color) || color < 0 || color > 31 || !Number.isInteger(finish) || finish < 0 || finish > 7) return invalid('paint');
    const pos = vector(part.pos, 'pos'), rot = vector(part.rot, 'rot'), scale = vector(part.scale, 'scale');
    if (!pos || !rot || !scale) return invalid('vector');
    parts.push({ kind, pos, rot, scale, color, finish });
  }
  const value: MicroGeometrySpec = { version: 1, parts };
  const { min, max } = computeMicroBounds(value);
  if (axes.some(i => min[i] < (i === 1 ? -.05 : -1) - 1e-12 || max[i] > (i === 1 ? 2 : 1) + 1e-12)) return invalid('bounds');
  // Canonical fields are ASCII. Also bound the original wire payload including extra fields.
  try {
    const json = JSON.stringify(input);
    let bytes = 0;
    for (const ch of json) {
      const cp = ch.codePointAt(0)!;
      bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
      if (bytes > 1600) return invalid('bytes');
    }
    if (JSON.stringify(value).length > 1600) return invalid('bytes');
  } catch { return invalid('serialization'); }
  return { ok: true, value };
}

// Signed conservative distance under anisotropic scaling. Intersections use
// max of half-space distances and the union uses min across parts.
function distance(kind: MicroPrimKind, [x, y, z]: Triple): number {
  const r = Math.hypot(x, z);
  const box = (depth: number) => Math.max(Math.abs(x) - .5, Math.abs(y) - .5, Math.abs(z) - depth);
  switch (kind) {
    case 'box': return box(.5);
    case 'sphere': return Math.hypot(x, y, z) - .5;
    case 'cylinder': return Math.max(r - .5, Math.abs(y) - .5);
    case 'cone': return Math.max(-.5 - y, (2 * r + y - .5) / Math.sqrt(5));
    case 'torus': return Math.hypot(Math.hypot(x, y) - .38, z) - .12;
    case 'capsule': return Math.hypot(r, Math.max(0, Math.abs(y) - .15)) - .35;
    case 'wedge': return Math.max(box(.5), (y - z) / Math.SQRT2);
    case 'arch': return Math.max(box(.36), .32 - Math.hypot(x, y + .5));
  }
}

export function evalMicroSdf(spec: MicroGeometrySpec, point: Triple): number {
  let result = Infinity;
  for (const p of spec.parts) {
    const matrix = rotation(p.rot);
    const local = triple(i => axes.reduce<number>((sum, j) => sum + matrix[j][i] * (point[j] - p.pos[j]), 0) / p.scale[i]);
    result = Math.min(result, distance(p.kind, local) * Math.min(...p.scale));
  }
  return result;
}

export function summarizeMicroGeometry(spec: MicroGeometrySpec): string {
  const dims = computeMicroBounds(spec).size.map(n => +n.toFixed(2)).join('×');
  const kinds = [...new Set(spec.parts.map(p => p.kind))].join(', ');
  const colors = [...new Set(spec.parts.map(p => MICRO_PAINT_COLORS[p.color]!.name))].join(', ');
  const description = `${spec.parts.length}-part sculpture (${dims}m): ${kinds}; colors: ${colors}`;
  return description.length <= 120 ? description : description.slice(0, 119) + '…';
}

const part = (kind: MicroPrimKind, y: number, scale: Triple, color: number, finish: number, x = 0, rot: Triple = [0, 0, 0]): MicroPart =>
  ({ kind, pos: [x, y, 0], rot, scale, color, finish });

export const MICRO_PRESETS: Record<string, MicroGeometrySpec> = {
  trophy_cup: {
    version: 1, parts: [
      part('cylinder', .05, [.44, .1, .44], 28, 6), part('cylinder', .23, [.1, .3, .1], 4, 6),
      part('cone', .52, [.5, .36, .5], 4, 6, 0, [3.141, 0, 0]),
      part('torus', .59, [.24, .26, .26], 4, 6, -.24), part('torus', .59, [.24, .26, .26], 4, 6, .24),
    ]
  },
  stone_idol: {
    version: 1, parts: [
      part('box', .08, [.54, .16, .48], 27, 2), part('wedge', .38, [.36, .46, .36], 26, 2),
      part('sphere', .66, [.34, .34, .34], 25, 2), part('torus', .84, [.46, .46, .28], 2, 2, 0, [1.571, 0, 0]),
    ]
  },
  desk_lantern: {
    version: 1, parts: [
      part('cylinder', .04, [.36, .08, .36], 23, 1), part('cylinder', .18, [.06, .24, .06], 28, 6),
      part('sphere', .4, [.32, .32, .32], 4, 4), part('cone', .61, [.44, .18, .44], 14, 6),
    ]
  },
  guild_banner: {
    version: 1, parts: [
      part('cylinder', .63, [.06, 1.26, .06], 22, 1), part('box', .91, [.56, .5, .05], 9, 0, .26, [0, .15, -.08]),
      part('sphere', 1.28, [.14, .14, .14], 4, 6),
    ]
  },
};

/** Signed records cannot be rewritten after verification. Require canonical numbers. */
export function isWireMicroGeometry(raw: unknown): raw is MicroGeometrySpec {
  const checked = validateMicroGeometry(raw);
  if (!checked.ok) return false;
  const original = raw as MicroGeometrySpec;
  return checked.value.parts.every((p, i) => {
    const before = original.parts[i]!;
    return axes.every(j => before.pos[j] === p.pos[j] && before.rot[j] === p.rot[j] && before.scale[j] === p.scale[j]);
  });
}
