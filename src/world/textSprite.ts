import * as THREE from 'three';

/** 用 Canvas 贴图绘制名牌与气泡：不产生 DOM，30 人同屏也不触发布局。 */

const SCALE = 2;
export const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
export const WORLD_PER_PX = 0.0125;

/** P3-1: never let a world-space name label cover more than this share of the viewport height. */
export const MAX_LABEL_SCREEN_FRACTION = 0.075;

/**
 * Pure screen-space cap for a label whose unscaled world height is `baseHeightWorld`.
 * The label keeps its authored size at normal distance and shrinks when the camera
 * gets close enough that it would otherwise dominate the view (e.g. 2.5D zoom or
 * an overhead label right in front of the lens).
 */
export const labelScreenScale = (
  baseHeightWorld: number,
  distanceM: number,
  fovDeg: number,
  maxFraction = MAX_LABEL_SCREEN_FRACTION,
): number => {
  if (!(baseHeightWorld > 0) || !(distanceM > 0) || !(fovDeg > 0) || !(maxFraction > 0)) return 1;
  const visibleHeight = 2 * distanceM * Math.tan((fovDeg * Math.PI) / 360);
  const allowed = (visibleHeight * maxFraction) / baseHeightWorld;
  return Math.min(1, Math.max(0.05, allowed));
};

export interface TextStyle {
  size: number;
  weight: number;
  color: string;
  background: string;
  maxWidth: number;
  maxLines: number;
  padding: number;
  hasTail?: boolean;
}

export const NAME_STYLE: TextStyle = {
  size: 19, weight: 600, color: '#2b241f', background: 'rgba(255,253,247,0.93)', maxWidth: 300, maxLines: 1, padding: 8,
};
export const BUBBLE_STYLE: TextStyle = {
  size: 22, weight: 500, color: '#2b241f', background: 'rgba(255,253,247,0.96)', maxWidth: 300, maxLines: 4, padding: 13, hasTail: true,
};

export const wrap = (ctx: CanvasRenderingContext2D, text: string, { maxWidth, maxLines }: Pick<TextStyle, 'maxWidth' | 'maxLines'>): string[] => {
  const lines: string[] = [];
  let line = '';
  // 中文逐字断行，西文整词断行；一个词就比一行还长时才拆开
  const pieces = (text.match(/\n|[ \t]+|[^\s\u2e80-\uffff]+|[\s\S]/gu) ?? []).flatMap((p) => (ctx.measureText(p).width > maxWidth ? [...p] : [p]));
  for (const char of pieces) {
    if (char !== '\n' && ctx.measureText(line + char).width <= maxWidth) {
      line += char;
      continue;
    }
    lines.push(line);
    line = char.trim();
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines) return [...lines, line];
  return [...lines.slice(0, -1), `${lines.at(-1)!.slice(0, -1)}…`];
};

export interface LabelLayout {
  boxW: number;
  boxH: number;
  width: number;
  height: number;
  lines: string[];
  lineHeight: number;
  dot: number;
  tail: number;
  margin: number;
  font: string;
}

const fontOf = (style: TextStyle): string => `${style.weight} ${style.size}px ${FONT}`;

/** 量出一块标签的尺寸与换行结果（CSS 像素；调用方负责设置画布缩放）。 */
export const layoutLabel = (ctx: CanvasRenderingContext2D, style: TextStyle, text: string, badgeColor?: string): LabelLayout => {
  const font = fontOf(style);
  ctx.font = font;
  const lines = wrap(ctx, text, style);
  const lineHeight = style.size * 1.35;
  const dot = badgeColor ? style.size * 0.78 : 0;
  const tail = style.hasTail ? 9 : 0;
  const margin = 4;
  const boxW = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + style.padding * 2 + dot);
  const boxH = Math.ceil(lines.length * lineHeight + style.padding * 1.15);
  return { boxW, boxH, width: boxW + margin * 2, height: boxH + tail + margin * 2, lines, lineHeight, dot, tail, margin, font };
};

