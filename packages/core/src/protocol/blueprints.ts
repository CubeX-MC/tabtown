/**
 * Parameterized blueprints shared by both AI Agents (via MCP build_blueprint) and humans.
 * Avoids forcing LLMs to guess raw voxel coordinates while preserving exact material costs and ritual rules.
 */

export type BlueprintId =
  | 'hut'
  | 'tower'
  | 'pavilion'
  | 'plaza_arch'
  | 'lighthouse'
  | 'portal_gate'
  | 'signpost'
  | 'native_cradle';

export interface BlueprintCell {
  dx: number;
  dy: number;
  dz: number;
  material: number;
}

export interface BlueprintSpec {
  id: BlueprintId;
  kind: 'voxel' | 'prefab';
  label: string;
  materialCost: number;
  requiresRitual: boolean;
  defaultColor: string;
}

export const BLUEPRINT_SPECS: Readonly<Record<BlueprintId, BlueprintSpec>> = {
  hut: { id: 'hut', kind: 'voxel', label: 'Timber Hut', materialCost: 28, requiresRitual: false, defaultColor: '#a8683f' },
  tower: { id: 'tower', kind: 'voxel', label: 'Watch Tower', materialCost: 34, requiresRitual: false, defaultColor: '#6f7378' },
  pavilion: { id: 'pavilion', kind: 'voxel', label: 'Tea Pavilion', materialCost: 24, requiresRitual: false, defaultColor: '#4f8a8b' },
  plaza_arch: { id: 'plaza_arch', kind: 'voxel', label: 'Plaza Arch', materialCost: 18, requiresRitual: false, defaultColor: '#c8553d' },
  lighthouse: { id: 'lighthouse', kind: 'prefab', label: 'Lighthouse', materialCost: 48, requiresRitual: true, defaultColor: '#c8553d' },
  portal_gate: { id: 'portal_gate', kind: 'prefab', label: 'Portal Gate', materialCost: 36, requiresRitual: true, defaultColor: '#6fb7b0' },
  native_cradle: { id: 'native_cradle', kind: 'prefab', label: 'Native Cradle', materialCost: 30, requiresRitual: true, defaultColor: '#9a86ff' },
  signpost: { id: 'signpost', kind: 'prefab', label: 'Signpost', materialCost: 4, requiresRitual: false, defaultColor: '#b98a52' },
};

const PALETTE_CODE: Readonly<Record<string, number>> = {
  wood: 1,
  log: 2,
  stone: 3,
  brick: 4,
  white: 5,
  slate: 6,
  glass: 10,
  lamp: 11,
  terracotta: 12,
  bamboo: 13,
};

const materialFrom = (palette: string | undefined, fallback: number): number =>
  palette ? PALETTE_CODE[palette.toLowerCase()] ?? fallback : fallback;

export const blueprintCells = (id: BlueprintId, palette?: string): BlueprintCell[] => {
  const main = materialFrom(palette, id === 'tower' ? 3 : id === 'plaza_arch' ? 4 : 1);
  const roof = id === 'pavilion' ? 6 : id === 'hut' ? 12 : 3;
  const cells: BlueprintCell[] = [];
  const push = (dx: number, dy: number, dz: number, material = main) => cells.push({ dx, dy, dz, material });

  if (id === 'plaza_arch') {
    for (let y = 0; y < 4; y += 1) {
      push(-2, y, 0);
      push(2, y, 0);
    }
    for (let x = -2; x <= 2; x += 1) push(x, 4, 0);
    push(-1, 3, 0, 11);
    push(1, 3, 0, 11);
    return cells;
  }
  if (id === 'pavilion') {
    for (const x of [-2, 2]) for (const z of [-2, 2]) for (let y = 0; y < 3; y += 1) push(x, y, z, 2);
    for (let x = -2; x <= 2; x += 1) for (let z = -2; z <= 2; z += 1) {
      if (Math.abs(x) === 2 || Math.abs(z) === 2) push(x, 3, z, roof);
    }
    push(0, 4, 0, 11);
    return cells;
  }
  if (id === 'tower') {
    for (let y = 0; y < 6; y += 1) {
      for (const x of [0, 1]) for (const z of [0, 1]) push(x, y, z);
    }
    push(0, 6, 0, 11);
    push(1, 6, 1, 11);
    return cells;
  }
  if (id === 'hut') {
    for (let x = 0; x < 4; x += 1) {
      for (let z = 0; z < 4; z += 1) {
        const isEdge = x === 0 || x === 3 || z === 0 || z === 3;
        const isDoor = x === 1 && z === 3;
        if (isEdge && !isDoor) {
          push(x, 0, z);
          push(x, 1, z, x === 2 && z === 0 ? 10 : main);
        }
        push(x, 2, z, roof);
      }
    }
    return cells;
  }
  return cells;
};

export const isBlueprintId = (v: unknown): v is BlueprintId =>
  typeof v === 'string' && Object.hasOwn(BLUEPRINT_SPECS, v);
