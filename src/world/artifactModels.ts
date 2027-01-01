import * as THREE from 'three';
import { box, cone, cylinder, lathe, mergeParts, pebble, speck, torus } from './geometry';

export interface SplitArtifactModel {
  solid: THREE.BufferGeometry;
  brass: THREE.BufferGeometry | null;
  dispose: () => void;
}

const wrap = (solidParts: THREE.BufferGeometry[], brassParts: THREE.BufferGeometry[] = []): SplitArtifactModel => {
  const solid = mergeParts(solidParts);
  const brass = brassParts.length ? mergeParts(brassParts) : null;
  return {
    solid,
    brass,
    dispose: () => {
      solid.dispose();
      brass?.dispose();
    },
  };
};

// ---------- Loose Physical Media Relics ----------

export const buildBookModel = (coverHex: string, pageHex: string): SplitArtifactModel =>
  wrap(
    [
      // Hardcover bottom & top boards
      box(0.42, 0.032, 0.31, coverHex, { at: [0, 0.022, 0] }),
      box(0.42, 0.032, 0.31, coverHex, { at: [0, 0.128, 0] }),
      // Distinct rounded spine ridge (-X edge)
      cylinder(0.056, 0.056, 0.31, 6, coverHex, { at: [-0.205, 0.075, 0], rot: [Math.PI / 2, 0, 0], scale: [0.55, 1, 1.0] }),
      // Visible cream page block slightly recessed from boards
      box(0.37, 0.074, 0.275, pageHex, { at: [0.015, 0.075, 0] }),
      // Crimson bookmark ribbon peeking out front (+Z)
      box(0.038, 0.014, 0.14, '#c94c4c', { at: [0.06, 0.075, 0.16], rot: [0.12, 0.1, 0] }),
    ],
    [
      // Gold-trim emblem band & corner clasp accents
      box(0.2, 0.012, 0.055, '#dfb562', { at: [0.01, 0.147, 0] }),
      box(0.032, 0.012, 0.18, '#dfb562', { at: [-0.14, 0.147, 0] }),
    ],
  );

export const buildDiscModel = (labelHex: string): SplitArtifactModel =>
  wrap([
    // Printed square cardboard sleeve
    box(0.42, 0.024, 0.42, '#e8dcc6', { at: [0, 0.018, -0.05] }),
    box(0.424, 0.026, 0.07, '#4f6d7a', { at: [0, 0.019, -0.22] }),
    // Glossy black vinyl record peeking halfway out toward +Z
    cylinder(0.195, 0.195, 0.016, 16, '#232020', { at: [0, 0.036, 0.08] }),
    // Subtle groove highlight ring
    torus(0.145, 0.008, 4, 16, '#383432', { at: [0, 0.044, 0.08], rot: [Math.PI / 2, 0, 0] }),
    // Colored center label
    cylinder(0.068, 0.068, 0.02, 12, labelHex, { at: [0, 0.038, 0.08] }),
    cylinder(0.014, 0.014, 0.024, 6, '#f4efe4', { at: [0, 0.04, 0.08] }),
  ]);

export const buildFloppyModel = (shellHex: string): SplitArtifactModel =>
  wrap(
    [
      // Classic 3.5" retro shell body + chamfered top-right edge trim
      box(0.37, 0.038, 0.37, shellHex, { at: [0, 0.024, 0] }),
      // Lined cream title sticker (+Z side)
      box(0.255, 0.012, 0.165, '#f4eee0', { at: [0, 0.045, 0.075] }),
      box(0.2, 0.013, 0.014, '#c77f62', { at: [0, 0.046, 0.035] }),
      box(0.2, 0.013, 0.01, '#8fa3b0', { at: [0, 0.046, 0.08] }),
      box(0.16, 0.013, 0.01, '#8fa3b0', { at: [-0.02, 0.046, 0.115] }),
      // Corner write-protect dark tab
      box(0.035, 0.042, 0.035, '#2b323a', { at: [-0.145, 0.024, 0.145] }),
    ],
    [
      // Sliding silver metal shutter (-Z edge)
      box(0.18, 0.016, 0.118, '#c5cdd4', { at: [0.02, 0.044, -0.125] }),
      box(0.035, 0.018, 0.075, '#4c545c', { at: [0.055, 0.045, -0.125] }),
    ],
  );

// ---------- Hero Musical & Archive Furniture (canonical +Z forward) ----------

export const buildVinylPlatterGeo = (labelHex: string): THREE.BufferGeometry =>
  mergeParts([
    cylinder(0.27, 0.27, 0.02, 16, '#232020', { at: [0, 0, 0] }),
    torus(0.21, 0.008, 4, 16, '#393533', { at: [0, 0.01, 0], rot: [Math.PI / 2, 0, 0] }),
    cylinder(0.095, 0.095, 0.024, 12, labelHex, { at: [0, 0.002, 0] }),
    cylinder(0.016, 0.016, 0.03, 6, '#f4efe4', { at: [0, 0.004, 0] }),
  ]);

