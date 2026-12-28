import type { ArtifactAccessRule, PlacedProp, SemanticArtifact } from '../../types/protocol';
import type { DecayStage } from '../../state/decay';
import type { LayoutItem } from '../layout';
import type { BuildingMeta } from '../townBuildings';
import { darkenHex, lightenHex, OUTLINE, SHADOW_RGBA } from './palette';
import { castDiscShadow, castRectShadow, GROUND_SQUASH, PX_PER_M } from './projection';

export { PX_PER_M, GROUND_SQUASH, castRectShadow, castDiscShadow };

const r = (v: number) => Math.round(v);

export const px = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) => {
  ctx.fillStyle = color;
  ctx.fillRect(r(x), r(y), r(w), r(h));
};

/** 向后兼容旧测试导出 */
export const castShadowPoly = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, dx = 18, dy = 14) =>
  castRectShadow(ctx, x, y, w, h, Math.max(dx, dy) * 2);

/** 清晰耐读的 HD-2D 浮点白边地标/建筑名 */
export const drawPlaceLabel = (ctx: CanvasRenderingContext2D, sx: number, sy: number, label: string, zoom: number, isSubtle = false) => {
  if (!label) return;
  ctx.save();
  const fontSize = Math.round(Math.max(10, Math.min(isSubtle ? 12 : 14, (isSubtle ? 6.0 : 6.9) * zoom)));
  ctx.font = `700 ${fontSize}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.32));
  ctx.strokeStyle = 'rgba(38, 28, 20, 0.86)';
  ctx.strokeText(label, r(sx), r(sy));
  ctx.fillStyle = isSubtle ? '#edf0e4' : '#fffbf0';
  ctx.fillText(label, r(sx), r(sy));
  ctx.restore();
};

export const shadowOval = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, alpha = 0.24) => {
  ctx.fillStyle = alpha === 0.24 ? SHADOW_RGBA : `rgba(26, 28, 28, ${alpha.toFixed(2)})`;
  const rxi = r(rx);
  const ryi = r(ry);
  for (let dy = -ryi; dy <= ryi; dy += 1) {
    const k = Math.sqrt(Math.max(0, 1 - (dy * dy) / Math.max(1, ryi * ryi)));
    const half = r(rxi * k);
    if (half > 0) ctx.fillRect(r(cx - half), r(cy + dy), half * 2, 1);
  }
};

const disc = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rad: number, color: string, squishY = GROUND_SQUASH) => {
  ctx.fillStyle = color;
  const rxi = r(rad);
  const ryi = Math.max(1, r(rad * squishY));
  for (let dy = -ryi; dy <= ryi; dy += 1) {
    const k = Math.sqrt(Math.max(0, 1 - (dy * dy) / Math.max(1, ryi * ryi)));
    const half = r(rxi * k);
    if (half > 0) ctx.fillRect(r(cx - half), r(cy + dy), half * 2, 1);
  }
};

/**
 * 真正符合 3/4 斜顶正交透视的双坡屋顶（绝无假梯形）：
 * - 上方露出较窄的背光北坡，清晰传达 3D 屋顶厚度与俯视倾角；
 * - 中央横向亮脊瓦梁；
 * - 下方宽阔的受光南坡（错缝鱼鳞瓦 + 左右轻微出檐 + 屋檐落影投到前墙）。
 */
const drawObliqueGableRoof = (
  ctx: CanvasRenderingContext2D,
  x: number,
  eaveBottomY: number,
  w: number,
  frontH: number,
  backH: number,
  color: string,
) => {
  const overhang = 5;
  const rx = x - overhang;
  const rw = w + overhang * 2;
  const ridgeY = eaveBottomY - frontH;
  const topY = ridgeY - backH;
  const dark = darkenHex(color, 0.68);
  const backSlope = darkenHex(color, 0.74);
  const mid = darkenHex(color, 0.88);
  const light = lightenHex(color, 0.24);

  // 外轮廓 + 北坡（背光俯视面）
  px(ctx, rx - 1, topY - 1, rw + 2, backH + frontH + 2, OUTLINE);
  px(ctx, rx, topY, rw, backH, backSlope);
  for (let row = 2; row < backH; row += 4) px(ctx, rx, topY + row, rw, 1, darkenHex(backSlope, 0.82));
  // 南坡（主受光瓦面）
  px(ctx, rx, ridgeY, rw, frontH, color);
  // 左侧微微受光，右侧微微背阴（对齐左上太阳）
  px(ctx, rx, ridgeY, 4, frontH, lightenHex(color, 0.14));
  px(ctx, rx + rw - 4, ridgeY, 4, frontH, mid);
  // 错缝瓦片排
  for (let row = 4; row < frontH - 2; row += 5) {
    px(ctx, rx + 1, ridgeY + row + 3, rw - 2, 1, dark);
    const shift = ((row / 5) % 2) * 5;
    for (let col = shift; col < rw - 4; col += 10) {
      px(ctx, rx + col, ridgeY + row, 5, 2, col % 20 === 0 ? light : mid);
      px(ctx, rx + col + 4, ridgeY + row + 1, 1, 2, dark);
    }
  }
  // 屋脊亮梁 + 檐口包边 + 投在前墙上的深檐影
  px(ctx, rx - 1, ridgeY - 1, rw + 2, 3, OUTLINE);
  px(ctx, rx, ridgeY, rw, 2, lightenHex(color, 0.34));
  px(ctx, rx, eaveBottomY - 2, rw, 2, dark);
  px(ctx, x, eaveBottomY + 1, w, 4, 'rgba(26, 20, 16, 0.30)');
};

const drawWindow = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, glow: number) => {
  px(ctx, x - 1, y - 1, w + 2, h + 2, OUTLINE);
  const lit = glow > 0.32;
  px(ctx, x, y, w, h, lit ? '#ffdd75' : '#6c98ad');
  px(ctx, x, y, Math.max(2, w - 3), Math.max(2, Math.floor(h / 2)), lit ? '#fff5c2' : '#b2dbe6');
  px(ctx, x + Math.floor(w / 2), y, 1, h, '#5e4330');
  px(ctx, x, y + Math.floor(h / 2), w, 1, '#5e4330');
  // 窗台与小花箱
  px(ctx, x - 2, y + h, w + 4, 2, '#8c6848');
  px(ctx, x - 1, y + h - 1, w + 2, 2, '#487d3f');
  px(ctx, x, y + h - 2, 2, 2, '#e37762');
  px(ctx, x + w - 2, y + h - 2, 2, 2, '#f2cc68');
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
    px(ctx, x + Math.floor(w / 3), y, 3, h, '#6b4f38');
    px(ctx, x + Math.floor((w * 2) / 3), y, 3, h, '#6b4f38');
    px(ctx, x, y + Math.floor(h / 2), w, 2, '#6b4f38');
  }
  // 统一左上光照：左柱略亮、右柱背阴
  px(ctx, x, y, 4, h, '#785a40');
  px(ctx, x + w - 4, y, 4, h, '#523c29');
};

/** 剖开屋顶后的真实室内剖面（严丝合缝对齐占地 w × footD） */
const drawBuildingInterior = (
  ctx: CanvasRenderingContext2D,
  x: number,
  backY: number,
  w: number,
  footD: number,
  role: BuildingMeta['role'],
) => {
  const wallBackH = 16;
  px(ctx, x - 2, backY - wallBackH - 2, w + 4, footD + wallBackH + 4, OUTLINE);
  // 室内北侧剖面墙
  px(ctx, x, backY - wallBackH, w, wallBackH, '#d8ccb8');
  px(ctx, x, backY - 2, w, 2, '#6e523a');
  // 温暖木地板（严密匹配地面压缩比）
  px(ctx, x, backY, w, footD, '#99734f');
  for (let row = 0; row < footD; row += 5) px(ctx, x, backY + row, w, 1, '#825d3b');
  if (role === 'library') {
    px(ctx, x + 8, backY - wallBackH + 2, w - 16, 13, '#5c3a24');
    for (let i = 10; i < w - 12; i += 6) px(ctx, x + i, backY - wallBackH + 3, 4, 10, ['#c8553d', '#4f8a8b', '#d9a441', '#5a8f5e'][i % 4]!);
    px(ctx, x + Math.floor(w * 0.24), backY + Math.floor(footD * 0.35), Math.floor(w * 0.52), Math.floor(footD * 0.45), '#7a3838');
    px(ctx, x + Math.floor(w * 0.36), backY + Math.floor(footD * 0.45), Math.floor(w * 0.28), 9, '#cca97e');
  } else if (role === 'cafe' || role === 'canteen') {
    px(ctx, x + 8, backY + 5, w - 16, 9, '#694329');
    px(ctx, x + 12, backY + 7, 6, 4, '#eee6d5');
    for (const tx of [x + 12, x + w - 26]) {
      px(ctx, tx, backY + footD - 14, 14, 9, '#b58a5c');
      px(ctx, tx + 2, backY + footD - 12, 10, 5, '#e8dec8');
    }
  } else if (role === 'workshop') {
    px(ctx, x + 8, backY + 5, w - 20, 10, '#695344');
    px(ctx, x + 14, backY + 7, 10, 6, '#84919c');
    px(ctx, x + w - 18, backY + footD - 14, 12, 9, '#9c6e44');
  } else if (role === 'hall') {
    px(ctx, x + Math.floor(w * 0.2), backY + 6, Math.floor(w * 0.6), footD - 12, '#3d5873');
    px(ctx, x + Math.floor(w * 0.32), backY + 11, Math.floor(w * 0.36), 11, '#b88f5c');
  } else {
    px(ctx, x + 8, backY + 4, 18, 12, '#d16554');
    px(ctx, x + 10, backY + 4, 14, 4, '#fff8eb');
    px(ctx, x + w - 24, backY + 6, 16, 9, '#875d3b');
    px(ctx, x + Math.floor(w * 0.25), backY + footD - 14, Math.floor(w * 0.5), 9, '#527a72');
  }
  // 底部南墙厚截面
  px(ctx, x - 1, backY + footD - 3, w + 2, 4, '#4d392b');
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
  // 严格按物理尺寸与统一地面纵深压缩计算占地和墙高
  const w = Math.max(72, r(item.size[0] * PX_PER_M * 0.96));
  const footD = Math.max(38, r(item.size[2] * PX_PER_M * GROUND_SQUASH * 0.85));
  const wallH = Math.max(28, r(item.size[1] * 7.5));
  const frontRoofH = Math.max(24, r(footD * 0.62));
  const backRoofH = Math.max(12, r(footD * 0.30));
  const x = r(sx - w / 2);
  const frontY = r(sy + footD / 2);
  const backY = frontY - footD;
  const wallTop = frontY - wallH;
  const wallColor = meta?.wallColor ?? item.color;
  const roofColor = meta?.roofColor ?? item.accent;
  const wallStyle = meta?.wallStyle ?? 'stucco';

  // 基于真实占地框与真实建筑总高投射全局统一斜影
  castRectShadow(ctx, x, backY, w, footD, wallH + frontRoofH * 0.85, 0.22);

  if (isPeekOpen) {
    drawBuildingInterior(ctx, x, backY, w, footD, meta?.role ?? 'house');
    return;
  }

  // 石砌地基（与广场台阶同厚度的南侧面）
  px(ctx, x - 1, frontY - 6, w + 2, 7, OUTLINE);
  px(ctx, x, frontY - 5, w, 5, '#9c9385');
  for (let i = 4; i < w - 4; i += 10) px(ctx, x + i, frontY - 4, 6, 3, '#b8afa0');

  // 主墙面
  px(ctx, x - 1, wallTop - 1, w + 2, wallH - 4, OUTLINE);
  drawWallTexture(ctx, x, wallTop, w, wallH - 5, wallStyle, wallColor);

  // 正门与石阶
  const doorW = 14;
  const doorH = Math.min(20, wallH - 9);
  const dx = r(sx - doorW / 2);
  px(ctx, dx - 1, frontY - doorH - 6, doorW + 2, doorH + 2, OUTLINE);
  px(ctx, dx, frontY - doorH - 5, doorW, doorH, '#784e30');
  px(ctx, dx + 2, frontY - doorH - 3, doorW - 4, doorH - 4, '#96653e');
  px(ctx, dx + doorW - 4, frontY - 12, 2, 2, '#f2cc68');
  px(ctx, dx - 3, frontY - 2, doorW + 6, 4, '#bdb2a0');

  if (w >= 62) {
    drawWindow(ctx, x + 10, wallTop + 7, 12, 10, glow);
    drawWindow(ctx, x + w - 22, wallTop + 7, 12, 10, glow);
  }
  if (meta?.awningColor) {
    px(ctx, x + 2, wallTop + 1, w - 4, 8, OUTLINE);
    for (let i = 3; i < w - 5; i += 8) {
      px(ctx, x + i, wallTop + 2, 4, 6, meta.awningColor);
      px(ctx, x + i + 4, wallTop + 2, 4, 6, '#f7f0e2');
    }
  }

  // 严格 3/4 斜顶正交双坡屋顶
  drawObliqueGableRoof(ctx, x, wallTop, w, frontRoofH, backRoofH, roofColor);
  const ridgeY = wallTop - frontRoofH;
  if (meta?.hasDormers && w >= 72) {
    for (const ox of [-w * 0.25, w * 0.25]) {
      const wx = r(sx + ox - 5);
      const wy = ridgeY + Math.floor(frontRoofH * 0.32);
      px(ctx, wx - 1, wy - 1, 12, 11, OUTLINE);
      px(ctx, wx, wy, 10, 9, wallColor);
      px(ctx, wx + 2, wy + 2, 6, 6, glow > 0.32 ? '#ffdd75' : '#6c98ad');
    }
  }
  if (meta?.hasFlag) {
    const wave = Math.round(Math.sin(t * 4) * 1.2);
    px(ctx, sx - 1, ridgeY - backRoofH - 14, 2, 16, '#4f4236');
    px(ctx, sx + 1, ridgeY - backRoofH - 13, 11, 7, '#b53f2f');
    px(ctx, sx + 1, ridgeY - backRoofH - 10 + wave * 0.25, 11, 2, '#f0c45d');
  }
  if (meta?.hasChimney ?? true) {
    const chimX = x + w - 20;
    const chimY = ridgeY - backRoofH - 4;
    px(ctx, chimX - 1, chimY - 1, 10, 14, OUTLINE);
    px(ctx, chimX, chimY, 8, 13, '#9c6654');
    px(ctx, chimX - 1, chimY, 10, 3, '#c28570');
    for (let i = 0; i < 3; i += 1) {
      const p = ((t * 0.42 + i * 0.33 + sx * 0.01) % 1);
      const sz = 4 + r(p * 4);
      ctx.fillStyle = `rgba(248, 244, 238, ${(0.5 * (1 - p)).toFixed(2)})`;
      ctx.fillRect(r(chimX + 2 + p * 7 + Math.sin(t * 2 + i) * 2), r(chimY - 4 - p * 16), sz, sz - 1);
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
  const w = r(12 * PX_PER_M * 0.85);
  const footD = r(9 * PX_PER_M * GROUND_SQUASH * 0.72);
  const wallH = 44;
  const frontRoofH = 30;
  const backRoofH = 14;
  const x = r(sx - w / 2);
  const frontY = r(sy + footD / 2);
  const backY = frontY - footD;
  const wallTop = frontY - wallH;

  castRectShadow(ctx, x, backY, w, footD, wallH + frontRoofH * 0.85, 0.24);

  if (isPeekOpen) {
    drawBuildingInterior(ctx, x + 4, backY, w - 8, footD, 'library');
    return;
  }

  // 石砌台基与台阶
  px(ctx, x - 3, frontY - 8, w + 6, 9, OUTLINE);
  px(ctx, x - 2, frontY - 7, w + 4, 7, '#b8b0a2');
  px(ctx, x + 24, frontY - 2, w - 48, 4, '#d9d2c5');
  px(ctx, x + 28, frontY - 5, w - 56, 3, '#e8e2d8');

  px(ctx, x + 4, wallTop, w - 8, wallH - 6, OUTLINE);
  drawWallTexture(ctx, x + 5, wallTop + 1, w - 10, wallH - 7, 'stone', '#dad1c4');
  const lit = glow > 0.3;
  for (const ox of [18, w - 36]) {
    px(ctx, x + ox, wallTop + 9, 18, 22, OUTLINE);
    px(ctx, x + ox + 1, wallTop + 10, 16, 20, lit ? '#ffdd75' : '#6c98ad');
    px(ctx, x + ox + 8, wallTop + 10, 2, 20, '#6e5540');
    px(ctx, x + ox + 1, wallTop + 20, 16, 2, '#6e5540');
  }
  px(ctx, sx - 12, frontY - 30, 24, 24, OUTLINE);
  px(ctx, sx - 11, frontY - 29, 22, 23, '#784e30');
  px(ctx, sx - 1, frontY - 29, 2, 23, '#52341f');
  for (const cx of [x + 10, x + 42, x + w - 49, x + w - 17]) {
    px(ctx, cx - 1, wallTop, 9, wallH - 6, OUTLINE);
    px(ctx, cx, wallTop + 1, 7, wallH - 8, '#f0e9dd');
    px(ctx, cx + 5, wallTop + 1, 2, wallH - 8, '#c8bfb0');
    px(ctx, cx - 2, wallTop, 11, 3, '#fffaf0');
  }
  drawObliqueGableRoof(ctx, x + 2, wallTop, w - 4, frontRoofH, backRoofH, item.accent || '#496350');
  // 门楣书本徽标
  px(ctx, sx - 11, wallTop - 10, 22, 11, OUTLINE);
  px(ctx, sx - 10, wallTop - 9, 9, 9, '#fffaf0');
  px(ctx, sx + 1, wallTop - 9, 9, 9, '#f2e6cf');
  px(ctx, sx - 1, wallTop - 9, 2, 9, '#b8452e');
};

/** 严格遵循 GROUND_SQUASH = 0.72 的立体石砌喷泉（含可见南侧缸壁厚度与统一斜影） */
export const drawFountain = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const rx = 48;
  const ry = r(rx * GROUND_SQUASH);
  const rimH = 9;
  castDiscShadow(ctx, sx, sy + 2, rx + 2, 24, 0.22);

  // 南侧石砌外缸壁（体现厚度）
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy + rimH, rx + 2, ry + 2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#536e73';
  ctx.beginPath(); ctx.ellipse(sx, sy + rimH, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(sx - rx, sy, rx * 2, rimH);
  // 顶部受光石沿
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy, rx + 2, ry + 2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#dfd2b8';
  ctx.beginPath(); ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  // 水池
  ctx.fillStyle = '#2c768a';
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, rx - 7, ry - 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#479db0';
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, rx - 10, ry - 7, 0, 0, Math.PI * 2); ctx.fill();
  // 水波
  ctx.strokeStyle = '#9fe3eb';
  ctx.lineWidth = 2;
  for (let i = 0; i < 2; i += 1) {
    const k = ((t * 0.5 + i * 0.5) % 1);
    ctx.globalAlpha = 0.68 * (1 - k);
    ctx.beginPath();
    ctx.ellipse(sx, sy + 1, 10 + k * 26, (10 + k * 26) * GROUND_SQUASH, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // 中央托盘立柱与水花
  px(ctx, sx - 6, sy - 22, 12, 24, OUTLINE);
  px(ctx, sx - 5, sy - 21, 10, 22, '#3d7078');
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy - 20, 20, r(20 * GROUND_SQUASH), 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d9963e';
  ctx.beginPath(); ctx.ellipse(sx, sy - 21, 18, r(18 * GROUND_SQUASH), 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#75ccd6';
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 14, r(14 * GROUND_SQUASH), 0, 0, Math.PI * 2); ctx.fill();
  px(ctx, sx - 3, sy - 30, 6, 9, '#2e6a73');
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + t * 2.1;
    const f = ((t * 1.3 + i * 0.27) % 1);
    const fx = sx + Math.cos(a) * f * 20;
    const fy = sy - 32 - Math.sin(f * Math.PI) * 14 + f * 30;
    px(ctx, fx - 1, fy - 1, 3, 3, f < 0.4 ? '#f0ffff' : '#a8edf5');
  }
};

export const drawBellTower = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const baseY = r(sy + 4);
  castRectShadow(ctx, sx - 20, baseY - 22, 40, 24, 52, 0.22);
  px(ctx, sx - 20, baseY - 9, 40, 11, OUTLINE);
  px(ctx, sx - 19, baseY - 8, 38, 9, '#c2b9ac');
  px(ctx, sx - 15, baseY - 6, 30, 5, '#e0d8cc');
  for (const ox of [-15, 11]) {
    px(ctx, sx + ox - 1, baseY - 40, 5, 34, OUTLINE);
    px(ctx, sx + ox, baseY - 39, 3, 32, '#825838');
  }
  const sway = Math.round(Math.sin(t * 1.6) * 1.4);
  px(ctx, sx - 8 + sway, baseY - 33, 16, 15, OUTLINE);
  px(ctx, sx - 7 + sway, baseY - 32, 14, 13, '#d9a441');
  px(ctx, sx - 5 + sway, baseY - 31, 4, 10, '#f7d574');
  px(ctx, sx - 10 + sway, baseY - 20, 20, 3, '#b58128');
  px(ctx, sx - 2 + sway, baseY - 17, 4, 3, '#735016');
  drawObliqueGableRoof(ctx, sx - 20, baseY - 40, 40, 15, 8, '#b84f3c');
  px(ctx, sx - 2, baseY - 66, 4, 4, '#f0c45d');
};

export const drawBoard = (ctx: CanvasRenderingContext2D, sx: number, sy: number) => {
  castRectShadow(ctx, sx - 19, sy - 8, 38, 12, 34, 0.20);
  px(ctx, sx - 16, sy - 14, 4, 16, '#6e4b30');
  px(ctx, sx + 12, sy - 14, 4, 16, '#6e4b30');
  px(ctx, sx - 20, sy - 34, 40, 24, OUTLINE);
  px(ctx, sx - 19, sy - 33, 38, 22, '#9c6e44');
  px(ctx, sx - 16, sy - 30, 32, 16, '#d4b384');
  px(ctx, sx - 13, sy - 27, 9, 10, '#fffaf0'); px(ctx, sx - 9, sy - 27, 2, 2, '#c8553d');
  px(ctx, sx - 1, sy - 28, 10, 8, '#f5e4b8'); px(ctx, sx + 3, sy - 28, 2, 2, '#4f8a8b');
  px(ctx, sx + 10, sy - 26, 5, 9, '#eef7f4'); px(ctx, sx + 12, sy - 26, 2, 2, '#e0a63b');
  drawObliqueGableRoof(ctx, sx - 19, sy - 34, 38, 7, 4, '#a64d3b');
};

export const drawStall = (ctx: CanvasRenderingContext2D, sx: number, sy: number, glow: number) => {
  castRectShadow(ctx, sx - 19, sy - 14, 38, 16, 36, 0.22);
  px(ctx, sx - 18, sy - 14, 36, 16, OUTLINE);
  px(ctx, sx - 17, sy - 13, 34, 14, '#8c5e3a');
  px(ctx, sx - 19, sy - 16, 38, 5, '#b88354');
  px(ctx, sx - 12, sy - 19, 8, 5, '#fffaf0');
  px(ctx, sx + 2, sy - 19, 8, 5, '#f0d9ab');
  px(ctx, sx - 16, sy - 32, 3, 17, '#6b462c');
  px(ctx, sx + 13, sy - 32, 3, 17, '#6b462c');
  px(ctx, sx - 21, sy - 41, 42, 13, OUTLINE);
  for (let i = 0; i < 6; i += 1) {
    px(ctx, sx - 20 + i * 6.7, sy - 40, 7, 11, i % 2 ? '#fff8e8' : '#4a7a96');
  }
  if (glow > 0.2) px(ctx, sx + 15, sy - 26, 4, 5, '#ffd87a');
};

export const drawNoteBox = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  castRectShadow(ctx, sx - 15, sy - 11, 30, 14, 24, 0.20);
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
  castRectShadow(ctx, sx - 22, sy - 10, 44, 14, 42, 0.22);
  ctx.fillStyle = OUTLINE;
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 24, 26, 0, Math.PI, 0, false); ctx.lineTo(sx + 24, sy + 4); ctx.lineTo(sx - 24, sy + 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#b5ada0';
  ctx.beginPath(); ctx.ellipse(sx, sy - 22, 22, 24, 0, Math.PI, 0, false); ctx.lineTo(sx + 22, sy + 2); ctx.lineTo(sx - 22, sy + 2); ctx.closePath(); ctx.fill();
  const pulse = Math.sin(t * 3.2) * 0.5 + 0.5;
  ctx.fillStyle = '#e09b38';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 14, 19, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pulse > 0.5 ? '#ffe399' : '#ffd26e';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 10 + pulse * 1.5, 14 + pulse * 1.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff9de';
  ctx.beginPath(); ctx.ellipse(sx, sy - 18, 5, 8, 0, 0, Math.PI * 2); ctx.fill();
  px(ctx, sx - 3, sy - 46, 6, 6, '#35c2a1');
  px(ctx, sx - 2, sy - 45, 3, 3, '#b5fff0');
};

const drawFoliagePuff = (ctx: CanvasRenderingContext2D, cx: number, cy: number, rad: number, color: string) => {
  const dark = darkenHex(color, 0.72);
  const light = lightenHex(color, 0.28);
  disc(ctx, cx, cy, rad + 1.5, OUTLINE, 0.80);
  disc(ctx, cx, cy, rad, dark, 0.80);
  disc(ctx, cx, cy - 2, rad * 0.92, color, 0.78);
  disc(ctx, cx - rad * 0.28, cy - rad * 0.28, rad * 0.55, light, 0.78);
};

export const drawTree = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem, t: number) => {
  const s = Math.max(0.85, Math.min(1.45, item.size[0]));
  const sway = Math.round(Math.sin(t * 1.4 + sx * 0.04 + sy * 0.03) * 1.1);
  // 与建筑完全一致的右下投射树影
  castDiscShadow(ctx, sx, sy, 20 * s, 46 * s, 0.20);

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

  const rad = r(16 * s);
  drawFoliagePuff(ctx, sx - 11 * s + sway, sy - 28 * s, rad * 0.92, darkenHex(item.color, 0.95));
  drawFoliagePuff(ctx, sx + 11 * s + sway, sy - 27 * s, rad * 0.88, darkenHex(item.color, 0.88));
  drawFoliagePuff(ctx, sx + sway, sy - 38 * s, rad * 1.05, item.color);
  disc(ctx, sx - 7 * s + sway, sy - 42 * s, 4, lightenHex(item.color, 0.36), GROUND_SQUASH);
  disc(ctx, sx + 5 * s + sway, sy - 34 * s, 3, lightenHex(item.color, 0.28), GROUND_SQUASH);
};

export const drawBush = (ctx: CanvasRenderingContext2D, sx: number, sy: number, item: LayoutItem) => {
  castDiscShadow(ctx, sx, sy, 13, 14, 0.20);
  drawFoliagePuff(ctx, sx - 5, sy - 7, 8, darkenHex(item.color, 0.92));
  drawFoliagePuff(ctx, sx + 6, sy - 6, 7, darkenHex(item.color, 0.88));
  drawFoliagePuff(ctx, sx, sy - 10, 9, item.color);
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
  castDiscShadow(ctx, sx, sy, 9, 10, 0.20);
  disc(ctx, sx, sy - 3, 9, OUTLINE, GROUND_SQUASH);
  disc(ctx, sx, sy - 3, 8, darkenHex(item.color, 0.82), GROUND_SQUASH);
  disc(ctx, sx - 1, sy - 4, 7, item.color, GROUND_SQUASH * 0.9);
  disc(ctx, sx - 3, sy - 6, 3.5, lightenHex(item.color, 0.3), GROUND_SQUASH * 0.85);
};

export const drawLamp = (ctx: CanvasRenderingContext2D, sx: number, sy: number, glow: number) => {
  castDiscShadow(ctx, sx, sy, 4, 32, 0.20);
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
  ctx.beginPath(); ctx.ellipse(sx, sy + 1, 9, r(9 * GROUND_SQUASH), 0, 0, Math.PI * 2); ctx.stroke();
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
  if (prop.prefabId === 'bench') {
    castRectShadow(ctx, sx - 13, sy - 8, 26, 9, 10, 0.20);
    px(ctx, sx - 13, sy - 10, 26, 9, OUTLINE);
    px(ctx, sx - 12, sy - 9, 24, 3, '#c48f5a');
    px(ctx, sx - 12, sy - 6, 24, 3, '#96663d');
    px(ctx, sx - 11, sy - 3, 4, 4, '#5e3d24');
    px(ctx, sx + 7, sy - 3, 4, 4, '#5e3d24');
  } else if (prop.prefabId === 'lamp') {
    drawLamp(ctx, sx, sy, 0.7);
  } else if (prop.prefabId === 'signpost') {
    castRectShadow(ctx, sx - 10, sy - 6, 20, 8, 22, 0.20);
    px(ctx, sx - 2, sy - 12, 4, 14, '#6e4a2f');
    px(ctx, sx - 12, sy - 23, 24, 13, OUTLINE);
    px(ctx, sx - 11, sy - 22, 22, 11, '#dec499');
    px(ctx, sx - 8, sy - 19, 16, 2, '#9c7852');
    px(ctx, sx - 8, sy - 15, 11, 2, '#9c7852');
  } else if (prop.prefabId === 'tree') {
    drawTree(ctx, sx, sy, { kind: 'tree', x: 0, z: 0, rotY: 0, size: [0.9, 0.9, 0.9], color: '#5c8549', accent: '#3d5e30' }, 0);
  } else if (prop.prefabId === 'stall') {
    drawStall(ctx, sx, sy, 0.4);
  } else if (prop.prefabId === 'native_cradle') {
    castRectShadow(ctx, sx - 13, sy - 9, 26, 11, 16, 0.20);
    px(ctx, sx - 13, sy - 7, 26, 8, OUTLINE);
    px(ctx, sx - 12, sy - 6, 24, 6, '#a9a49a');
    px(ctx, sx - 10, sy - 15, 20, 9, OUTLINE);
    px(ctx, sx - 9, sy - 14, 18, 7, c);
    px(ctx, sx - 12, sy - 22, 3, 15, '#d9a441');
    px(ctx, sx + 9, sy - 22, 3, 15, '#d9a441');
    px(ctx, sx - 4, sy - 21, 8, 8, OUTLINE);
    px(ctx, sx - 3, sy - 20, 6, 6, lightenHex(c, 0.45));
  } else {
    castRectShadow(ctx, sx - 11, sy - 10, 22, 12, 18, 0.20);
    px(ctx, sx - 11, sy - 16, 22, 18, OUTLINE);
    px(ctx, sx - 10, sy - 15, 20, 16, '#8f6948');
    px(ctx, sx - 10, sy - 10, 20, 2, '#694930');
    px(ctx, sx - 12, sy - 20, 24, 6, OUTLINE);
    px(ctx, sx - 11, sy - 19, 22, 4, c);
    px(ctx, sx - 10, sy - 19, 20, 1, lightenHex(c, 0.35));
  }
  ctx.restore();
};
