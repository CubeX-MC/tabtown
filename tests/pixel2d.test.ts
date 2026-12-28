import { describe, expect, test } from 'vitest';
import { createActor } from '../src/state/actors';
import { lookSeed, MBTI } from '../src/state/looks';
import { chooseRenderMode, useTownStore } from '../src/state/useTownStore';
import { drawPixelBot, drawPixelCat, drawPixelCharacter, drawPixelPigeon, facingFromRotY } from '../src/world/pixel2d/characters';
import { darkenHex, lightenHex, MBTI_PIXEL_STYLES, pixelPaletteForBiome } from '../src/world/pixel2d/palette';
import {
  castShadowPoly,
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
  drawPlaceLabel,
  drawPortal,
  drawRock,
  drawStall,
  drawTree,
} from '../src/world/pixel2d/sprites';
import { buildingsOfChunk, districtsOfChunk, seedBuildingArtifacts } from '../src/world/townBuildings';
import { castDiscShadow, castRectShadow, GROUND_SQUASH, projectToScreen, unprojectFromScreen } from '../src/world/pixel2d/projection';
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
    strokeText: noop,
    lineJoin: 'round',
    lineCap: 'round',
    clip: noop,
    quadraticCurveTo: noop,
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
    for (const prefabId of ['bench', 'lamp', 'signpost', 'tree', 'stall', 'hut'] as const) {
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

  test('程序化具名建筑绑定 SemanticArtifact 与掀顶透视绘制', () => {
    const ctx = makeFakeCtx();
    const townBlds = buildingsOfChunk('0_0');
    expect(townBlds.length).toBeGreaterThanOrEqual(5);
    expect(townBlds).toBe(buildingsOfChunk('0_0'));
    expect(townBlds.some((b) => b.role === 'library' && b.artifacts.length >= 2)).toBe(true);
    expect(districtsOfChunk('0_0').length).toBeGreaterThan(2);
    expect(districtsOfChunk('1_0')).toHaveLength(1);
    const outerBlds = buildingsOfChunk('2_1');
    expect(Array.isArray(outerBlds)).toBe(true);

    const seeded = seedBuildingArtifacts('0_0', new Set());
    expect(seeded.length).toBeGreaterThanOrEqual(6);
    expect(seedBuildingArtifacts('0_0', new Set(seeded.map((s) => s.artifactId)))).toHaveLength(0);

    castShadowPoly(ctx, 0, 0, 20, 20);
    drawPlaceLabel(ctx, 10, 10, '图书馆', 1.5, false);
    drawPlaceLabel(ctx, 10, 10, '中心广场', 1.5, true);
    drawPlaceLabel(ctx, 10, 10, '', 1.5);
    const base = { kind: 'house' as const, x: 0, z: 0, rotY: 0, size: [6, 4, 6] as const, color: '#e5dac4', accent: '#a64f3e' };
    for (const meta of townBlds) {
      drawHouse(ctx, 0, 0, base, 0.8, 1.0, meta, false);
      drawHouse(ctx, 0, 0, base, 0.2, 1.0, meta, true);
    }
    drawLibrary(ctx, 0, 0, { ...base, kind: 'library' }, 0.8, true);
    drawLibrary(ctx, 0, 0, { ...base, kind: 'library' }, 0.2, false);
  });

  test('统一 3/4 斜顶正交投影与逆投影互逆，且统一阴影 helper 正常', () => {
    const cam = { x: 2, z: -3, zoom: 1.5 };
    const [sx, sy] = projectToScreen(10, 5, cam, 1440, 900);
    const back = unprojectFromScreen(sx, sy, cam, 1440, 900);
    expect(back.x).toBeCloseTo(10, 1);
    expect(back.z).toBeCloseTo(5, 1);
    expect(GROUND_SQUASH).toBeCloseTo(0.72, 2);
    const ctx = makeFakeCtx();
    castRectShadow(ctx, 0, 0, 40, 20, 30);
    castDiscShadow(ctx, 0, 0, 12, 24);
  });
});