/** Closed double-walled flared exponential brass horn profile for solid LatheGeometry from all angles. */
const HORN_PROFILE: ReadonlyArray<readonly [number, number]> = [
  // Outer wall (bottom throat -> flared rim)
  [0.032, 0.0],
  [0.048, 0.12],
  [0.095, 0.24],
  [0.185, 0.36],
  [0.305, 0.46],
  // Rolled rim -> inner bell wall returning down into throat
  [0.278, 0.472],
  [0.155, 0.34],
  [0.072, 0.2],
  [0.022, 0.04],
];

export const buildGramophoneModel = (): SplitArtifactModel => {
  const mahog = '#6f4328';
  const mahogHi = '#8d5b38';
  const panel = '#59331d';
  const brass = '#dfb562';
  const brassDeep = '#c49641';

  return wrap(
    [
      // Stepped wooden plinth base
      box(0.88, 0.09, 0.78, panel, { at: [0, 0.045, 0] }),
      // Main mahogany cabinet
      box(0.76, 0.48, 0.66, mahog, { at: [0, 0.33, 0] }),
      // Recessed decorative side & front panels
      box(0.6, 0.34, 0.03, panel, { at: [0, 0.33, 0.335] }),
      box(0.6, 0.34, 0.03, panel, { at: [0, 0.33, -0.335] }),
      box(0.03, 0.34, 0.5, panel, { at: [-0.385, 0.33, 0] }),
      box(0.03, 0.34, 0.5, panel, { at: [0.385, 0.33, 0] }),
      // Beveled upper deck cap
      box(0.86, 0.08, 0.76, mahogHi, { at: [0, 0.61, 0] }),
      // Stepped platter rim mat
      cylinder(0.3, 0.315, 0.035, 16, '#2e2a28', { at: [0.02, 0.668, 0.04] }),
      // Wooden crank handle grip on +X side
      cylinder(0.022, 0.022, 0.09, 6, mahogHi, { at: [0.51, 0.32, 0.08], rot: [0, 0, Math.PI / 2] }),
    ],
    [
      // Front brass nameplate & knob (+Z)
      box(0.18, 0.075, 0.028, brass, { at: [0, 0.33, 0.355] }),
      box(0.046, 0.046, 0.036, brass, { at: [0, 0.33, 0.375], rot: [0, Math.PI / 4, Math.PI / 4] }),
      // Side brass crank shaft & arm (+X)
      cylinder(0.016, 0.016, 0.1, 5, brassDeep, { at: [0.43, 0.34, 0.02], rot: [0, 0, Math.PI / 2] }),
      box(0.026, 0.085, 0.026, brass, { at: [0.47, 0.32, 0.045], rot: [0.55, 0, 0] }),
      // Turntable center spindle post
      cylinder(0.018, 0.022, 0.085, 5, brass, { at: [0.02, 0.715, 0.04] }),
      // Rear brass horn bracket & arched neck
      cylinder(0.068, 0.09, 0.08, 6, brassDeep, { at: [-0.2, 0.69, -0.18] }),
      cylinder(0.042, 0.056, 0.32, 6, brassDeep, { at: [-0.2, 0.86, -0.18], rot: [0.16, 0, -0.06] }),
      // Angled tonearm resting toward the vinyl record
      cylinder(0.016, 0.02, 0.28, 5, brass, { at: [-0.08, 0.74, -0.06], rot: [Math.PI / 2 - 0.14, 0, -0.68] }),
      box(0.042, 0.032, 0.06, brassDeep, { at: [0.03, 0.71, 0.02], rot: [0, 0.68, 0] }),
      // TRUE gracefully flared curved brass horn (LatheGeometry) opening forward (+Z)!
      lathe(HORN_PROFILE, 10, brass, { at: [-0.2, 1.0, -0.14], rot: [1.15, 0, -0.08] }),
    ],
  );
};

