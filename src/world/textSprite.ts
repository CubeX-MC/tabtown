import * as THREE from 'three';

/** 用 Canvas 贴图绘制名牌与气泡：不产生 DOM，30 人同屏也不触发布局。 */

const SCALE = 2;
export const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
const WORLD_PER_PX = 0.0125;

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
  size: 20, weight: 600, color: '#2f2a26', background: 'rgba(255,250,240,0.88)', maxWidth: 320, maxLines: 1, padding: 8,
};
export const BUBBLE_STYLE: TextStyle = {
  size: 24, weight: 500, color: '#2f2a26', background: '#fffaf0', maxWidth: 320, maxLines: 4, padding: 14, hasTail: true,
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

export interface TextSprite {
  readonly sprite: THREE.Sprite;
  set: (text: string, badge?: string) => void;
  setOpacity: (opacity: number) => void;
  dispose: () => void;
}

export const createTextSprite = (style: TextStyle): TextSprite => {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const material = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.center.set(0.5, 0);
  let current = '';

  const draw = (text: string, badgeColor?: string) => {
    const font = `${style.weight} ${style.size}px ${FONT}`;
    ctx.font = font;
    const lines = wrap(ctx, text, style);
    const lineHeight = style.size * 1.35;
    const dot = badgeColor ? style.size * 0.75 : 0;
    const tail = style.hasTail ? 10 : 0;
    const width = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + style.padding * 2 + dot);
    const height = Math.ceil(lines.length * lineHeight + style.padding * 1.2);
    canvas.width = width * SCALE;
    canvas.height = (height + tail) * SCALE;
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = style.background;
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 10);
    if (tail) {
      ctx.moveTo(width / 2 - 8, height - 1);
      ctx.lineTo(width / 2, height + tail);
      ctx.lineTo(width / 2 + 8, height - 1);
    }
    ctx.fill();
    if (badgeColor) {
      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.arc(style.padding + dot * 0.3, height / 2, style.size * 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = font;
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'middle';
    lines.forEach((line, i) => ctx.fillText(line, style.padding + dot, style.padding * 0.6 + lineHeight * (i + 0.5)));
    material.map?.dispose(); // 尺寸变化后旧 GPU 纹理不可复用
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    material.map = texture;
    material.needsUpdate = true;
    sprite.scale.set(width * WORLD_PER_PX, (height + tail) * WORLD_PER_PX, 1);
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
    dispose: () => {
      material.map?.dispose();
      material.dispose();
    },
  };
};
