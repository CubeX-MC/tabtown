/**
 * 统一的 3/4 斜顶正交投影与日照阴影数学（参考 Stanford Smallville / Stardew Valley / HD-2D 经典 RPG 透视）。
 * 地面所有圆形、道路、广场、建筑占地、碰撞与鼠标点选共用同一组常量，彻底杜绝“有的带透视有的不带”。
 */

/** 水平方向 1 米 = 16 逻辑像素 */
export const PX_PER_M = 16;
/** 地面纵深压缩比（3/4 俯视经典比例，圆形地面在屏幕上呈现 rx : ry = 1 : 0.72） */
export const GROUND_SQUASH = 0.72;
/** 垂直方向 1 米 = 16 逻辑像素，所有墙体、树干、灯杆、人物严格按 -z 垂直拔起 */
export const HEIGHT_PX = 16;

/** 全局唯一主光源（左上高处 → 右下方投射阴影，所有建筑/树/灯/人物共用） */
export const SUN_DX = 0.44;
export const SUN_DY = 0.30;

export interface PixelCamera {
  x: number;
  z: number;
  zoom: number;
}

/** 世界坐标 → 屏幕像素坐标 */
export const projectToScreen = (
  wx: number,
  wz: number,
  cam: PixelCamera,
  width: number,
  height: number,
): [number, number] => [
  Math.round((wx - cam.x) * PX_PER_M * cam.zoom + width / 2),
  Math.round((wz - cam.z) * PX_PER_M * GROUND_SQUASH * cam.zoom + height / 2),
];

/** 屏幕像素坐标 → 世界坐标（与渲染严格互逆，点选误差 < 1px） */
export const unprojectFromScreen = (
  sx: number,
  sy: number,
  cam: PixelCamera,
  width: number,
  height: number,
): { x: number; z: number } => ({
  x: cam.x + (sx - width / 2) / (PX_PER_M * cam.zoom),
  z: cam.z + (sy - height / 2) / (PX_PER_M * GROUND_SQUASH * cam.zoom),
});

/** 矩形物体在地面上的统一方向性投射阴影（基于占地框与真实高度） */
export const castRectShadow = (
  ctx: CanvasRenderingContext2D,
  x: number,
  yBack: number,
  w: number,
  d: number,
  heightPx: number,
  alpha = 0.22,
) => {
  const sx = Math.round(heightPx * SUN_DX);
  const sy = Math.round(heightPx * SUN_DY);
  ctx.save();
  ctx.fillStyle = `rgba(22, 28, 30, ${alpha.toFixed(2)})`;
  ctx.beginPath();
  ctx.moveTo(Math.round(x + w), Math.round(yBack));
  ctx.lineTo(Math.round(x + w + sx), Math.round(yBack + sy));
  ctx.lineTo(Math.round(x + w + sx), Math.round(yBack + d + sy));
  ctx.lineTo(Math.round(x + sx), Math.round(yBack + d + sy));
  ctx.lineTo(Math.round(x), Math.round(yBack + d));
  ctx.lineTo(Math.round(x + w), Math.round(yBack + d));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
};

/** 圆柱/圆盘物体在地面上的统一方向性投射阴影 */
export const castDiscShadow = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  heightPx: number,
  alpha = 0.22,
) => {
  const ry = Math.max(2, Math.round(rx * GROUND_SQUASH));
  const sx = heightPx * SUN_DX * 0.55;
  const sy = heightPx * SUN_DY * 0.55;
  ctx.save();
  ctx.fillStyle = `rgba(22, 28, 30, ${alpha.toFixed(2)})`;
  ctx.beginPath();
  ctx.ellipse(Math.round(cx + sx), Math.round(cy + sy), Math.round(rx + Math.abs(sx) * 0.35), Math.round(ry + Math.abs(sy) * 0.25), 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};