export const buildPianoModel = (): SplitArtifactModel => {
  const mahog = '#5c3622';
  const mahogHi = '#7a4b30';
  const mahogDark = '#402415';
  const whiteKeys = Array.from({ length: 10 }, (_, i) =>
    box(0.098, 0.048, 0.255, '#fbf7ee', { at: [-0.495 + i * 0.11, 0.722, 0.22] }),
  );
  // Classic 2-3-2 black sharp key grouping
  const blackIdx = [0, 1, 3, 4, 5, 7, 8];
  const blackKeys = blackIdx.map((i) =>
    box(0.056, 0.052, 0.15, '#221e1d', { at: [-0.44 + i * 0.11, 0.748, 0.168] }),
  );

  return wrap(
    [
      // Upright back cabinet (-Z back)
      box(1.38, 1.18, 0.36, mahog, { at: [0, 0.59, -0.14] }),
      // Base toe kick
      box(1.42, 0.1, 0.44, mahogDark, { at: [0, 0.05, -0.12] }),
      // Top crown molding lid trim
      box(1.46, 0.085, 0.46, mahogHi, { at: [0, 1.21, -0.12] }),
      // Recessed front decorative upper panel
      box(1.18, 0.34, 0.04, mahogDark, { at: [0, 0.96, 0.03] }),
      // Protruding keybed base (+Z forward)
      box(1.34, 0.1, 0.36, mahogHi, { at: [0, 0.65, 0.18] }),
      // Matching left & right side cheek blocks
      box(0.11, 0.18, 0.38, mahog, { at: [-0.635, 0.71, 0.18] }),
      box(0.11, 0.18, 0.38, mahog, { at: [0.635, 0.71, 0.18] }),
      // Tapered front legs supporting keybed corners
      box(0.095, 0.62, 0.095, mahog, { at: [-0.6, 0.31, 0.28] }),
      box(0.095, 0.62, 0.095, mahog, { at: [0.6, 0.31, 0.28] }),
      // Sheet-music rack ledge + crisp white sheet page!
      box(0.56, 0.035, 0.085, mahogHi, { at: [0, 0.84, 0.085] }),
      box(0.36, 0.27, 0.018, '#faf4e6', { at: [0, 0.985, 0.07], rot: [-0.14, 0, 0] }),
      box(0.26, 0.014, 0.02, '#62564e', { at: [0, 1.04, 0.072], rot: [-0.14, 0, 0] }),
      box(0.26, 0.014, 0.02, '#62564e', { at: [0, 0.99, 0.079], rot: [-0.14, 0, 0] }),
      box(0.22, 0.014, 0.02, '#62564e', { at: [-0.02, 0.94, 0.086], rot: [-0.14, 0, 0] }),
      ...whiteKeys,
      ...blackKeys,
    ],
    [
      // Two tiny brass foot pedals at the base (+Z)
      box(0.055, 0.036, 0.11, '#dfb562', { at: [-0.11, 0.068, 0.08] }),
      box(0.055, 0.036, 0.11, '#dfb562', { at: [0.11, 0.068, 0.08] }),
      // Tiny brass fallboard emblem strip
      box(0.18, 0.02, 0.02, '#dfb562', { at: [0, 0.78, 0.055] }),
    ],
  );
};

const SPINE_COLORS = ['#9b4d3f', '#4d6d82', '#5b8259', '#c48f3e', '#7e5a8c', '#b56e57'];

export const buildBookshelfModel = (count: number): SplitArtifactModel => {
  const oak = '#7d5234';
  const oakHi = '#9c6e46';
  const back = '#442e1e';
  const solid: THREE.BufferGeometry[] = [
    // Plinth base
    box(1.38, 0.1, 0.5, back, { at: [0, 0.05, -0.02] }),
    // Thick vertical side panels
    box(0.1, 1.48, 0.46, oak, { at: [-0.63, 0.79, -0.02] }),
    box(0.1, 1.48, 0.46, oak, { at: [0.63, 0.79, -0.02] }),
    // Recessed dark backing (-Z back, open front +Z)
    box(1.18, 1.42, 0.05, back, { at: [0, 0.79, -0.22] }),
    // Three inner shelves (plus bottom base floor)
    box(1.18, 0.055, 0.42, oakHi, { at: [0, 0.125, -0.01] }),
    box(1.18, 0.055, 0.42, oakHi, { at: [0, 0.55, -0.01] }),
    box(1.18, 0.055, 0.42, oakHi, { at: [0, 0.98, -0.01] }),
    box(1.18, 0.055, 0.42, oakHi, { at: [0, 1.42, -0.01] }),
    // Beveled crown molding cornice
    box(1.46, 0.095, 0.54, oakHi, { at: [0, 1.54, 0] }),
  ];

  const brass: THREE.BufferGeometry[] = [
    box(0.22, 0.04, 0.02, '#dfb562', { at: [0, 1.54, 0.275] }),
  ];

  const capped = Math.max(0, Math.min(6, count));
  for (let i = 0; i < capped; i += 1) {
    const shelfIdx = i < 2 ? 0 : i < 4 ? 1 : 2;
    const col = i % 2;
    const baseY = shelfIdx === 0 ? 0.153 : shelfIdx === 1 ? 0.578 : 1.008;
    const x = -0.34 + col * 0.42;
    const h = 0.29 + (i % 3) * 0.04;
    const tilt = i % 2 === 1 ? -0.14 : 0.06;
    solid.push(
      // Main colored book spine / vinyl sleeve facing +Z
      box(0.11, h, 0.28, SPINE_COLORS[i % SPINE_COLORS.length]!, { at: [x, baseY + h / 2, 0.02], rot: [0, 0, tilt] }),
      // Neighboring slim companion spine
      box(0.08, h * 0.88, 0.26, SPINE_COLORS[(i + 2) % SPINE_COLORS.length]!, { at: [x + 0.105, baseY + h * 0.44, 0.015] }),
    );
  }
  if (capped > 0 && capped < 6) {
    const lastShelf = capped <= 2 ? 0 : capped <= 4 ? 1 : 2;
    const baseY = lastShelf === 0 ? 0.153 : lastShelf === 1 ? 0.578 : 1.008;
    brass.push(box(0.04, 0.16, 0.18, '#c89b44', { at: [0.34, baseY + 0.08, 0.04] }));
  }
  return wrap(solid, brass);
};

