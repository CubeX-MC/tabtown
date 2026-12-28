import type { ActorRuntime } from '../../state/actors';
import { getItemPixelSprite } from '../pixelAtlas';
import { ITEM_VISUALS } from '../itemCatalog';
import { mbtiForSeed } from '../mbtiAvatars';
import { darkenHex, lightenHex, MBTI_PIXEL_STYLES, OUTLINE } from './palette';
import { castDiscShadow, px } from './sprites';

export type Facing = 'down' | 'up' | 'left' | 'right';

export const facingFromRotY = (rotY: number): Facing => {
  const s = Math.sin(rotY);
  const c = Math.cos(rotY);
  if (Math.abs(s) > Math.abs(c)) return s > 0 ? 'right' : 'left';
  return c >= 0 ? 'down' : 'up';
};

/**
 * 绘制星露谷 / 斯坦福小镇比例的可爱像素角色（圆润头部、高光发丝、清晰眼神、细腻眼镜框、MBTI 专属穿搭）。
 */
export const drawPixelCharacter = (
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  actor: ActorRuntime,
  t: number,
  opts: { isSelf?: boolean; alpha?: number } = {},
) => {
  const mbti = mbtiForSeed(actor.avatarSeed);
  const s = MBTI_PIXEL_STYLES[mbti];
  const facing = facingFromRotY(actor.rotY);
  const isWalking = actor.anim === 'walk';
  const isSitting = actor.anim === 'sit' || actor.pose === 'sit' || actor.pose === 'lounge';
  const isWaving = actor.anim === 'wave' || actor.anim === 'beckon';
  const speed = actor.pose === 'run' ? 11 : 7;
  const stride = isWalking ? Math.round(Math.sin(t * speed) * 2) : 0;
  const bob = isSitting ? 3 : isWalking ? Math.abs(Math.round(Math.sin(t * speed))) * -1 : (Math.sin(t * 2.2) > 0.85 ? -1 : 0);

  ctx.save();
  if (opts.alpha !== undefined && opts.alpha < 1) ctx.globalAlpha = opts.alpha;

  castDiscShadow(ctx, sx, sy + 1, 7, 18, 0.24);

  if (opts.isSelf) {
    ctx.strokeStyle = '#ffe6aa';
    ctx.lineWidth = 2;
    ctx.globalAlpha = (opts.alpha ?? 1) * (0.76 + Math.sin(t * 3) * 0.14);
    ctx.beginPath();
    ctx.ellipse(sx, sy + 1, 10.5, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = opts.alpha ?? 1;
  }

  const baseY = sy + bob;

  // 披风 / 背包
  if (s.cape && facing !== 'up') {
    px(ctx, sx - 6, baseY - 14, 12, 10, OUTLINE);
    px(ctx, sx - 5, baseY - 13, 10, 8, s.cape);
    px(ctx, sx - 5, baseY - 6, 10, 2, darkenHex(s.cape, 0.8));
  }
  if (s.backpack && facing === 'up') {
    px(ctx, sx - 6, baseY - 13, 12, 8, OUTLINE);
    px(ctx, sx - 5, baseY - 12, 10, 6, s.backpack);
  }

  // 双腿与小皮鞋
  if (!isSitting) {
    px(ctx, sx - 4, baseY - 5 + (stride > 0 ? -1 : 0), 3, 5, OUTLINE);
    px(ctx, sx - 3, baseY - 4 + (stride > 0 ? -1 : 0), 2, 3, s.pants);
    px(ctx, sx + 1, baseY - 5 + (stride < 0 ? -1 : 0), 3, 5, OUTLINE);
    px(ctx, sx + 2, baseY - 4 + (stride < 0 ? -1 : 0), 2, 3, s.pants);
  } else {
    px(ctx, sx - 5, baseY - 4, 10, 4, OUTLINE);
    px(ctx, sx - 4, baseY - 3, 8, 2, s.pants);
  }

  // 圆肩躯干与衣领细节
  px(ctx, sx - 5, baseY - 14, 10, 10, OUTLINE);
  px(ctx, sx - 6, baseY - 13, 12, 8, OUTLINE);
  px(ctx, sx - 5, baseY - 13, 10, 8, s.coat);
  px(ctx, sx - 5, baseY - 6, 10, 1, darkenHex(s.coat, 0.78));
  if (facing !== 'up') {
    px(ctx, sx - 2, baseY - 13, 4, 5, s.shirt);
    if (s.accent) px(ctx, sx - 1, baseY - 12, 2, 3, s.accent);
  } else if (s.cape) {
    px(ctx, sx - 5, baseY - 13, 10, 8, s.cape);
  }

  // 双臂与挥手
  px(ctx, sx - 7, baseY - 12 + (stride < 0 ? 1 : 0), 2, 5, OUTLINE);
  px(ctx, sx - 6, baseY - 11 + (stride < 0 ? 1 : 0), 1, 3, s.coat);
  px(ctx, sx - 6, baseY - 8 + (stride < 0 ? 1 : 0), 1, 1, s.skin);
  if (isWaving) {
    const wave = Math.sin(t * 10) > 0 ? -1 : 1;
    px(ctx, sx + 5, baseY - 20 + wave, 3, 6, OUTLINE);
    px(ctx, sx + 6, baseY - 19 + wave, 1, 3, s.coat);
    px(ctx, sx + 6, baseY - 20 + wave, 1, 2, s.skin);
  } else {
    px(ctx, sx + 5, baseY - 12 + (stride > 0 ? 1 : 0), 2, 5, OUTLINE);
    px(ctx, sx + 5, baseY - 11 + (stride > 0 ? 1 : 0), 1, 3, s.coat);
    px(ctx, sx + 5, baseY - 8 + (stride > 0 ? 1 : 0), 1, 1, s.skin);
  }

  // 圆润可爱的像素头型（四角内收消除方块感）
  px(ctx, sx - 5, baseY - 24, 10, 10, OUTLINE);
  px(ctx, sx - 6, baseY - 23, 12, 8, OUTLINE);
  px(ctx, sx - 5, baseY - 23, 10, 8, s.skin);
  px(ctx, sx - 4, baseY - 15, 8, 1, darkenHex(s.skin, 0.92));

  // 丰盈蓬松发型 + 发顶高光
  const hairLight = lightenHex(s.hair, 0.25);
  px(ctx, sx - 5, baseY - 27, 10, 5, OUTLINE);
  px(ctx, sx - 6, baseY - 26, 12, 4, OUTLINE);
  px(ctx, sx - 5, baseY - 26, 10, 4, s.hair);
  px(ctx, sx - 3, baseY - 26, 5, 1, hairLight);
  if (facing === 'up') {
    px(ctx, sx - 5, baseY - 23, 10, 7, s.hair);
    px(ctx, sx - 3, baseY - 22, 6, 1, hairLight);
  } else {
    // 两侧鬓发与刘海缺口
    px(ctx, sx - 5, baseY - 23, 2, 3, s.hair);
    px(ctx, sx + 3, baseY - 23, 2, 3, s.hair);
    px(ctx, sx - 2, baseY - 23, 2, 1, s.hair);
    const isBlink = (Math.floor(t * 0.8 + sx) % 7 === 0) && (t % 1 < 0.14);
    const eyeShift = facing === 'left' ? -1 : facing === 'right' ? 1 : 0;
    if (!isBlink) {
      px(ctx, sx - 3 + eyeShift, baseY - 20, 2, 2, '#2d2018');
      px(ctx, sx + 1 + eyeShift, baseY - 20, 2, 2, '#2d2018');
      // 灵动眼神高光点
      px(ctx, sx - 3 + eyeShift, baseY - 20, 1, 1, '#fffaf0');
      px(ctx, sx + 1 + eyeShift, baseY - 20, 1, 1, '#fffaf0');
    } else {
      px(ctx, sx - 3 + eyeShift, baseY - 19, 2, 1, '#2d2018');
      px(ctx, sx + 1 + eyeShift, baseY - 19, 2, 1, '#2d2018');
    }
    // 柔和腮红与微笑
    px(ctx, sx - 4 + eyeShift, baseY - 18, 1, 1, 'rgba(232, 128, 118, 0.55)');
    px(ctx, sx + 3 + eyeShift, baseY - 18, 1, 1, 'rgba(232, 128, 118, 0.55)');
    px(ctx, sx - 1 + eyeShift, baseY - 17, 2, 1, '#a66552');
    // 精致细框眼镜（不挡眼睛、不像粗眉）
    if (s.glasses) {
      px(ctx, sx - 1 + eyeShift, baseY - 19, 2, 1, '#6f5c78');
      px(ctx, sx - 4 + eyeShift, baseY - 18, 3, 1, 'rgba(111, 92, 120, 0.45)');
      px(ctx, sx + 1 + eyeShift, baseY - 18, 3, 1, 'rgba(111, 92, 120, 0.45)');
    }
  }

  // 个性帽子 / 丸子头 / 贝雷帽
  if (s.hat === 'bun') {
    px(ctx, sx - 2, baseY - 30, 4, 3, OUTLINE);
    px(ctx, sx - 3, baseY - 29, 6, 3, OUTLINE);
    px(ctx, sx - 2, baseY - 29, 4, 2, s.hair);
  } else if (s.hat === 'cap') {
    px(ctx, sx - 5, baseY - 28, 10, 4, OUTLINE);
    px(ctx, sx - 6, baseY - 27, 12, 3, OUTLINE);
    px(ctx, sx - 5, baseY - 27, 10, 2, s.coat);
    px(ctx, sx - 4, baseY - 25, 9, 2, darkenHex(s.coat, 0.78));
  } else if (s.hat === 'beret') {
    px(ctx, sx - 6, baseY - 29, 11, 4, OUTLINE);
    px(ctx, sx - 5, baseY - 28, 9, 3, '#c94c4c');
    px(ctx, sx - 2, baseY - 28, 3, 1, '#e87872');
    px(ctx, sx, baseY - 30, 2, 1, '#c94c4c');
  }

  // v2.4: visibly held item in hand (12x12 pixel sprite from pixelAtlas.ts)
  if (actor.heldItemId && !actor.isStaggered) {
    const sprite = getItemPixelSprite(actor.heldItemId);
    const hx = facing === 'left' ? sx - 13 : sx + 3;
    const hy = baseY - 16 + (stride > 0 ? 1 : 0);
    const spec = ITEM_VISUALS[actor.heldItemId];
    if (spec.emissive) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = spec.glow ?? spec.primary;
      ctx.beginPath();
      ctx.arc(hx + 6, hy + 6, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(sprite, Math.round(hx), Math.round(hy), 10, 10);
  }

  // v2.4: strike swing arc
  const swingAge = actor.lastSwingAt ? Date.now() - actor.lastSwingAt : 9999;
  if (swingAge < 220) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 240, 200, 0.85)';
    ctx.lineWidth = 2.5;
    const dir = facing === 'left' ? Math.PI : 0;
    ctx.beginPath();
    ctx.arc(sx, baseY - 11, 14, dir - 0.8, dir + 0.8);
    ctx.stroke();
    ctx.restore();
  }

  // v2.4: staggered KO dizzy stars
  if (actor.isStaggered) {
    for (let i = 0; i < 3; i += 1) {
      const a = t * 5 + (i * Math.PI * 2) / 3;
      px(ctx, sx + Math.cos(a) * 8 - 1, baseY - 28 + Math.sin(a) * 3, 2, 2, '#ffd966');
    }
  }

  ctx.restore();
};

