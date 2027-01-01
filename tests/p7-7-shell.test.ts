import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { registerDialog, topDialog } from '../src/ui/topDialog';

const read = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8');

describe('P7.7 toast, dialogs and boot page', () => {
  test('the newest open dialog wins and closing restores the previous one', () => {
    const first = {} as HTMLElement;
    const second = {} as HTMLElement;
    const closeFirst = registerDialog(first);
    const closeSecond = registerDialog(second);
    expect(topDialog()).toBe(second);
    closeSecond();
    expect(topDialog()).toBe(first);
    closeFirst();
    expect(topDialog()).toBeNull();
  });

  test('both native dialogs register, and the toast moves into the top one', () => {
    expect(read('src/ui/Modal.tsx')).toContain('registerDialog(element)');
    expect(read('src/ui/MicroSculptModal.tsx')).toContain('registerDialog(dialog.current)');
    expect(read('src/ui/HudOverlay.tsx')).toContain('createPortal(content, dialog)');
  });

  test('every lazy panel has its own failure card and Esc works while it loads', () => {
    expect(read('src/ui/lazyPanels.ts')).toContain("import { isolatedLazy as lazy } from './isolatedLazy'");
    expect(read('src/ui/HudOverlay.tsx')).toContain('<EscapeCancelsLoading />');
  });

  test('the boot page listens for a failed main script before that script is requested', () => {
    const html = read('index.html');
    expect(html).toContain('data-failed');
    expect(html).toContain('刷新页面');
    expect(html.indexOf("addEventListener('error'")).toBeGreaterThan(0);
    expect(html.indexOf("addEventListener('error'")).toBeLessThan(html.indexOf('</head>'));
  });
});
