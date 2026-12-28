import * as THREE from 'three';
import { FONT, wrap } from './textSprite';

/** 牌面尺寸（米） */
export const SIGN_W = 1.22;
export const SIGN_H = 0.5;
const PX_PER_M = 420;
const PADDING = 18;
const MAX_LINES = 4;
/** 字尽量大：从大到小试，直到整段放得下 */
const SIZES = [96, 76, 62, 50, 42] as const;

/** 颜色深的木牌写浅字，浅的写深字 */
const inkFor = (hex: string): string => {
  const { r, g, b } = new THREE.Color(hex);
  return r * 0.3 + g * 0.59 + b * 0.11 > 0.2 ? '#2f2a26' : '#fffaf0';
};

export const signTexture = (text: string, color: string): THREE.CanvasTexture => {
  const canvas = Object.assign(document.createElement('canvas'), { width: SIGN_W * PX_PER_M, height: SIGN_H * PX_PER_M });
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = inkFor(color);
  const [maxWidth, maxHeight] = [canvas.width - PADDING * 2, canvas.height - PADDING * 2];
  const layoutAt = (size: number) => {
    ctx.font = `600 ${size}px ${FONT}`;
    return wrap(ctx, text, { maxWidth, maxLines: MAX_LINES });
  };
  const size = SIZES.find((s) => {
    const lines = layoutAt(s);
    return lines.length * s * 1.2 <= maxHeight && !lines.at(-1)?.endsWith('…');
  }) ?? SIZES.at(-1)!;
  const lines = layoutAt(size);
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * size * 1.2));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};