export const buildLecternModel = (bookCoverHex: string | null, pageHex: string): SplitArtifactModel => {
  const oak = '#7d5436';
  const oakHi = '#9c6e46';
  const dark = '#5a3a24';

  const solid: THREE.BufferGeometry[] = [
    // Cross-foot stability base
    box(0.66, 0.075, 0.22, dark, { at: [0, 0.038, 0] }),
    box(0.22, 0.075, 0.62, dark, { at: [0, 0.038, 0] }),
    box(0.32, 0.08, 0.3, oak, { at: [0, 0.095, 0] }),
    // Tapered pedestal column
    cylinder(0.088, 0.125, 0.84, 6, oak, { at: [0, 0.54, 0] }),
    // Slanted reading desk tilted down toward +Z reader
    box(0.76, 0.065, 0.54, oakHi, { at: [0, 0.99, 0.03], rot: [0.36, 0, 0] }),
    // Raised front book-stop lip (+Z edge of slanted desk)
    box(0.76, 0.055, 0.055, dark, { at: [0, 0.92, 0.28], rot: [0.36, 0, 0] }),
  ];

  const brass: THREE.BufferGeometry[] = [
    cylinder(0.115, 0.115, 0.045, 6, '#dfb562', { at: [0, 0.62, 0] }),
    cylinder(0.11, 0.11, 0.04, 6, '#dfb562', { at: [0, 0.91, 0] }),
  ];

  if (bookCoverHex) {
    solid.push(
      // Open leather cover
      box(0.58, 0.025, 0.4, bookCoverHex, { at: [0, 1.035, 0.04], rot: [0.36, 0, 0] }),
      // Curved double-page cream parchment wings
      box(0.255, 0.042, 0.365, pageHex, { at: [-0.132, 1.058, 0.04], rot: [0.36, 0, 0.09] }),
      box(0.255, 0.042, 0.365, pageHex, { at: [0.132, 1.058, 0.04], rot: [0.36, 0, -0.09] }),
      // Crimson ribbon bookmark trailing cleanly down toward +Z lip
      box(0.032, 0.014, 0.22, '#c8423f', { at: [0.02, 1.02, 0.17], rot: [0.36, 0, 0] }),
    );
  }
  return wrap(solid, brass);
};

export const buildArchiveDeskModel = (): SplitArtifactModel =>
  wrap(
    [
      // Four tapered slightly splayed legs
      cylinder(0.045, 0.06, 0.68, 6, '#62422c', { at: [-0.64, 0.34, -0.32], rot: [-0.04, 0, 0.04] }),
      cylinder(0.045, 0.06, 0.68, 6, '#62422c', { at: [0.64, 0.34, -0.32], rot: [-0.04, 0, -0.04] }),
      cylinder(0.045, 0.06, 0.68, 6, '#62422c', { at: [-0.64, 0.34, 0.32], rot: [0.04, 0, 0.04] }),
      cylinder(0.045, 0.06, 0.68, 6, '#62422c', { at: [0.64, 0.34, 0.32], rot: [0.04, 0, -0.04] }),
      // Apron rail & beveled tabletop
      box(1.32, 0.08, 0.68, '#714d33', { at: [0, 0.65, 0] }),
      box(1.56, 0.075, 0.88, '#9b6e47', { at: [0, 0.72, 0] }),
      // Recessed desk blotter pad (+Z working edge)
      box(0.68, 0.018, 0.42, '#355c50', { at: [-0.06, 0.764, 0.14] }),
      box(0.24, 0.016, 0.28, '#f5edd9', { at: [-0.06, 0.775, 0.14], rot: [0, -0.06, 0] }),
      // Neatly stacked pigeonhole cubbies along rear edge (-Z)
      box(1.48, 0.26, 0.22, '#7d5638', { at: [0, 0.885, -0.31] }),
      box(0.035, 0.24, 0.2, '#5a3b25', { at: [-0.36, 0.885, -0.22] }),
      box(0.035, 0.24, 0.2, '#5a3b25', { at: [0, 0.885, -0.22] }),
      box(0.035, 0.24, 0.2, '#5a3b25', { at: [0.36, 0.885, -0.22] }),
      // Rolled scroll & stacked books
      cylinder(0.032, 0.032, 0.22, 6, '#f2e8cf', { at: [-0.52, 0.82, -0.18], rot: [0, 0, Math.PI / 2] }),
      box(0.28, 0.065, 0.22, '#9b4d3f', { at: [-0.52, 0.79, 0.06] }),
      box(0.25, 0.055, 0.19, '#4d6d82', { at: [-0.5, 0.848, 0.05], rot: [0, 0.22, 0] }),
      // Warm glowing green-glass banker's lamp shade on right corner
      cylinder(0.11, 0.14, 0.09, 6, '#398063', { at: [0.46, 1.08, -0.04], rot: [0.22, 0, 0] }),
    ],
    [
      // Brass banker's reading lamp base & stem
      cylinder(0.075, 0.095, 0.045, 8, '#dfb562', { at: [0.46, 0.78, -0.04] }),
      cylinder(0.018, 0.022, 0.28, 6, '#c89b44', { at: [0.46, 0.92, -0.08], rot: [0.16, 0, 0] }),
    ],
  );

