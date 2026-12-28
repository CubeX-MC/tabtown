import type { ItemId } from '../../packages/core/src/protocol/items';
import { VOXEL_MATERIALS, type VoxelMatId } from '../../packages/core/src/protocol/voxels';
import { ITEM_VISUALS } from './itemCatalog';
import { COZY_PALETTE } from './palette';

/**
 * Handcrafted procedural 16-bit Pixel Atlas (zero external images).
 * Enforces:
 * - Selective colored outlines (sel-out, never pure #000000)
 * - Consistent top-left warm key light
 * - Integer pixel density: 12×12 items, 16×16 terrain & container tiles
 */

const itemCanvasCache = new Map<ItemId, HTMLCanvasElement>();
const containerCanvasCache = new Map<string, HTMLCanvasElement>();

const makeCanvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
};

const dot = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) => {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
};

export const getItemPixelSprite = (itemId: ItemId): HTMLCanvasElement => {
  const cached = itemCanvasCache.get(itemId);
  if (cached) return cached;
  const spec = ITEM_VISUALS[itemId];
  const [c, ctx] = makeCanvas(12, 12);

  switch (spec.silhouette) {
    case 'log':
      dot(ctx, 1, 4, 10, 5, spec.outline);
      dot(ctx, 2, 5, 8, 3, spec.primary);
      dot(ctx, 2, 5, 8, 1, spec.secondary);
      dot(ctx, 9, 5, 2, 3, '#e8cfa6');
      break;
    case 'block':
      dot(ctx, 2, 2, 8, 8, spec.outline);
      dot(ctx, 3, 3, 6, 6, spec.primary);
      dot(ctx, 3, 3, 5, 2, spec.secondary);
      break;
    case 'lump':
      dot(ctx, 2, 4, 8, 6, spec.outline);
      dot(ctx, 3, 3, 6, 6, spec.primary);
      dot(ctx, 4, 4, 3, 2, spec.secondary);
      break;
    case 'crystal':
      dot(ctx, 5, 1, 2, 10, spec.outline);
      dot(ctx, 3, 3, 6, 6, spec.outline);
      dot(ctx, 5, 2, 2, 8, spec.primary);
      dot(ctx, 4, 4, 4, 4, spec.primary);
      dot(ctx, 5, 3, 1, 3, spec.secondary);
      break;
    case 'pouch':
      dot(ctx, 3, 2, 6, 9, spec.outline);
      dot(ctx, 4, 4, 4, 6, spec.primary);
      dot(ctx, 4, 3, 4, 1, '#e8c45f');
      dot(ctx, 4, 5, 2, 2, spec.secondary);
      break;
    case 'scrap':
      dot(ctx, 2, 3, 8, 6, spec.outline);
      dot(ctx, 3, 4, 6, 4, spec.primary);
      dot(ctx, 3, 4, 3, 1, spec.secondary);
      dot(ctx, 6, 6, 2, 1, '#3b434d');
      break;
    case 'lantern':
      dot(ctx, 4, 1, 4, 2, spec.outline);
      dot(ctx, 3, 3, 6, 8, spec.outline);
      dot(ctx, 4, 4, 4, 5, spec.primary);
      dot(ctx, 5, 5, 2, 3, spec.secondary);
      dot(ctx, 3, 9, 6, 1, COZY_PALETTE.outline.warmUmber);
      break;
    case 'hammer':
      dot(ctx, 2, 2, 8, 4, spec.outline);
      dot(ctx, 3, 3, 6, 2, '#9aa8b5');
      dot(ctx, 5, 5, 2, 6, spec.outline);
      dot(ctx, 5, 6, 1, 4, spec.primary);
      break;
    case 'crowbar':
      dot(ctx, 2, 2, 5, 2, spec.outline);
      dot(ctx, 3, 3, 2, 8, spec.outline);
      dot(ctx, 4, 3, 1, 7, spec.primary);
      dot(ctx, 3, 2, 3, 1, spec.secondary);
      break;
    case 'banner':
      dot(ctx, 2, 1, 2, 10, spec.outline);
      dot(ctx, 4, 2, 6, 5, spec.outline);
      dot(ctx, 4, 3, 5, 3, spec.primary);
      dot(ctx, 4, 3, 4, 1, spec.secondary);
      break;
    case 'crate':
    case 'lockbox':
      dot(ctx, 1, 2, 10, 9, spec.outline);
      dot(ctx, 2, 3, 8, 7, spec.primary);
      dot(ctx, 2, 3, 8, 2, spec.secondary);
      dot(ctx, 2, 6, 8, 1, spec.outline);
      dot(ctx, 5, 5, 2, 3, '#e8c45f');
      break;
    case 'key':
      dot(ctx, 2, 4, 4, 4, spec.outline);
      dot(ctx, 3, 5, 2, 2, spec.primary);
      dot(ctx, 6, 5, 5, 2, spec.outline);
      dot(ctx, 6, 5, 4, 1, spec.primary);
      dot(ctx, 9, 7, 1, 2, spec.outline);
      break;
    case 'token':
      dot(ctx, 2, 2, 8, 8, spec.outline);
      dot(ctx, 3, 3, 6, 6, spec.primary);
      dot(ctx, 4, 4, 4, 4, spec.secondary);
      dot(ctx, 5, 5, 2, 2, spec.primary);
      break;
  }

  itemCanvasCache.set(itemId, c);
  return c;
};

