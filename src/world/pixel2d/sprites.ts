import type { ArtifactAccessRule, PlacedProp, SemanticArtifact } from '../../types/protocol';
import type { DecayStage } from '../../state/decay';
import type { LayoutItem } from '../layout';
import type { BuildingMeta } from '../townBuildings';
import { darkenHex, lightenHex, OUTLINE, SHADOW_RGBA } from './palette';

/** 1 米 = 16 逻辑像素，所有绘图均对齐整数像素 */
export const PX_PER_M = 16;

const r = (v: number) => Math.round(v);

export const px = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) => {
  ctx.fillStyle = color;
  ctx.fillRect(r(x), r(y), r(w), r(h));
};

/** 统一方向性日照斜影（右下方柔和冷褐影，立即带来 HD-2D 立体景深） */
export const castShadowPoly = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, dx = 18, dy = 14) => {
  ctx.save();
  ctx.fillStyle = 'rgba(22, 30, 26, 0.20)';
  ctx.beginPath();
  ctx.moveTo(r(x + w), r(y + 6));
  ctx.lineTo(r(x + w + dx), r(y + dy + 6));
  ctx.lineTo(r(x + w + dx), r(y + h + dy));
  ctx.lineTo(r(x + dx), r(y + h + dy));
  ctx.lineTo(r(x), r(y + h));
  ctx.lineTo(r(x + w), r(y + h));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
};