// ---------- Craft, Survival & Plaza Fixtures (canonical +Z forward) ----------

export const buildCookingStoveModel = (): SplitArtifactModel =>
  wrap(
    [
      // Cobblestone / terracotta masonry hearth base
      box(0.92, 0.12, 0.82, '#8b8378', { at: [0, 0.06, 0] }),
      box(0.84, 0.64, 0.74, '#b8684b', { at: [0, 0.44, 0] }),
      // Corner masonry stones
      box(0.14, 0.66, 0.14, '#9b9185', { at: [-0.39, 0.44, 0.34] }),
      box(0.14, 0.66, 0.14, '#9b9185', { at: [0.39, 0.44, 0.34] }),
      // Beveled iron stovetop plate
      box(0.92, 0.075, 0.8, '#3f3d3c', { at: [0, 0.79, 0] }),
      // Arched dark firebox opening facing +Z
      box(0.46, 0.36, 0.08, '#231e1b', { at: [0, 0.32, 0.355] }),
      cylinder(0.23, 0.23, 0.08, 8, '#231e1b', { at: [0, 0.5, 0.355], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.65] }),
      // Glowing ember bed inside grate
      box(0.36, 0.08, 0.09, '#e06b34', { at: [0, 0.22, 0.358] }),
      // Tapered chimney pipe on rear-right (-Z) + rain cap
      cylinder(0.08, 0.11, 0.72, 7, '#4e4c4a', { at: [0.24, 1.15, -0.22] }),
      cone(0.16, 0.09, 7, '#3a3836', { at: [0.24, 1.56, -0.22] }),
      // Tiny cast-iron stewpot resting on burner top
      cylinder(0.18, 0.16, 0.18, 8, '#363433', { at: [-0.14, 0.91, 0.06] }),
      cylinder(0.19, 0.19, 0.035, 8, '#4e4b49', { at: [-0.14, 1.01, 0.06] }),
      pebble(0.032, 5, 4, '#2a2827', { at: [-0.14, 1.045, 0.06] }),
    ],
    [
      // Brass pot lid knob & oven grate trim bars
      box(0.04, 0.24, 0.03, '#c89b44', { at: [-0.1, 0.34, 0.4] }),
      box(0.04, 0.24, 0.03, '#c89b44', { at: [0.1, 0.34, 0.4] }),
    ],
  );

export const buildWorkbenchModel = (): SplitArtifactModel =>
  wrap(
    [
      // Sturdy braced A-frame/crossbar legs
      box(0.11, 0.72, 0.11, '#6b472b', { at: [-0.58, 0.36, -0.26] }),
      box(0.11, 0.72, 0.11, '#6b472b', { at: [0.58, 0.36, -0.26] }),
      box(0.11, 0.72, 0.11, '#6b472b', { at: [-0.58, 0.36, 0.26] }),
      box(0.11, 0.72, 0.11, '#6b472b', { at: [0.58, 0.36, 0.26] }),
      box(1.12, 0.075, 0.08, '#7c5333', { at: [0, 0.22, -0.26] }),
      box(1.12, 0.075, 0.08, '#7c5333', { at: [0, 0.22, 0.26] }),
      box(0.08, 0.075, 0.48, '#7c5333', { at: [-0.58, 0.22, 0] }),
      box(0.08, 0.075, 0.48, '#7c5333', { at: [0.58, 0.22, 0] }),
      // Lower wooden plank shelf
      box(1.06, 0.045, 0.44, '#926742', { at: [0, 0.27, 0] }),
      // Heavy butcher-block tabletop with subtle grid inlay planks
      box(1.48, 0.1, 0.82, '#aa7b4c', { at: [0, 0.76, 0] }),
      box(1.42, 0.014, 0.12, '#be8e5b', { at: [0, 0.816, -0.24] }),
      box(1.42, 0.014, 0.12, '#be8e5b', { at: [0, 0.816, 0] }),
      box(1.42, 0.014, 0.12, '#be8e5b', { at: [0, 0.816, 0.24] }),
      // Side wooden vise jaw (+X edge)
      box(0.09, 0.14, 0.34, '#6b472b', { at: [0.79, 0.73, 0.12] }),
      // Miniature hammer & hand saw resting neatly on corner
      cylinder(0.02, 0.022, 0.32, 5, '#c49560', { at: [-0.36, 0.835, 0.14], rot: [Math.PI / 2, 0, -0.5] }),
      box(0.11, 0.065, 0.065, '#596068', { at: [-0.28, 0.84, 0.02], rot: [0, 0.5, 0] }),
      box(0.32, 0.014, 0.09, '#9ba3ab', { at: [0.34, 0.825, -0.14], rot: [0, -0.28, 0] }),
      box(0.1, 0.036, 0.09, '#a64d3b', { at: [0.49, 0.832, -0.18], rot: [0, -0.28, 0] }),
    ],
    [
      // Brass vise screw rod & handle
      cylinder(0.022, 0.022, 0.16, 6, '#dfb562', { at: [0.88, 0.73, 0.12], rot: [0, 0, Math.PI / 2] }),
      cylinder(0.015, 0.015, 0.18, 6, '#c89b44', { at: [0.94, 0.73, 0.12], rot: [0.4, 0, 0] }),
    ],
  );

