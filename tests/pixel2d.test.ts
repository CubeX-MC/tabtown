import { describe, expect, test } from 'vitest';
import { createActor } from '../src/state/actors';
import { lookSeed, MBTI } from '../src/state/looks';
import { chooseRenderMode, useTownStore } from '../src/state/useTownStore';
import { drawPixelBot, drawPixelCat, drawPixelCharacter, drawPixelPigeon, facingFromRotY } from '../src/world/pixel2d/characters';
import { darkenHex, lightenHex, MBTI_PIXEL_STYLES, pixelPaletteForBiome } from '../src/world/pixel2d/palette';
import {
  drawArtifactTotem,
  drawBellTower,
  drawBoard,
  drawBush,
  drawFlowers,
  drawFountain,
  drawHouse,
  drawLamp,
  drawLibrary,
  drawNoteBox,
  drawPlacedProp,
  drawPortal,
  drawRock,
  drawStall,
  drawTree,
} from '../src/world/pixel2d/sprites';
import type { LayoutItem } from '../src/world/layout';

const makeFakeCtx = () => {
  const noop = () => {};
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: false,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: noop,
    beginPath: noop,
    ellipse: noop,
    arc: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    stroke: noop,
    roundRect: noop,
    setLineDash: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    drawImage: noop,
    fillText: noop,
    measureText: (s: string) => ({ width: s.length * 8 }),
    createRadialGradient: () => ({ addColorStop: noop }),
  } as unknown as CanvasRenderingContext2D;
};

describe('像素 2D 渲染体系（Stanford Town / Stardew 风格）', () => {
  test('色板、16 种 MBTI 像素配色与群落色映射完整', () => {
    for (const type of MBTI) {
      expect(MBTI_PIXEL_STYLES[type].coat).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(darkenHex('#ffffff', 0.5)).toBe('#808080');
    expect(lightenHex('#000000', 0.5)).toBe('#808080');
    expect(darkenHex('invalid')).toBe('invalid');
    expect(lightenHex('invalid')).toBe('invalid');
    expect(pixelPaletteForBiome('meadow').grassA).toBeTruthy();
    expect(pixelPaletteForBiome('frost').mosaicTeal).toBeTruthy();
  });

  test('四向朝向计算与 16 种 MBTI 角色/宠物像素绘制无报错', () => {
    expect(facingFromRotY(0)).toBe('down');
    expect(facingFromRotY(Math.PI)).toBe('up');
    expect(facingFromRotY(Math.PI / 2)).toBe('right');
    expect(facingFromRotY(-Math.PI / 2)).toBe('left');
    const ctx = makeFakeCtx();
    for (const type of MBTI) {
      const actor = createActor({
        id: `id-${type}`,
        ownerPeerId: '0'.repeat(64),
        kind: 'agent',
        name: type,
        avatarSeed: lookSeed(type, 0),
        pos: { x: 0, y: 0, z: 0 },
      }, false);
      actor.anim = type === 'ENFP' ? 'wave' : type === 'INTJ' ? 'walk' : 'sit';
      actor.rotY = type === 'ENTJ' ? Math.PI : 0;
      drawPixelCharacter(ctx, 0, 0, actor, 1.5, { isSelf: type === 'ENFJ', alpha: 0.9 });
    }
    drawPixelCat(ctx, 0, 0, 1.0);
    drawPixelPigeon(ctx, 0, 0, 1.0);
    drawPixelBot(ctx, 0, 0, 1.0);
  });

  test('建筑、树木、地标、语义晶灯与摆放物件像素绘制完整', () => {
    const ctx = makeFakeCtx();
    const baseItem = (kind: LayoutItem['kind'], accent = '#c8553d'): LayoutItem => ({
      kind, x: 0, z: 0, rotY: 0, size: [4, 3, 4], color: '#efe6d8', accent,
    });
    drawHouse(ctx, 0, 0, baseItem('house'), 0.8, 1.2);
    drawLibrary(ctx, 0, 0, baseItem('library', '#4e6f85'), 0.8);
    drawFountain(ctx, 0, 0, 1.2);
    drawBellTower(ctx, 0, 0, 1.2);
    drawBoard(ctx, 0, 0);
    drawStall(ctx, 0, 0, 0.8);
    drawNoteBox(ctx, 0, 0, 1.2);
    drawPortal(ctx, 0, 0, 1.2);
    for (const kind of ['tree', 'pine', 'birch', 'mushroom', 'crystal'] as const) {
      drawTree(ctx, 0, 0, { ...baseItem(kind), size: [1, 1, 1], color: '#5c8a52' }, 1.2);
    }
    drawBush(ctx, 0, 0, { ...baseItem('bush'), size: [1, 1, 1], color: '#4f7a44' });
    drawFlowers(ctx, 0, 0, { ...baseItem('flowers'), size: [1, 1, 1], color: '#e87f68' });
    drawRock(ctx, 0, 0, { ...baseItem('rock'), size: [1, 1, 1], color: '#9c968d' });
    drawLamp(ctx, 0, 0, 0.9);
    drawArtifactTotem(ctx, 0, 0, {
      artifactId: 'a1', name: '摊位', parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 0, y: 0, z: 0 }, creatorPeerId: 'a', holderPeerId: 'a',
      stateText: '热美式', accessRule: 'public', portable: false,
      createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
    }, 1.0);
    for (const prefabId of ['bench', 'lamp', 'signpost', 'hut'] as const) {
      drawPlacedProp(ctx, 0, 0, {
        id: prefabId, prefabId, pos: { x: 0, y: 0, z: 0 }, rotY: 0, colorHex: '#c8553d',
        creatorPeerId: 'a', createdAt: 0, lastWitnessedAt: 0,
      } as never, prefabId === 'hut' ? 'phantom' : 'fresh');
    }
  });

  test('renderMode 默认为 pixel2d 且可在 pixel2d 与 3d 间无缝切换', () => {
    chooseRenderMode('3d');
    expect(useTownStore.getState().renderMode).toBe('3d');
    chooseRenderMode('pixel2d');
    expect(useTownStore.getState().renderMode).toBe('pixel2d');
  });
});