/** 清晰耐读的 HD-2D 浮点白边地标/建筑名 */
export const drawPlaceLabel = (ctx: CanvasRenderingContext2D, sx: number, sy: number, label: string, zoom: number, isSubtle = false) => {
  if (!label) return;
  ctx.save();
  const fontSize = Math.round(Math.max(10, Math.min(isSubtle ? 13 : 14, (isSubtle ? 6.2 : 7.0) * zoom)));
  ctx.font = `700 ${fontSize}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.3));
  ctx.strokeStyle = 'rgba(42, 32, 24, 0.85)';
  ctx.strokeText(label, r(sx), r(sy));
  ctx.fillStyle = isSubtle ? '#eef0e4' : '#fffbf0';
  ctx.fillText(label, r(sx), r(sy));
  ctx.restore();
};

export const shadowOval = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, alpha = 0.24) => {
  ctx.fillStyle = alpha === 0.24 ? SHADOW_RGBA : `rgba(38, 28, 20, ${alpha.toFixed(2)})`;
  const rxi = r(rx);
  const ryi = r(ry);
  for (let dy = -ryi; dy <= ryi; dy += 1) {
    const k = Math.sqrt(Math.max(0, 1 - (dy * dy) / Math.max(1, ryi * ryi)));
    const half = r(rxi * k);
    if (half > 0) ctx.fillRect(r(cx - half), r(cy + dy), half * 2, 1);
  }
};

/** 像素化圆盘：用于饱满可爱的树冠、灌木、云团式叶簇 */
const disc = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rad: number, color: string, squishY = 0.85) => {
  ctx.fillStyle = color;
  const rxi = r(rad);
  const ryi = Math.max(1, r(rad * squishY));
  for (let dy = -ryi; dy <= ryi; dy += 1) {
    const k = Math.sqrt(Math.max(0, 1 - (dy * dy) / Math.max(1, ryi * ryi)));
    const half = r(rxi * k);
    if (half > 0) ctx.fillRect(r(cx - half), r(cy + dy), half * 2, 1);
  }
};

/** 瓦片屋顶：阶梯斜坡坡顶 + 逐排错缝瓦片 + 屋脊高光 + 檐下暗影 */
const drawShingleRoof = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) => {
  const dark = darkenHex(color, 0.72);
  const light = lightenHex(color, 0.22);
  const mid = darkenHex(color, 0.9);
  const taper = Math.min(12, Math.floor(w * 0.14));
  // 梯形轮廓与屋脊
  for (let row = 0; row < h; row += 1) {
    const k = 1 - row / Math.max(1, h);
    const inset = Math.round(k * taper);
    px(ctx, x + inset - 1, y + row - 1, w - inset * 2 + 2, 2, OUTLINE);
  }
  for (let row = 0; row < h; row += 1) {
    const k = 1 - row / Math.max(1, h);
    const inset = Math.round(k * taper);
    px(ctx, x + inset, y + row, w - inset * 2, 1, row < 3 ? light : row >= h - 3 ? dark : color);
  }
  // 错缝瓦片纹理
  for (let row = 5; row < h - 4; row += 5) {
    const k = 1 - row / Math.max(1, h);
    const inset = Math.round(k * taper);
    const rw = w - inset * 2;
    px(ctx, x + inset + 1, y + row + 3, rw - 2, 1, dark);
    const shift = ((row / 5) % 2) * 4;
    for (let col = shift; col < rw - 4; col += 8) {
      px(ctx, x + inset + col, y + row, 4, 2, col % 16 === 0 ? light : mid);
      px(ctx, x + inset + col + 3, y + row + 1, 1, 2, dark);
    }
  }
  // 屋脊梁线与屋檐落影
  px(ctx, x + taper, y, w - taper * 2, 2, light);
  px(ctx, x + 2, y + h, w - 4, 2, 'rgba(38, 26, 18, 0.28)');
};

const drawWindow = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, glow: number) => {
  px(ctx, x - 1, y - 1, w + 2, h + 2, OUTLINE);
  const lit = glow > 0.35;
  px(ctx, x, y, w, h, lit ? '#ffdc7d' : '#7ba8bc');
  px(ctx, x, y, Math.max(2, w - 3), Math.max(2, Math.floor(h / 2)), lit ? '#fff5c4' : '#c0e5ef');
  px(ctx, x + Math.floor(w / 2), y, 1, h, '#6b4d38');
  px(ctx, x, y + Math.floor(h / 2), w, 1, '#6b4d38');
  // 窗台与小花箱
  px(ctx, x - 2, y + h, w + 4, 2, '#997352');
  px(ctx, x - 1, y + h - 1, w + 2, 2, '#4f8c44');
  px(ctx, x, y + h - 2, 2, 2, '#eb7f68');
  px(ctx, x + w - 2, y + h - 2, 2, 2, '#f5d073');
};

const drawWallTexture = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, style: string, color: string) => {
  px(ctx, x, y, w, h, color);
  const dark = darkenHex(color, 0.8);
  const light = lightenHex(color, 0.14);
  if (style === 'brick') {
    for (let row = 0; row < h; row += 5) {
      px(ctx, x, y + row + 4, w, 1, dark);
      const shift = ((row / 5) % 2) * 5;
      for (let col = shift; col < w; col += 10) px(ctx, x + col, y + row, 1, 4, dark);
    }
  } else if (style === 'timber') {
    for (let row = 0; row < h; row += 5) {
      px(ctx, x, y + row, w, 1, light);
      px(ctx, x, y + row + 4, w, 1, dark);
    }
  } else if (style === 'stone') {
    for (let row = 0; row < h; row += 6) {
      px(ctx, x, y + row + 5, w, 1, dark);
      const shift = ((row / 6) % 2) * 6;
      for (let col = shift; col < w; col += 12) px(ctx, x + col, y + row, 1, 5, dark);
    }
  } else {
    // 传统木构抹灰（half-timbered stucco）
    px(ctx, x + Math.floor(w / 3), y, 3, h, '#6e523a');
    px(ctx, x + Math.floor((w * 2) / 3), y, 3, h, '#6e523a');
    px(ctx, x, y + Math.floor(h / 2), w, 2, '#6e523a');
  }
};

const drawBuildingInterior = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  role: BuildingMeta['role'],
) => {
  // 温暖木地板与深褐墙截面框
  px(ctx, x - 2, y - 2, w + 4, h + 4, OUTLINE);
  px(ctx, x, y, w, h, '#99734f');
  for (let row = 0; row < h; row += 5) px(ctx, x, y + row, w, 1, '#85603e');
  // 角色化室内家具
  if (role === 'library') {
    px(ctx, x + 6, y + 3, w - 12, 11, '#5e3c25');
    for (let i = 8; i < w - 10; i += 6) px(ctx, x + i, y + 4, 4, 8, ['#c8553d', '#4f8a8b', '#d9a441', '#5a8f5e'][i % 4]!);
    px(ctx, x + Math.floor(w * 0.25), y + Math.floor(h * 0.55), Math.floor(w * 0.5), 14, '#7d3a3a');
    px(ctx, x + Math.floor(w * 0.35), y + Math.floor(h * 0.6), Math.floor(w * 0.3), 8, '#c9a679');
  } else if (role === 'cafe' || role === 'canteen') {
    px(ctx, x + 8, y + 8, w - 16, 10, '#6e472b');
    px(ctx, x + 12, y + 10, 6, 5, '#e8e0cf');
    px(ctx, x + w - 22, y + 10, 8, 5, '#d98a41');
    for (const tx of [x + 14, x + w - 28]) {
      px(ctx, tx, y + h - 18, 14, 10, '#b58a5c');
      px(ctx, tx + 2, y + h - 16, 10, 6, '#e6dcc8');
    }
  } else if (role === 'workshop') {
    px(ctx, x + 8, y + 6, w - 20, 12, '#695344');
    px(ctx, x + 14, y + 8, 10, 8, '#7d8a94');
    px(ctx, x + w - 18, y + h - 16, 12, 10, '#9c6e44');
  } else if (role === 'hall') {
    px(ctx, x + Math.floor(w * 0.2), y + 8, Math.floor(w * 0.6), h - 18, '#3f5a73');
    px(ctx, x + Math.floor(w * 0.32), y + 14, Math.floor(w * 0.36), 12, '#b88f5c');
  } else {
    // 温馨卧室与书桌地毯
    px(ctx, x + 8, y + 6, 18, 13, '#d96b59');
    px(ctx, x + 10, y + 6, 14, 5, '#fff8eb');
    px(ctx, x + w - 24, y + 8, 16, 10, '#8c613f');
    px(ctx, x + Math.floor(w * 0.25), y + h - 18, Math.floor(w * 0.5), 11, '#588078');
  }
};

export const drawHouse = (
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  item: LayoutItem,
  glow: number,
  t: number,
  meta?: BuildingMeta,
  isPeekOpen = false,
) => {
  const w = Math.max(72, r(item.size[0] * PX_PER_M * 0.96));
  const d = Math.max(54, r(item.size[2] * PX_PER_M * 0.88));
  const wallH = r(d * 0.58);
  const roofH = r(d * 0.72);
  const x = r(sx - w / 2);
  const baseY = r(sy + 4);
  const wallTop = baseY - wallH;
  const roofTop = wallTop - roofH + 5;
  const wallColor = meta?.wallColor ?? item.color;
  const roofColor = meta?.roofColor ?? item.accent;
  const wallStyle = meta?.wallStyle ?? 'stucco';

  // 方向性斜影
  castShadowPoly(ctx, x - 2, wallTop + 2, w + 4, wallH, 16, 14);
  // 石砌地基
  px(ctx, x - 1, baseY - 5, w + 2, 7, OUTLINE);
  px(ctx, x, baseY - 4, w, 5, '#999184');
  for (let i = 4; i < w - 4; i += 10) px(ctx, x + i, baseY - 3, 6, 3, '#b5ada0');

  if (isPeekOpen) {
    drawBuildingInterior(ctx, x, wallTop - 16, w, wallH + 12, meta?.role ?? 'house');
    return;
  }

  // 墙体材质纹理与木梁转角
  px(ctx, x - 1, wallTop - 1, w + 2, wallH - 3, OUTLINE);
  drawWallTexture(ctx, x, wallTop, w, wallH - 4, wallStyle, wallColor);
  px(ctx, x, wallTop, 4, wallH - 4, '#6e5038');
  px(ctx, x + w - 4, wallTop, 4, wallH - 4, '#593e2a');
  px(ctx, x + 4, wallTop, w - 8, 3, darkenHex(wallColor, 0.76));

  // 门、石阶与门廊雨棚
  const doorW = 14;
  const doorH = Math.min(20, wallH - 8);
  const dx = r(sx - doorW / 2);
  px(ctx, dx - 1, baseY - doorH - 5, doorW + 2, doorH + 2, OUTLINE);
  px(ctx, dx, baseY - doorH - 4, doorW, doorH, '#7d5232');
  px(ctx, dx + 2, baseY - doorH - 2, doorW - 4, doorH - 4, '#996740');
  px(ctx, dx + doorW - 4, baseY - 12, 2, 2, '#f2cc68');
  px(ctx, dx - 3, baseY - 2, doorW + 6, 4, '#bdb2a0');
  if (w >= 62) {
    drawWindow(ctx, x + 10, wallTop + 8, 12, 11, glow);
    drawWindow(ctx, x + w - 22, wallTop + 8, 12, 11, glow);
  }
  if (meta?.awningColor) {
    px(ctx, x + 2, wallTop + 1, w - 4, 8, OUTLINE);
    for (let i = 3; i < w - 5; i += 8) {
      px(ctx, x + i, wallTop + 2, 4, 6, meta.awningColor);
      px(ctx, x + i + 4, wallTop + 2, 4, 6, '#f7f0e2');
    }
  }
  drawShingleRoof(ctx, x - 6, roofTop, w + 12, roofH, roofColor);
  if (meta?.hasDormers && w >= 72) {
    for (const ox of [-w * 0.25, w * 0.25]) {
      const wx = r(sx + ox - 5);
      const wy = roofTop + Math.floor(roofH * 0.36);
      px(ctx, wx - 1, wy - 1, 12, 11, OUTLINE);
      px(ctx, wx, wy, 10, 9, wallColor);
      px(ctx, wx + 2, wy + 2, 6, 6, glow > 0.35 ? '#ffdc7d' : '#7ba4ba');
    }
  } else {
    const awx = sx;
    const awy = roofTop + Math.floor(roofH * 0.44);
    disc(ctx, awx, awy, 5, OUTLINE, 1);
    disc(ctx, awx, awy, 4, glow > 0.35 ? '#ffe38c' : '#7ba8bc', 1);
    px(ctx, awx, awy - 3, 1, 7, '#6b4d38');
    px(ctx, awx - 3, awy, 7, 1, '#6b4d38');
  }
  if (meta?.hasFlag) {
    const wave = Math.round(Math.sin(t * 4) * 1.5);
    px(ctx, sx - 1, roofTop - 16, 2, 18, '#544638');
    px(ctx, sx + 1, roofTop - 15, 11, 7, '#b84232');
    px(ctx, sx + 1, roofTop - 12 + wave * 0.3, 11, 2, '#f0c45d');
  }
  if (meta?.hasChimney ?? true) {
    const chimX = x + w - 20;
    const chimY = roofTop - 6;
    px(ctx, chimX - 1, chimY - 1, 10, 14, OUTLINE);
    px(ctx, chimX, chimY, 8, 13, '#9e6856');
    px(ctx, chimX - 1, chimY, 10, 3, '#c28570');
    for (let i = 0; i < 3; i += 1) {
      const p = ((t * 0.42 + i * 0.33 + sx * 0.01) % 1);
      const sz = 4 + r(p * 5);
      ctx.fillStyle = `rgba(248, 244, 238, ${(0.52 * (1 - p)).toFixed(2)})`;
      ctx.fillRect(r(chimX + 2 + p * 8 + Math.sin(t * 2 + i) * 2), r(chimY - 4 - p * 18), sz, sz - 1);
    }
  }
};

export const drawLibrary = (
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  item: LayoutItem,
  glow: number,
  isPeekOpen = false,
) => {
  const w = 148;
  const x = r(sx - w / 2);
  const baseY = r(sy + 6);
  castShadowPoly(ctx, x - 2, baseY - 54, w + 4, 56, 20, 16);
  px(ctx, x - 4, baseY - 10, w + 8, 12, OUTLINE);
  px(ctx, x - 3, baseY - 9, w + 6, 10, '#c0b8aa');
  px(ctx, x + 20, baseY - 3, w - 40, 4, '#d9d2c5');
  px(ctx, x + 24, baseY - 6, w - 48, 3, '#e6dfd3');
  const wallH = 44;
  const wallTop = baseY - 9 - wallH;
  if (isPeekOpen) {
    drawBuildingInterior(ctx, x + 4, wallTop - 16, w - 8, wallH + 16, 'library');
    return;
  }
  px(ctx, x + 4, wallTop, w - 8, wallH, OUTLINE);
  drawWallTexture(ctx, x + 5, wallTop + 1, w - 10, wallH - 1, 'stone', '#dad1c4');
  const lit = glow > 0.3;
  for (const ox of [18, 108]) {
    px(ctx, x + ox, wallTop + 10, 18, 26, OUTLINE);
    px(ctx, x + ox + 1, wallTop + 11, 16, 24, lit ? '#ffe08a' : '#7ba4ba');
    px(ctx, x + ox + 8, wallTop + 11, 2, 24, '#705844');
    px(ctx, x + ox + 1, wallTop + 22, 16, 2, '#705844');
  }
  px(ctx, sx - 12, baseY - 32, 24, 24, OUTLINE);
  px(ctx, sx - 11, baseY - 31, 22, 23, '#7d5233');
  px(ctx, sx - 1, baseY - 31, 2, 23, '#573620');
  for (const cx of [x + 12, x + 44, x + w - 48, x + w - 16]) {
    px(ctx, cx - 1, wallTop, 9, wallH, OUTLINE);
    px(ctx, cx, wallTop + 1, 7, wallH - 2, '#f0e9dd');
    px(ctx, cx + 5, wallTop + 1, 2, wallH - 2, '#c8bfb0');
    px(ctx, cx - 2, wallTop, 11, 4, '#fffaf0');
    px(ctx, cx - 2, baseY - 12, 11, 3, '#d9cfc0');
  }
  const roofTop = wallTop - 36;
  drawShingleRoof(ctx, x - 6, roofTop, w + 12, 34, item.accent || '#496350');
  px(ctx, x + 4, wallTop - 6, w - 8, 8, OUTLINE);
  px(ctx, x + 5, wallTop - 5, w - 10, 6, '#e8e1d5');
  px(ctx, sx - 11, wallTop - 16, 22, 12, OUTLINE);
  px(ctx, sx - 10, wallTop - 15, 9, 10, '#fffaf0');
  px(ctx, sx + 1, wallTop - 15, 9, 10, '#f2e6cf');
  px(ctx, sx - 1, wallTop - 15, 2, 10, '#b8452e');
};

export const drawFountain = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const rx = 50;
  const ry = 30;
  shadowOval(ctx, sx + 3, sy + 5, rx + 4, ry + 4, 0.22);
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy + 4, rx + 3, ry + 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4f6e73';
  ctx.beginPath(); ctx.ellipse(sx, sy + 4, rx + 1, ry + 1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#dfd2b8';
  ctx.beginPath(); ctx.ellipse(sx, sy, rx + 1, ry + 1, 0, 0, Math.PI * 2); ctx.fill();
  // 石沿分块刻度
  ctx.strokeStyle = 'rgba(72, 58, 44, 0.35)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(sx + Math.cos(a) * (rx - 6), sy + Math.sin(a) * (ry - 6));
    ctx.lineTo(sx + Math.cos(a) * (rx + 1), sy + Math.sin(a) * (ry + 1));
    ctx.stroke();
  }
  ctx.fillStyle = '#2d7d91';
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, rx - 6, ry - 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4ca6b8';
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, rx - 9, ry - 9, 0, 0, Math.PI * 2); ctx.fill();
  // 水面闪光点与扩散水波
  ctx.strokeStyle = '#9fe3eb';
  ctx.lineWidth = 2;
  for (let i = 0; i < 2; i += 1) {
    const k = ((t * 0.5 + i * 0.5) % 1);
    ctx.globalAlpha = 0.72 * (1 - k);
    ctx.beginPath();
    ctx.ellipse(sx, sy + 1, 10 + k * 28, 6 + k * 15, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 6; i += 1) {
    if (Math.sin(t * 4 + i * 1.9) > 0.35) {
      const a = i * 1.05 + 0.4;
      px(ctx, sx + Math.cos(a) * 28, sy + Math.sin(a) * 14, 3, 1, '#e8ffff');
    }
  }
  px(ctx, sx - 6, sy - 22, 12, 24, OUTLINE);
  px(ctx, sx - 5, sy - 21, 10, 22, '#3d7078');
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy - 20, 20, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e09d46';
  ctx.beginPath(); ctx.ellipse(sx, sy - 21, 18, 9, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#7cd1dc';
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 14, 7, 0, 0, Math.PI * 2); ctx.fill();
  px(ctx, sx - 3, sy - 30, 6, 9, '#2e6a73');
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2 + t * 2.2;
    const f = ((t * 1.4 + i * 0.27) % 1);
    const fx = sx + Math.cos(a) * f * 22;
    const fy = sy - 32 - Math.sin(f * Math.PI) * 14 + f * 30;
    px(ctx, fx - 1, fy - 1, 3, 3, f < 0.4 ? '#f0ffff' : '#a8edf5');
  }
};

export const drawBellTower = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const baseY = r(sy + 4);
  shadowOval(ctx, sx + 4, baseY + 3, 28, 12, 0.26);
  px(ctx, sx - 20, baseY - 9, 40, 12, OUTLINE);
  px(ctx, sx - 19, baseY - 8, 38, 10, '#c2b9ac');
  px(ctx, sx - 15, baseY - 6, 30, 6, '#e0d8cc');
  for (const ox of [-15, 11]) {
    px(ctx, sx + ox - 1, baseY - 40, 5, 34, OUTLINE);
    px(ctx, sx + ox, baseY - 39, 3, 32, '#825838');
  }
  const sway = Math.round(Math.sin(t * 1.6) * 1.5);
  px(ctx, sx - 8 + sway, baseY - 33, 16, 15, OUTLINE);
  px(ctx, sx - 7 + sway, baseY - 32, 14, 13, '#d9a441');
  px(ctx, sx - 5 + sway, baseY - 31, 4, 10, '#f7d574');
  px(ctx, sx - 10 + sway, baseY - 20, 20, 3, '#b58128');
  px(ctx, sx - 2 + sway, baseY - 17, 4, 3, '#735016');
  drawShingleRoof(ctx, sx - 25, baseY - 60, 50, 21, '#c8553d');
  px(ctx, sx - 2, baseY - 65, 4, 5, '#f0c45d');
};

export const drawBoard = (ctx: CanvasRenderingContext2D, sx: number, sy: number) => {
  shadowOval(ctx, sx + 2, sy + 3, 20, 8, 0.24);
  px(ctx, sx - 16, sy - 14, 4, 16, '#6e4b30');
  px(ctx, sx + 12, sy - 14, 4, 16, '#6e4b30');
  px(ctx, sx - 20, sy - 34, 40, 24, OUTLINE);
  px(ctx, sx - 19, sy - 33, 38, 22, '#9c6e44');
  px(ctx, sx - 16, sy - 30, 32, 16, '#d4b384');
  px(ctx, sx - 13, sy - 27, 9, 10, '#fffaf0'); px(ctx, sx - 9, sy - 27, 2, 2, '#c8553d');
  px(ctx, sx - 1, sy - 28, 10, 8, '#f5e4b8'); px(ctx, sx + 3, sy - 28, 2, 2, '#4f8a8b');
  px(ctx, sx + 10, sy - 26, 5, 9, '#eef7f4'); px(ctx, sx + 12, sy - 26, 2, 2, '#e0a63b');
  drawShingleRoof(ctx, sx - 22, sy - 41, 44, 9, '#b8503c');
};

export const drawStall = (ctx: CanvasRenderingContext2D, sx: number, sy: number, glow: number) => {
  shadowOval(ctx, sx + 2, sy + 3, 22, 9, 0.24);
  px(ctx, sx - 18, sy - 14, 36, 16, OUTLINE);
  px(ctx, sx - 17, sy - 13, 34, 14, '#8c5e3a');
  px(ctx, sx - 19, sy - 16, 38, 5, '#b88354');
  px(ctx, sx - 12, sy - 19, 8, 5, '#fffaf0');
  px(ctx, sx + 2, sy - 19, 8, 5, '#f0d9ab');
  px(ctx, sx - 16, sy - 32, 3, 17, '#6b462c');
  px(ctx, sx + 13, sy - 32, 3, 17, '#6b462c');
  px(ctx, sx - 21, sy - 39, 42, 11, OUTLINE);
  for (let i = 0; i < 6; i += 1) {
    px(ctx, sx - 20 + i * 6.7, sy - 38, 7, 9, i % 2 ? '#fff8e8' : '#4a7a96');
  }
  if (glow > 0.2) px(ctx, sx + 15, sy - 26, 4, 5, '#ffd87a');
};

export const drawNoteBox = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  shadowOval(ctx, sx + 2, sy + 3, 18, 8, 0.24);
  px(ctx, sx - 15, sy - 15, 30, 17, OUTLINE);
  px(ctx, sx - 14, sy - 14, 28, 15, '#7a4d2e');
  const keys = ['#c95542', '#d9893d', '#e8c448', '#5fa85e', '#4c96b8', '#6868b8', '#a364a8'];
  keys.forEach((c, i) => {
    const bob = Math.sin(t * 4 + i * 0.9) > 0.7 ? -1 : 0;
    px(ctx, sx - 12 + i * 3.5, sy - 22 + bob, 3, 12, c);
  });
  px(ctx, sx - 18, sy - 8, 3, 6, '#d9553d');
  px(ctx, sx - 19, sy - 9, 2, 2, '#f2cc68');
};

export const drawPortal = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  shadowOval(ctx, sx, sy + 5, 28, 11, 0.28);
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 24, 28, 0, Math.PI, 0, false); ctx.lineTo(sx + 24, sy + 4); ctx.lineTo(sx - 24, sy + 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#b5ada0';
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 22, 26, 0, Math.PI, 0, false); ctx.lineTo(sx + 22, sy + 2); ctx.lineTo(sx - 22, sy + 2); ctx.closePath(); ctx.fill();
  const pulse = Math.sin(t * 3.2) * 0.5 + 0.5;
  ctx.fillStyle = '#e09b38';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 14, 20, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pulse > 0.5 ? '#ffe399' : '#ffd26e';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 10 + pulse * 1.5, 15 + pulse * 1.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff9de';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 5, 8, 0, 0, Math.PI * 2); ctx.fill();
  px(ctx, sx - 3, sy - 46, 6, 6, '#35c2a1');
  px(ctx, sx - 2, sy - 45, 3, 3, '#b5fff0');
};

/** 丰满柔和的像素叶团：先铺深褐圆轮廓，再叠暗底/主色/受光左上高光与碎叶纹理 */
const drawFoliagePuff = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rad: number, color: string) => {
  const dark = darkenHex(color, 0.72);
  const light = lightenHex(color, 0.28);
  disc(ctx, cx, cy, rad + 1.5, OUTLINE, 0.86);
  disc(ctx, cx, cy, rad, dark, 0.86);
  disc(ctx, cx, cy - 2, rad * 0.92, color, 0.82);
  disc(ctx, cx - rad * 0.28, cy - rad * 0.28, rad * 0.55, light, 0.82);
};

export const drawTree = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem, t: number) => {
  const s = Math.max(0.85, Math.min(1.45, item.size[0]));
  const sway = Math.round(Math.sin(t * 1.4 + sx * 0.04 + sy * 0.03) * 1.2);
  shadowOval(ctx, sx + 4, sy + 3, 22 * s, 9 * s, 0.24);

  if (item.kind === 'pine') {
    px(ctx, sx - 5, sy - 15, 10, 17, OUTLINE);
    px(ctx, sx - 4, sy - 14, 8, 15, '#7a553a');
    px(ctx, sx - 2, sy - 14, 3, 15, '#997050');
    const c = item.color;
    const tiers = [
      { y: -14, w: 38, h: 20 },
      { y: -27, w: 31, h: 18 },
      { y: -39, w: 23, h: 17 },
      { y: -50, w: 14, h: 14 },
    ];
    for (const tier of tiers) {
      const tw = r(tier.w * s);
      const th = r(tier.h * s);
      const ty = sy + r(tier.y * s);
      for (let row = 0; row < th; row += 1) {
        const k = row / Math.max(1, th);
        const rw = Math.max(3, r(tw * (0.18 + 0.82 * k)));
        const lx = sx - r(rw / 2) + sway;
        px(ctx, lx - 1, ty - th + row, rw + 2, 1, OUTLINE);
      }
      for (let row = 0; row < th; row += 1) {
        const k = row / Math.max(1, th);
        const rw = Math.max(2, r(tw * (0.16 + 0.82 * k)));
        const lx = sx - r(rw / 2) + sway;
        px(ctx, lx, ty - th + row, rw, 1, row > th - 4 ? darkenHex(c, 0.72) : c);
        px(ctx, lx, ty - th + row, Math.max(1, r(rw * 0.4)), 1, lightenHex(c, 0.24));
      }
    }
    return;
  }

  // 粗壮温暖的树干 + 小树根
  const trunkColor = item.kind === 'birch' ? '#e8e0d2' : '#855c3e';
  px(ctx, sx - 6, sy - 22 * s, 12, 24 * s, OUTLINE);
  px(ctx, sx - 5, sy - 21 * s, 10, 22 * s, trunkColor);
  px(ctx, sx - 4, sy - 21 * s, 3, 21 * s, lightenHex(trunkColor, 0.2));
  px(ctx, sx - 8, sy - 3, 4, 4, OUTLINE);
  px(ctx, sx + 4, sy - 3, 4, 4, OUTLINE);
  px(ctx, sx - 7, sy - 2, 4, 3, trunkColor);
  px(ctx, sx + 3, sy - 2, 4, 3, trunkColor);

  if (item.kind === 'crystal') {
    px(ctx, sx - 8, sy - 34 * s, 16, 34 * s, OUTLINE);
    px(ctx, sx - 7, sy - 33 * s, 14, 32 * s, item.color);
    px(ctx, sx - 5, sy - 30 * s, 5, 18 * s, '#ffffff');
    return;
  }
  if (item.kind === 'mushroom') {
    drawFoliagePuff(ctx, sx + sway, sy - 26 * s, r(19 * s), item.color);
    disc(ctx, sx - 7 + sway, sy - 29 * s, 3, '#fff6e6', 0.9);
    disc(ctx, sx + 6 + sway, sy - 24 * s, 3, '#fff6e6', 0.9);
    disc(ctx, sx + 1 + sway, sy - 33 * s, 2.5, '#fff6e6', 0.9);
    return;
  }

  // 星露谷风格饱满三层圆润树冠
  const rad = r(16 * s);
  drawFoliagePuff(ctx, sx - 11 * s + sway, sy - 28 * s, rad * 0.92, darkenHex(item.color, 0.95));
  drawFoliagePuff(ctx, sx + 11 * s + sway, sy - 27 * s, rad * 0.88, darkenHex(item.color, 0.88));
  drawFoliagePuff(ctx, sx + sway, sy - 38 * s, rad * 1.05, item.color);
  // 树冠碎叶高光
  disc(ctx, sx - 7 * s + sway, sy - 42 * s, 4, lightenHex(item.color, 0.36), 0.75);
  disc(ctx, sx + 5 * s + sway, sy - 34 * s, 3, lightenHex(item.color, 0.28), 0.75);
};

export const drawBush = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem) => {
  shadowOval(ctx, sx, sy + 2, 14, 6, 0.22);
  drawFoliagePuff(ctx, sx - 5, sy - 7, 8, darkenHex(item.color, 0.92));
  drawFoliagePuff(ctx, sx + 6, sy - 6, 7, darkenHex(item.color, 0.88));
  drawFoliagePuff(ctx, sx, sy - 10, 9, item.color);
  // 小莓果点缀
  px(ctx, sx - 3, sy - 9, 2, 2, '#eb7165');
  px(ctx, sx + 4, sy - 7, 2, 2, '#eb7165');
};

export const drawFlowers = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem) => {
  for (let i = 0; i < 4; i += 1) {
    const ox = (i - 1.5) * 6;
    const oy = (i % 2) * 3 - 1;
    px(ctx, sx + ox, sy + oy, 2, 4, '#4e8a42');
    px(ctx, sx + ox - 1, sy + oy - 2, 4, 3, item.color);
    px(ctx, sx + ox, sy + oy - 1, 2, 1, '#fff099');
  }
};

export const drawRock = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem) => {
  shadowOval(ctx, sx + 1, sy + 2, 11, 5, 0.22);
  disc(ctx, sx, sy - 3, 9, OUTLINE, 0.65);
  disc(ctx, sx, sy - 3, 8, darkenHex(item.color, 0.82), 0.65);
  disc(ctx, sx - 1, sy - 4, 7, item.color, 0.6);
  disc(ctx, sx - 3, sy - 6, 3.5, lightenHex(item.color, 0.3), 0.55);
};

export const drawLamp = (ctx: CanvasRenderingContext2D, sx: number, sy: number, glow: number) => {
  shadowOval(ctx, sx, sy + 2, 6, 3, 0.22);
  px(ctx, sx - 3, sy - 2, 6, 4, OUTLINE);
  px(ctx, sx - 2, sy - 32, 4, 32, '#404854');
  px(ctx, sx - 5, sy - 38, 10, 8, OUTLINE);
  px(ctx, sx - 4, sy - 37, 8, 6, glow > 0.25 ? '#ffe394' : '#f0e8c8');
  px(ctx, sx - 6, sy - 40, 12, 3, '#2d333d');
};

const ARTIFACT_COLOR: Record<ArtifactAccessRule, string> = {
  public: '#2dc99e',
  holder_only: '#e3a83d',
  claim_gated: '#ffb703',
  trust_gated: '#4ea8ff',
};

export const drawArtifactTotem = (ctx: CanvasRenderingContext2D, sx: number, sy: number, a: SemanticArtifact, t: number) => {
  const c = ARTIFACT_COLOR[a.accessRule];
  const bob = r(Math.sin(t * 2.5 + sx * 0.1) * 2.5);
  ctx.strokeStyle = c;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, 9, 5, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;
  px(ctx, sx - 3, sy - 8, 6, 9, OUTLINE);
  px(ctx, sx - 2, sy - 7, 4, 7, '#756652');
  px(ctx, sx - 5, sy - 22 + bob, 10, 12, OUTLINE);
  px(ctx, sx - 4, sy - 21 + bob, 8, 10, c);
  px(ctx, sx - 3, sy - 23 + bob, 6, 2, OUTLINE);
  px(ctx, sx - 2, sy - 22 + bob, 4, 2, lightenHex(c, 0.55));
  px(ctx, sx - 3, sy - 10 + bob, 6, 2, darkenHex(c, 0.7));
  px(ctx, sx - 2, sy - 19 + bob, 2, 5, '#ffffff');
};

export const drawPlacedProp = (ctx: CanvasRenderingContext2D, sx: number, sy: number, prop: PlacedProp, stage: DecayStage) => {
  if (stage === 'forgotten') return;
  ctx.save();
  if (stage === 'phantom') ctx.globalAlpha = 0.5;
  const c = prop.colorHex || '#c8553d';
  shadowOval(ctx, sx + 2, sy + 2, 13, 5, 0.22);
  if (prop.prefabId === 'bench') {
    px(ctx, sx - 13, sy - 10, 26, 9, OUTLINE);
    px(ctx, sx - 12, sy - 9, 24, 3, '#c48f5a');
    px(ctx, sx - 12, sy - 6, 24, 3, '#96663d');
    px(ctx, sx - 11, sy - 3, 4, 4, '#5e3d24');
    px(ctx, sx + 7, sy - 3, 4, 4, '#5e3d24');
  } else if (prop.prefabId === 'lamp') {
    drawLamp(ctx, sx, sy, 0.7);
  } else if (prop.prefabId === 'signpost') {
    px(ctx, sx - 2, sy - 12, 4, 14, '#6e4a2f');
    px(ctx, sx - 12, sy - 23, 24, 13, OUTLINE);
    px(ctx, sx - 11, sy - 22, 22, 11, '#dec499');
    px(ctx, sx - 8, sy - 19, 16, 2, '#9c7852');
    px(ctx, sx - 8, sy - 15, 11, 2, '#9c7852');
  } else if (prop.prefabId === 'tree') {
    drawTree(ctx, sx, sy, { kind: 'tree', x: 0, z: 0, rotY: 0, size: [0.9, 0.9, 0.9], color: '#5c8549', accent: '#3d5e30' }, 0);
  } else if (prop.prefabId === 'stall') {
    drawStall(ctx, sx, sy, 0.4);
  } else {
    // 美化的社区木箱/展台/纪念碑样式（不再是生硬纯色方块）
    px(ctx, sx - 11, sy - 16, 22, 18, OUTLINE);
    px(ctx, sx - 10, sy - 15, 20, 16, '#8f6948');
    px(ctx, sx - 10, sy - 10, 20, 2, '#694930');
    px(ctx, sx - 12, sy - 20, 24, 6, OUTLINE);
    px(ctx, sx - 11, sy - 19, 22, 4, c);
    px(ctx, sx - 10, sy - 19, 20, 1, lightenHex(c, 0.35));
  }
  ctx.restore();
};