export const buildEspressoMachineModel = (): SplitArtifactModel =>
  wrap(
    [
      // Warm wooden cafe counter stand
      box(0.84, 0.82, 0.58, '#8a5d3a', { at: [0, 0.41, 0] }),
      box(0.92, 0.08, 0.66, '#efe5d3', { at: [0, 0.85, 0] }),
      // Cream & sage espresso housing
      box(0.56, 0.44, 0.4, '#4c6e66', { at: [-0.04, 1.11, -0.04] }),
      box(0.58, 0.07, 0.42, '#ded2bd', { at: [-0.04, 1.36, -0.04] }),
      // Drip grate tray (+Z front)
      box(0.5, 0.04, 0.18, '#383838', { at: [-0.04, 0.91, 0.2] }),
      // Tiny white ceramic espresso cup resting on tray
      cylinder(0.058, 0.044, 0.09, 8, '#faf6ee', { at: [-0.04, 0.975, 0.2] }),
      // Portafilter handle projecting forward-left
      cylinder(0.018, 0.022, 0.16, 6, '#3a271c', { at: [-0.02, 1.1, 0.24], rot: [Math.PI / 2, 0, 0.25] }),
    ],
    [
      // Brass group head, steam wand & cup rail
      cylinder(0.068, 0.072, 0.06, 8, '#dfb562', { at: [-0.04, 1.12, 0.17] }),
      cylinder(0.014, 0.014, 0.18, 6, '#dfb562', { at: [0.18, 1.07, 0.18], rot: [0.22, 0, -0.1] }),
      box(0.52, 0.04, 0.02, '#c89b44', { at: [-0.04, 1.41, 0.14] }),
    ],
  );

export const buildEaselModel = (): SplitArtifactModel =>
  wrap([
    // Splayed front wooden tripod legs & rear kickstand
    cylinder(0.028, 0.036, 1.35, 5, '#9d7047', { at: [-0.26, 0.65, 0.08], rot: [0.14, 0, -0.14] }),
    cylinder(0.028, 0.036, 1.35, 5, '#9d7047', { at: [0.26, 0.65, 0.08], rot: [0.14, 0, 0.14] }),
    cylinder(0.026, 0.034, 1.28, 5, '#7e5635', { at: [0, 0.6, -0.28], rot: [-0.34, 0, 0] }),
    // Canvas shelf ledge
    box(0.74, 0.048, 0.09, '#7e5635', { at: [0, 0.72, 0.09], rot: [0.14, 0, 0] }),
    // Framed painted canvas facing +Z
    box(0.68, 0.54, 0.045, '#b88c5e', { at: [0, 1.01, 0.06], rot: [0.14, 0, 0] }),
    box(0.6, 0.46, 0.052, '#f4efe2', { at: [0, 1.01, 0.065], rot: [0.14, 0, 0] }),
    // Miniature painted sunset sky, meadow, and sun strokes
    box(0.56, 0.2, 0.056, '#7cb8d4', { at: [0, 1.12, 0.054], rot: [0.14, 0, 0] }),
    box(0.56, 0.2, 0.056, '#7ab86b', { at: [0, 0.9, 0.085], rot: [0.14, 0, 0] }),
    speck(0.06, '#f4c762', { at: [0.14, 1.13, 0.075] }),
  ]);

export const buildBallotBoxModel = (): SplitArtifactModel =>
  wrap(
    [
      // Tapered oak pedestal stand
      box(0.56, 0.08, 0.5, '#6b492e', { at: [0, 0.04, 0] }),
      box(0.24, 0.66, 0.24, '#8c603c', { at: [0, 0.4, 0] }),
      // Chamfered ballot box cabinet + beveled cap
      box(0.62, 0.42, 0.52, '#557282', { at: [0, 0.92, 0] }),
      box(0.68, 0.065, 0.58, '#7a5235', { at: [0, 1.15, 0] }),
      // Recessed dark ballot slot on top
      box(0.3, 0.04, 0.055, '#1e1a18', { at: [0, 1.185, 0] }),
      // Tiny paper ballot peeking out
      box(0.18, 0.16, 0.018, '#fbf6ea', { at: [0.03, 1.24, 0], rot: [0, 0, 0.22] }),
    ],
    [
      // Brass emblem badge & padlock plate on +Z front
      box(0.16, 0.12, 0.025, '#dfb562', { at: [0, 0.92, 0.27] }),
    ],
  );

