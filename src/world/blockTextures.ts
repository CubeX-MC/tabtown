import * as THREE from 'three';
import type { SurfaceFinishId } from '../../packages/core/src/protocol/primitives';

/**
 * Procedural crisp 16×16 pixel textures for each SurfaceFinishId (`NearestFilter`),
 * tinted dynamically by vertexColors / instanceColor so `color: 0` stays crisp pure white
 * and painted colors dye vividly like stylized Minecraft clay/wood/stone blocks!
 */

const TILE = 16;
const texCache = new Map<SurfaceFinishId, THREE.CanvasTexture>();

const fillBase = (ctx: CanvasRenderingContext2D, rgb: [number, number, number]) => {
  ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  ctx.fillRect(0, 0, TILE, TILE);
};

const drawFinishTile = (ctx: CanvasRenderingContext2D, finish: SurfaceFinishId) => {
  switch (finish) {
    case 0: // matte clay / white plaster: soft bevel highlight + subtle dimples
      fillBase(ctx, [242, 242, 242]);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(0, 0, TILE, 1);
      ctx.fillRect(0, 0, 1, TILE);
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, TILE - 1, TILE, 1);
      ctx.fillRect(TILE - 1, 0, 1, TILE);
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      for (const [x, y] of [[3, 5], [10, 3], [12, 11], [5, 13]]) ctx.fillRect(x!, y!, 2, 1);
      break;
    case 1: // wood plank grain
      fillBase(ctx, [238, 236, 232]);
      for (let y = 0; y < TILE; y += 4) {
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(0, y + 3, TILE, 1);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(0, y, TILE, 1);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.09)';
      ctx.fillRect(4, 0, 1, 4);
      ctx.fillRect(11, 4, 1, 4);
      ctx.fillRect(7, 8, 1, 4);
      ctx.fillRect(2, 12, 1, 4);
      break;
    case 2: // stone / brick mortar seams (softened for refined cozy voxel look)
      fillBase(ctx, [242, 240, 236]);
      ctx.fillStyle = 'rgba(0,0,0,0.095)';
      ctx.fillRect(0, 7, TILE, 1);
      ctx.fillRect(0, 15, TILE, 1);
      ctx.fillRect(7, 0, 1, 8);
      ctx.fillRect(15, 8, 1, 8);
      ctx.fillRect(3, 8, 1, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, 0, 7, 1);
      ctx.fillRect(8, 0, 8, 1);
      ctx.fillRect(4, 8, 11, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.035)';
      ctx.fillRect(2, 3, 2, 2);
      ctx.fillRect(10, 11, 2, 2);
      break;
    case 3: // translucent glass pane with pixel frame + glint
      ctx.clearRect(0, 0, TILE, TILE);
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.fillRect(0, 0, TILE, TILE);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fillRect(0, 0, TILE, 2);
      ctx.fillRect(0, TILE - 2, TILE, 2);
      ctx.fillRect(0, 0, 2, TILE);
      ctx.fillRect(TILE - 2, 0, 2, TILE);
      ctx.fillRect(3, 4, 2, 1);
      ctx.fillRect(4, 3, 2, 1);
      ctx.fillRect(10, 11, 2, 1);
      break;
    case 4: // emissive lantern lattice
      fillBase(ctx, [255, 252, 240]);
      ctx.fillStyle = 'rgba(80,55,30,0.5)';
      ctx.fillRect(0, 0, TILE, 2);
      ctx.fillRect(0, TILE - 2, TILE, 2);
      ctx.fillRect(0, 0, 2, TILE);
      ctx.fillRect(TILE - 2, 0, 2, TILE);
      ctx.fillRect(7, 0, 2, TILE);
      ctx.fillRect(0, 7, TILE, 2);
      break;
    case 5: // water ripple lines
      fillBase(ctx, [235, 245, 250]);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(1, 3, 5, 1);
      ctx.fillRect(9, 7, 5, 1);
      ctx.fillRect(3, 12, 6, 1);
      ctx.fillStyle = 'rgba(0,40,60,0.12)';
      ctx.fillRect(1, 4, 5, 1);
      ctx.fillRect(9, 8, 5, 1);
      break;
    case 6: // metal brushed panel + corner rivets
      fillBase(ctx, [235, 238, 242]);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, 0, TILE, 1);
      ctx.fillRect(0, TILE - 1, TILE, 1);
      ctx.fillRect(0, 0, 1, TILE);
      ctx.fillRect(TILE - 1, 0, 1, TILE);
      for (const [rx, ry] of [[2, 2], [13, 2], [2, 13], [13, 13]]) ctx.fillRect(rx!, ry!, 1, 1);
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.fillRect(1, 1, TILE - 2, 1);
      break;
    case 7: // dappled foliage / grass blades
      fillBase(ctx, [232, 236, 228]);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      for (const [x, y] of [[1, 1], [5, 3], [10, 2], [13, 6], [3, 9], [8, 10], [12, 13], [4, 14]]) {
        ctx.fillRect(x!, y!, 2, 2);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.11)';
      for (const [x, y] of [[3, 2], [8, 5], [14, 1], [1, 12], [6, 13], [11, 8]]) {
        ctx.fillRect(x!, y!, 2, 2);
      }
      break;
  }
};

export const getFinishTexture = (finish: SurfaceFinishId): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const cached = texCache.get(finish);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawFinishTile(ctx, finish);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  texCache.set(finish, tex);
  return tex;
};

export const getFinishMaterialParams = (finish: SurfaceFinishId): THREE.MeshStandardMaterialParameters => {
  const map = getFinishTexture(finish);
  switch (finish) {
    case 3:
      return { ...(map && { map }), transparent: true, opacity: 0.72, roughness: 0.25, metalness: 0.05 };
    case 4:
      return { ...(map && { map }), emissive: '#ffcf7a', emissiveIntensity: 0.75, roughness: 0.4, metalness: 0 };
    case 5:
      return { ...(map && { map }), transparent: true, opacity: 0.76, roughness: 0.2, metalness: 0.08 };
    case 6:
      return { ...(map && { map }), roughness: 0.45, metalness: 0.35 };
    default:
      return { ...(map && { map }), roughness: 0.88, metalness: 0.04 };
  }
};
