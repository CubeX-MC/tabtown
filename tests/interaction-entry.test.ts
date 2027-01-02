import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { KEYMAP, interactKeyAction, keyLabel } from '../src/state/keymap';

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('one interaction entry per camera view', () => {
  test('2.5D interacts with F, every other view with right-click', () => {
    expect(keyLabel(interactKeyAction('2.5d'))).toBe('F');
    for (const mode of ['3d', '1p', 'overview'] as const) expect(interactKeyAction(mode)).toBe('pointerSecondary');
  });

  test('no key is bound to a separate inspect action', () => {
    expect(KEYMAP).not.toHaveProperty('inspect');
    expect(Object.values(KEYMAP).flatMap((b) => [...b.codes] as string[])).not.toContain('KeyI');
    for (const rel of ['src/app/interact.ts', 'src/ui/HudOverlay.tsx', 'src/ui/Onboarding.tsx']) {
      expect(read(rel), rel).not.toMatch(/executeDirectInspect|'inspect'/);
    }
  });

  test('F is ignored outside 2.5D and right-click no longer doubles as an entry in 2.5D', () => {
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).toContain("isActionKey('interact', e) && cameraMode === '2.5d'");
    expect(hud).not.toContain('executeMcRmb');
    expect(read('src/world/controls/freePointer.ts')).not.toMatch(/\binteract\(town\)/);
  });
});