export const buildCampfireModel = (): SplitArtifactModel => {
  const stoneColors = ['#8c857d', '#9e978e', '#766f68', '#a8a097'];
  const stones = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const r = 0.52 + (i % 2) * 0.03;
    return pebble(0.145 + (i % 3) * 0.015, 5, 4, stoneColors[i % stoneColors.length]!, {
      at: [Math.cos(a) * r, 0.09, Math.sin(a) * r],
      scale: [1.15, 0.72, 0.92],
      rot: [0, a, 0],
    });
  });
  return wrap([
    // Ash pit ground pad
    cylinder(0.5, 0.52, 0.04, 8, '#3f3631', { at: [0, 0.02, 0] }),
    ...stones,
    // Crossed charred timber logs
    cylinder(0.068, 0.075, 0.62, 6, '#4b3324', { at: [0, 0.14, 0], rot: [0.1, 0.4, 1.32] }),
    cylinder(0.068, 0.075, 0.62, 6, '#3e291c', { at: [0, 0.16, 0], rot: [1.3, 0.55, 0.25] }),
    cylinder(0.055, 0.065, 0.52, 6, '#5a3d2a', { at: [0.02, 0.18, -0.02], rot: [-1.1, -0.4, 0.4] }),
    // Glowing ember core
    pebble(0.16, 5, 3, '#ff7733', { at: [0, 0.1, 0], scale: [1, 0.45, 1] }),
  ]);
};

export const buildTableModel = (topHex = '#a67749'): SplitArtifactModel =>
  wrap([
    // Four tapered splayed legs
    cylinder(0.045, 0.058, 0.72, 6, '#6f4c32', { at: [-0.56, 0.36, -0.32], rot: [-0.04, 0, 0.04] }),
    cylinder(0.045, 0.058, 0.72, 6, '#6f4c32', { at: [0.56, 0.36, -0.32], rot: [-0.04, 0, -0.04] }),
    cylinder(0.045, 0.058, 0.72, 6, '#6f4c32', { at: [-0.56, 0.36, 0.32], rot: [0.04, 0, 0.04] }),
    cylinder(0.045, 0.058, 0.72, 6, '#6f4c32', { at: [0.56, 0.36, 0.32], rot: [0.04, 0, -0.04] }),
    // Beveled tabletop & table runner
    box(1.44, 0.085, 0.9, topHex, { at: [0, 0.75, 0] }),
    box(0.42, 0.022, 0.94, '#c86a52', { at: [0, 0.8, 0] }),
    // Cute ceramic teapot & teacup centerpiece
    pebble(0.1, 6, 4, '#f6eee0', { at: [0, 0.89, -0.04], scale: [1.1, 0.88, 1.1] }),
    cylinder(0.042, 0.036, 0.068, 6, '#f6eee0', { at: [0.28, 0.84, 0.14] }),
    cylinder(0.042, 0.036, 0.068, 6, '#e2efe6', { at: [-0.28, 0.84, -0.14] }),
  ]);

export const buildStorageChestModel = (primaryHex = '#9a6a43', locked = false): SplitArtifactModel =>
  wrap(
    [
      // Solid timber chest body
      box(0.86, 0.46, 0.62, primaryHex, { at: [0, 0.23, 0] }),
      // Arched half-cylinder barrel lid!
      cylinder(0.31, 0.31, 0.88, 8, '#7a5233', { at: [0, 0.46, 0], rot: [0, 0, Math.PI / 2], scale: [0.75, 1, 1] }),
      // Banded iron reinforcement straps
      box(0.075, 0.48, 0.65, '#3b3c40', { at: [-0.32, 0.24, 0] }),
      box(0.075, 0.48, 0.65, '#3b3c40', { at: [0.32, 0.24, 0] }),
      cylinder(0.328, 0.328, 0.075, 8, '#3b3c40', { at: [-0.32, 0.46, 0], rot: [0, 0, Math.PI / 2], scale: [0.75, 1, 1] }),
      cylinder(0.328, 0.328, 0.075, 8, '#3b3c40', { at: [0.32, 0.46, 0], rot: [0, 0, Math.PI / 2], scale: [0.75, 1, 1] }),
    ],
    [
      // Gleaming brass clasp / lock on +Z front
      box(0.14, 0.16, 0.055, locked ? '#cf5448' : '#dfb562', { at: [0, 0.44, 0.325] }),
    ],
  );