export const drawPixelCat = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const wag = Math.round(Math.sin(t * 5) * 1.5);
  castDiscShadow(ctx, sx, sy + 1, 5.5, 8, 0.22);
  px(ctx, sx - 5, sy - 6, 10, 6, OUTLINE);
  px(ctx, sx - 4, sy - 5, 8, 5, '#d9893b');
  px(ctx, sx - 4, sy - 9, 8, 5, OUTLINE);
  px(ctx, sx - 3, sy - 8, 6, 4, '#e69b4e');
  px(ctx, sx - 4, sy - 11, 2, 2, '#c86f2a');
  px(ctx, sx + 2, sy - 11, 2, 2, '#c86f2a');
  px(ctx, sx + 4, sy - 8 + wag, 2, 4, '#d9893b');
  px(ctx, sx - 2, sy - 7, 1, 1, '#2b2019');
  px(ctx, sx + 1, sy - 7, 1, 1, '#2b2019');
};

export const drawPixelPigeon = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const flap = Math.sin(t * 14) > 0 ? -1 : 1;
  px(ctx, sx - 3, sy - 4, 6, 4, '#7c8a99');
  px(ctx, sx - 2, sy - 5 + flap, 4, 2, '#aebcc9');
  px(ctx, sx + 3, sy - 3, 2, 1, '#e6b842');
};

export const drawPixelBot = (ctx: CanvasRenderingContext2D, sx: number, sy: number, t: number) => {
  const bob = Math.sin(t * 6) > 0 ? -1 : 0;
  castDiscShadow(ctx, sx, sy + 2, 5.5, 11, 0.22);
  px(ctx, sx - 5, sy - 11 + bob, 10, 9, OUTLINE);
  px(ctx, sx - 4, sy - 10 + bob, 8, 7, '#a8967c');
  px(ctx, sx - 3, sy - 8 + bob, 6, 4, '#243038');
  px(ctx, sx - 2, sy - 7 + bob, 1, 2, '#7ef5e3');
  px(ctx, sx + 1, sy - 7 + bob, 1, 2, '#7ef5e3');
  px(ctx, sx - 1, sy - 14 + bob, 2, 3, '#c8553d');
  px(ctx, sx - 4, sy - 2, 2, 3, '#303842');
  px(ctx, sx + 2, sy - 2, 2, 3, '#303842');
};
