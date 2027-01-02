import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { masonryHintOf, type MasonryHint } from '../src/state/masonryHint';
import type { ControlScheme } from '../src/state/controls';
import { EN } from '../src/i18n/en';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');
const placeholders = (text: string): string[] => [...new Set(text.match(/\{\d\}/g) ?? [])].sort();

type HintInput = Parameters<typeof masonryHintOf>[0];

const input = (patch: Partial<HintInput> = {}): HintInput => ({
  isLocked: false,
  isTouch: false,
  controls: 'drag' as ControlScheme,
  isErasing: false,
  ...patch,
});

const LOCKED_KEY = '{0}拆 · {1}搭 · {2}吸管 · {3}换材质';
const NEEDS_LOCK_KEY = '点击画面锁定准星 · 按 {0} 切换视角';

/** 4 个新键：中文原文与 en.ts 英文映射（规范 1.6） */
const NEW_TEXT = [
  ['{0}搭，拖动连搭 · {1}吸管 · 材质在工具栏换', '{0} place, drag to extend · {1} pick · change material in the toolbar'],
  ['按住{0}拆 · {1}吸管 · 材质在工具栏换', 'Hold {0} to break · {1} pick · change material in the toolbar'],
  ['点按搭，拖动连搭 · 材质在工具栏换', 'Tap to place, drag to extend · change material in the toolbar'],
  ['按住拆 · 材质在工具栏换', 'Hold to break · change material in the toolbar'],
] as const;

describe('v4.1A masonryHintOf', () => {
  test('A38 六种状态映射到对应枚举', () => {
    const cases: ReadonlyArray<[MasonryHint, HintInput]> = [
      ['locked', input({ isLocked: true, controls: 'mc' })],
      ['needsLock', input({ controls: 'mc' })],
      ['drag', input({ controls: 'drag' })],
      ['dragErase', input({ controls: 'drag', isErasing: true })],
      ['touch', input({ isTouch: true, controls: 'drag' })],
      ['touchErase', input({ isTouch: true, controls: 'drag', isErasing: true })],
    ];
    for (const [expected, state] of cases) {
      expect(masonryHintOf(state), expected).toBe(expected);
    }
  });

  test('A39 锁定优先级最高：触屏 + 拆除中仍返回 locked', () => {
    expect(masonryHintOf(input({ isLocked: true, isTouch: true, controls: 'drag', isErasing: true }))).toBe('locked');
    expect(masonryHintOf(input({ isLocked: true, isTouch: true, controls: 'mc', isErasing: false }))).toBe('locked');
  });

  test('触屏优先于 mc；未锁定 mc 选拆除仍提示先锁定', () => {
    expect(masonryHintOf(input({ isTouch: true, controls: 'mc' }))).toBe('touch');
    expect(masonryHintOf(input({ isTouch: true, controls: 'mc', isErasing: true }))).toBe('touchErase');
    expect(masonryHintOf(input({ isTouch: false, controls: 'mc', isErasing: true }))).toBe('needsLock');
  });
});

describe('v4.1A A40 PlayOverlay 与 en.ts 文案', () => {
  const overlay = read('src/ui/PlayOverlay.tsx');
  const enSource = read('src/i18n/en.ts');

  test('4 个新键在 PlayOverlay 与 en.ts 中均存在，中英占位符集合一致', () => {
    for (const [zh, en] of NEW_TEXT) {
      expect(overlay, `PlayOverlay 缺少中文键：${zh}`).toContain(zh);
      expect(enSource, `en.ts 缺少中文键：${zh}`).toContain(zh);
      expect(enSource, `en.ts 缺少英文值：${en}`).toContain(en);
      expect(EN[zh], zh).toBe(en);
      expect(placeholders(zh), zh).toEqual(placeholders(en));
      expect(placeholders(en), en).toEqual(placeholders(EN[zh] ?? ''));
      expect(EN[zh], `${zh} 不应残留中文`).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  test('原 locked 键与英文映射保留，占位符 {0}-{3} 完整', () => {
    expect(overlay, 'PlayOverlay 缺少原 locked 键').toContain(LOCKED_KEY);
    expect(enSource, 'en.ts 缺少原 locked 键').toContain(LOCKED_KEY);
    expect(EN[LOCKED_KEY]).toBe('{0} break · {1} place · {2} pick · {3} change material');
    expect(placeholders(LOCKED_KEY)).toEqual(['{0}', '{1}', '{2}', '{3}']);
    expect(placeholders(EN[LOCKED_KEY] ?? '')).toEqual(placeholders(LOCKED_KEY));
  });

  test('needsLock 复用既有键且英文映射仍在', () => {
    expect(overlay).toContain(NEEDS_LOCK_KEY);
    expect(EN[NEEDS_LOCK_KEY]).toBe('Click the view to lock the reticle · {0} to cycle views');
    expect(placeholders(EN[NEEDS_LOCK_KEY] ?? '')).toEqual(placeholders(NEEDS_LOCK_KEY));
  });
});