export const buildChairModel = (woodHex = '#9c6e46'): SplitArtifactModel =>
  wrap([
    // Four tapered splayed legs
    cylinder(0.032, 0.04, 0.46, 5, '#6b472b', { at: [-0.21, 0.23, -0.19] }),
    cylinder(0.032, 0.04, 0.46, 5, '#6b472b', { at: [0.21, 0.23, -0.19] }),
    cylinder(0.032, 0.04, 0.46, 5, '#6b472b', { at: [-0.21, 0.23, 0.19] }),
    cylinder(0.032, 0.04, 0.46, 5, '#6b472b', { at: [0.21, 0.23, 0.19] }),
    // Beveled wooden seat
    box(0.52, 0.065, 0.5, woodHex, { at: [0, 0.47, 0] }),
    // Slatted backrest on -Z side (canonical +Z forward!)
    box(0.055, 0.44, 0.055, '#6b472b', { at: [-0.21, 0.7, -0.22], rot: [-0.1, 0, 0] }),
    box(0.055, 0.44, 0.055, '#6b472b', { at: [0.21, 0.7, -0.22], rot: [-0.1, 0, 0] }),
    box(0.46, 0.11, 0.05, woodHex, { at: [0, 0.85, -0.24], rot: [-0.1, 0, 0] }),
    box(0.46, 0.08, 0.045, woodHex, { at: [0, 0.68, -0.22], rot: [-0.1, 0, 0] }),
  ]);

export const buildStoolModel = (woodHex = '#9c6e46'): SplitArtifactModel =>
  wrap([
    cylinder(0.22, 0.2, 0.07, 8, woodHex, { at: [0, 0.45, 0] }),
    cylinder(0.028, 0.036, 0.46, 5, '#6b472b', { at: [-0.14, 0.22, -0.14], rot: [-0.12, 0, 0.12] }),
    cylinder(0.028, 0.036, 0.46, 5, '#6b472b', { at: [0.14, 0.22, -0.14], rot: [-0.12, 0, -0.12] }),
    cylinder(0.028, 0.036, 0.46, 5, '#6b472b', { at: [-0.14, 0.22, 0.14], rot: [0.12, 0, 0.12] }),
    cylinder(0.028, 0.036, 0.46, 5, '#6b472b', { at: [0.14, 0.22, 0.14], rot: [0.12, 0, -0.12] }),
  ]);

/** Small warm loaf used for visible deterministic bread output on cooking surfaces. */
export const buildBreadModel = (): SplitArtifactModel =>
  wrap([
    pebble(0.18, 8, 6, '#c98a45', { at: [0, 0.11, 0], scale: [1.35, 0.72, 1.0] }),
    pebble(0.15, 8, 6, '#e0a55a', { at: [0, 0.17, 0], scale: [1.2, 0.52, 0.88] }),
    pebble(0.07, 6, 4, '#f0c987', { at: [-0.08, 0.225, 0.02], scale: [1.1, 0.35, 0.8] }),
    box(0.03, 0.02, 0.2, '#9e6430', { at: [0, 0.252, 0], rot: [0, 0.3, 0] }),
    box(0.03, 0.02, 0.18, '#9e6430', { at: [0.08, 0.225, 0.02], rot: [0, 0.55, 0] }),
    box(0.03, 0.02, 0.16, '#9e6430', { at: [-0.08, 0.225, 0.02], rot: [0, -0.1, 0] }),
  ]);

const HERO_CATALOG_IDS = new Set([
  'upright_piano', 'piano',
  'cooking_stove', 'smelter',
  'craft_workbench', 'workbench',
  'espresso_machine', 'coffee_machine',
  'painting_easel', 'easel',
  'ballot_box',
  'campfire_hearth',
  'party_table', 'table',
  'journal_desk',
  'library_bookshelf',
  'storage_chest',
  'chair',
  'stool',
]);

export const hasCatalogHeroModel = (catalogId?: string): boolean =>
  !!catalogId && HERO_CATALOG_IDS.has(catalogId);

/** Lookup curated handcrafted model builder by catalogId / station kind; returns null for custom micro-sculpts. */
export const buildCatalogHeroModel = (catalogId?: string, colorHex?: string): SplitArtifactModel | null => {
  const tint = colorHex && /^#[0-9a-f]{6}$/i.test(colorHex) ? colorHex : undefined;
  switch (catalogId) {
    case 'upright_piano':
    case 'piano':
      return buildPianoModel();
    case 'cooking_stove':
    case 'smelter':
      return buildCookingStoveModel();
    case 'craft_workbench':
    case 'workbench':
      return buildWorkbenchModel();
    case 'espresso_machine':
    case 'coffee_machine':
      return buildEspressoMachineModel();
    case 'painting_easel':
    case 'easel':
      return buildEaselModel();
    case 'ballot_box':
      return buildBallotBoxModel();
    case 'campfire_hearth':
      return buildCampfireModel();
    case 'party_table':
    case 'table':
      return buildTableModel(tint);
    case 'journal_desk':
      return buildArchiveDeskModel();
    case 'library_bookshelf':
      return buildBookshelfModel(4);
    case 'storage_chest':
      return buildStorageChestModel(tint);
    case 'chair':
      return buildChairModel(tint);
    case 'stool':
      return buildStoolModel(tint);
    default:
      return null;
  }
};