/** Pre-baked 16×16 3/4 oblique container sprite with lock & damage states. */
export const getContainerPixelSprite = (
  kind: 'crate' | 'chest' | 'lockbox',
  opts: { isLocked?: boolean; damageRatio?: number } = {},
): HTMLCanvasElement => {
  const dmgBucket = (opts.damageRatio ?? 0) > 0.65 ? 2 : (opts.damageRatio ?? 0) > 0.25 ? 1 : 0;
  const key = `${kind}:${opts.isLocked ? 'L' : 'U'}:${dmgBucket}`;
  const cached = containerCanvasCache.get(key);
  if (cached) return cached;

  const [c, ctx] = makeCanvas(16, 16);
  const spec = kind === 'lockbox' ? ITEM_VISUALS.lockbox : ITEM_VISUALS.crate;

  // Outline box (3/4 oblique lid + front wall)
  dot(ctx, 1, 2, 14, 13, spec.outline);
  // Lid (top-left warm light)
  dot(ctx, 2, 3, 12, 5, spec.secondary);
  dot(ctx, 2, 3, 11, 1, '#fff3d6');
  // Front wall
  dot(ctx, 2, 8, 12, 6, spec.primary);
  // Iron strap / plank seam
  dot(ctx, 2, 7, 12, 1, spec.outline);
  if (kind === 'crate') {
    dot(ctx, 3, 9, 10, 1, '#9e6d3b');
    dot(ctx, 3, 12, 10, 1, '#8c5d2e');
  } else {
    dot(ctx, 4, 3, 1, 11, spec.outline);
    dot(ctx, 11, 3, 1, 11, spec.outline);
  }
  // Clasp / padlock
  dot(ctx, 6, 7, 4, 4, opts.isLocked ? '#d95b4c' : '#e8c45f');
  dot(ctx, 7, 8, 2, 2, opts.isLocked ? '#3b1d19' : '#fff4c2');

  // Progressive cracks
  if (dmgBucket >= 1) {
    dot(ctx, 3, 9, 2, 1, '#2b2019');
    dot(ctx, 5, 10, 1, 2, '#2b2019');
  }
  if (dmgBucket >= 2) {
    dot(ctx, 9, 4, 1, 3, '#2b2019');
    dot(ctx, 10, 10, 2, 1, '#2b2019');
    dot(ctx, 11, 11, 1, 2, '#2b2019');
  }

  containerCanvasCache.set(key, c);
  return c;
};

const voxelTileCache = new Map<VoxelMatId, HTMLCanvasElement>();

/**
 * 16×16 3/4 oblique pixel tile for every solid voxel material (1..15):
 * visible sunlit top cap + shaded south-facing front wall + sel-out colored outline.
 */
export const getVoxelTileSprite = (matId: VoxelMatId): HTMLCanvasElement => {
  const cached = voxelTileCache.get(matId);
  if (cached) return cached;
  const [c, ctx] = makeCanvas(16, 16);
  const spec = VOXEL_MATERIALS[matId];
  if (matId === 0) return c;

  const outline = matId === 3 || matId === 4 || matId === 8 || matId === 14
    ? COZY_PALETTE.outline.deepNavy
    : matId === 13
      ? COZY_PALETTE.outline.deepForest
      : COZY_PALETTE.outline.warmUmber;

  // Outline border
  dot(ctx, 0, 0, 16, 16, outline);
  // Top oblique face (top-left warm light)
  dot(ctx, 1, 1, 14, 7, spec.color);
  dot(ctx, 1, 1, 13, 1, spec.emissive ? '#fff6d6' : 'rgba(255,248,230,0.45)');
  // South-facing front wall (slightly darker shade)
  dot(ctx, 1, 8, 14, 7, spec.color);
  ctx.fillStyle = 'rgba(35, 25, 18, 0.22)';
  ctx.fillRect(1, 8, 14, 7);

  // Material surface details
  if (matId === 1 || matId === 2) {
    dot(ctx, 1, 4, 14, 1, outline);
    dot(ctx, 1, 11, 14, 1, outline);
  } else if (matId === 3 || matId === 4 || matId === 14) {
    dot(ctx, 8, 1, 1, 7, outline);
    dot(ctx, 4, 8, 1, 7, outline);
    dot(ctx, 11, 8, 1, 7, outline);
    if (matId === 14) dot(ctx, 3, 2, 3, 2, COZY_PALETTE.terrain.sageLight);
  } else if (matId === 7) {
    dot(ctx, 3, 2, 3, 3, '#d9fbff');
    dot(ctx, 9, 9, 3, 2, '#b3f0ff');
  } else if (matId === 9) {
    dot(ctx, 11, 10, 2, 2, '#e8c45f');
  } else if (matId === 10) {
    dot(ctx, 2, 1, 2, 14, '#7d532c');
    dot(ctx, 12, 1, 2, 14, '#7d532c');
    dot(ctx, 2, 4, 12, 2, '#e0b07a');
    dot(ctx, 2, 10, 12, 2, '#e0b07a');
  } else if (matId === 12) {
    dot(ctx, 4, 3, 8, 9, '#fff0b8');
    dot(ctx, 5, 4, 6, 7, '#ffcf66');
  }

  voxelTileCache.set(matId, c);
  return c;
};