/** 在给定画布上下文中绘制一块标签，原点在标签外框左上角（单位与当前上下文变换一致）。 */
export const paintLabel = (ctx: CanvasRenderingContext2D, style: TextStyle, layout: LabelLayout, badgeColor?: string): void => {
  const { boxW, boxH, width, lines, lineHeight, dot, tail, margin, font } = layout;
  ctx.save();
  ctx.font = font;
  ctx.shadowColor = 'rgba(42, 30, 18, 0.18)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = style.background;
  ctx.beginPath();
  ctx.roundRect(margin, margin, boxW, boxH, style.hasTail ? 12 : 999);
  if (tail) {
    ctx.moveTo(width / 2 - 7, margin + boxH - 1);
    ctx.lineTo(width / 2, margin + boxH + tail);
    ctx.lineTo(width / 2 + 7, margin + boxH - 1);
  }
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.font = font;
  ctx.strokeStyle = 'rgba(170, 145, 110, 0.42)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(margin, margin, boxW, boxH, style.hasTail ? 12 : 999);
  ctx.stroke();
  if (badgeColor) {
    ctx.fillStyle = badgeColor;
    ctx.beginPath();
    ctx.arc(margin + style.padding + dot * 0.28, margin + boxH / 2, style.size * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = style.color;
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, margin + style.padding + dot, margin + style.padding * 0.58 + lineHeight * (i + 0.5)));
  ctx.restore();
};

export interface TextSprite {
  readonly sprite: THREE.Sprite;
  set: (text: string, badge?: string) => void;
  setOpacity: (opacity: number) => void;
  setScale: (multiplier: number) => void;
  /** P3-1: shrink toward `labelScreenScale` so near labels never exceed the viewport cap. */
  fitToCamera: (camera: THREE.Camera, maxFraction?: number) => void;
  dispose: () => void;
}

export const createTextSprite = (style: TextStyle): TextSprite => {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const material = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.center.set(0.5, 0);
  let current = '';
  let baseW = 0;
  let baseH = 0;
  let scaleMul = 1;
  const worldPos = new THREE.Vector3();

  const draw = (text: string, badgeColor?: string) => {
    if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
    const layout = layoutLabel(ctx, style, text, badgeColor);
    canvas.width = layout.width * SCALE;
    canvas.height = layout.height * SCALE;
    if (typeof ctx.setTransform === 'function') ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    else if (typeof ctx.scale === 'function') ctx.scale(SCALE, SCALE);
    paintLabel(ctx, style, layout, badgeColor);
    material.map?.dispose(); // 尺寸变化后旧 GPU 纹理不可复用
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    material.map = texture;
    material.needsUpdate = true;
    baseW = layout.width * WORLD_PER_PX;
    baseH = layout.height * WORLD_PER_PX;
    sprite.scale.set(baseW * scaleMul, baseH * scaleMul, 1);
  };

  return {
    sprite,
    set: (text, badge) => {
      const key = `${badge ?? ''}|${text}`;
      if (key === current) return;
      current = key;
      sprite.visible = text.length > 0;
      if (text) draw(text, badge);
    },
    setOpacity: (opacity) => {
      material.opacity = opacity;
    },
    setScale: (multiplier) => {
      if (Math.abs(scaleMul - multiplier) < 0.01) return;
      scaleMul = multiplier;
      if (baseW > 0) sprite.scale.set(baseW * scaleMul, baseH * scaleMul, 1);
    },
    fitToCamera: (camera, maxFraction = MAX_LABEL_SCREEN_FRACTION) => {
      if (!(baseH > 0) || !(baseW > 0)) return;
      const perspective = camera as THREE.PerspectiveCamera;
      const fov = Number.isFinite(perspective.fov) && perspective.fov > 0 ? perspective.fov : 50;
      sprite.getWorldPosition(worldPos);
      const next = labelScreenScale(baseH, camera.position.distanceTo(worldPos), fov, maxFraction);
      if (Math.abs(next - scaleMul) < 0.005) return;
      scaleMul = next;
      sprite.scale.set(baseW * scaleMul, baseH * scaleMul, 1);
    },
    dispose: () => {
      material.map?.dispose();
      material.dispose();
    },
  };
};
