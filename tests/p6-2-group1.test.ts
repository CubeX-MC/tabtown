import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CommandErrorCode } from '../packages/core/src/protocol/commands';
import { describeCommandError } from '../src/app/commandCopy';
import { mutateHint } from '../src/app/artifactCopy';
import { isRawErrorCode } from '../src/state/ux';
import {
  KEYMAP, KEY_LABELS, MOVEMENT_VECTORS, isBrowserShortcut, isKeyCode, keyCombo, keyLabel, keyTag,
} from '../src/state/keymap';
import { showToast, useTownStore } from '../src/state/useTownStore';
import { createDismantleConfirmGuard, formatDirectArtifactHint } from '../src/world/directActions';
import { ErrorBoundary, probeWebGLWith } from '../src/ui/ErrorBoundary';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const srcFiles = (dir: string, exts: readonly string[]): string[] =>
  (readdirSync(dir, { recursive: true }) as string[])
    .map((f) => join(dir, f).replace(/\\/g, '/'))
    .filter((f) => exts.some((ext) => f.endsWith(ext)))
    .sort();

const parse = (file: string) => ts.createSourceFile(
  file,
  readFileSync(file, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
);

/** Collect every string literal / template chunk in a file (comments and code identifiers excluded). */
const stringChunks = (file: string): string[] => {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) out.push(node.text);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(file));
  return out;
};

describe('P1-3 single keymap source of truth', () => {
  const uiFiles = srcFiles(join(ROOT, 'src/ui'), ['.tsx']);
  const hintSources = [
    ...uiFiles,
    join(ROOT, 'src/world/directActions.ts').replace(/\\/g, '/'),
    join(ROOT, 'src/app/interact.ts').replace(/\\/g, '/'),
    join(ROOT, 'src/app/townClient.ts').replace(/\\/g, '/'),
  ];

  it('centralises every real binding and display label', () => {
    expect(KEYMAP.interact.codes).toEqual(['KeyF']);
    expect(KEYMAP.inventory.codes).toEqual(['KeyE']);
    expect(KEYMAP.haul.codes).toEqual(['KeyG']);
    expect(KEYMAP.crouch.codes).toEqual(['KeyC']);
    expect(KEYMAP.crouch.codes).not.toContain('ControlLeft');
    expect(KEYMAP.meshOverlay.codes).toEqual(['KeyM']);
    expect(KEYMAP.meshOverlay.codes).not.toContain('Tab');
    expect(KEYMAP.switchTarget.codes).toEqual(['Tab']);
    expect(KEYMAP.poseMenu.codes).toEqual(['KeyX']);
    expect(KEYMAP.drop.codes).toEqual(['KeyQ']);
    expect(KEYMAP.rotateBuild.codes).toEqual(['KeyR']);
    expect(KEYMAP.dismantle.codes).toEqual(['Delete', 'Backspace']);
    expect(keyLabel('interact')).toBe('F');
    expect(keyLabel('cancel')).toBe('Esc');
    expect(keyTag('haul')).toBe('[G]');
    expect(keyCombo('inventory', 'cancel')).toBe('E / Esc');
    expect(keyLabel('pointerPrimary')).toBe('左键');
    expect(keyLabel('pointerSecondary')).toBe('右键');
    expect(isKeyCode('crouch', 'KeyC')).toBe(true);
    expect(isKeyCode('crouch', 'ControlLeft')).toBe(false);
    // Every directional binding is derived from the same table.
    expect(MOVEMENT_VECTORS.KeyW).toEqual([0, 1]);
    expect(MOVEMENT_VECTORS.KeyS).toEqual([0, -1]);
    expect(MOVEMENT_VECTORS.KeyA).toEqual([-1, 0]);
    expect(MOVEMENT_VECTORS.KeyD).toEqual([1, 0]);
    expect(KEY_LABELS.length).toBeGreaterThan(10);
    // Labels are bilingual through t() for the mouse hints.
    expect(KEY_LABELS).toContain('左键');
  });

  it('all <kbd> hints are rendered from the keymap, never hardcoded text', () => {
    const bad: string[] = [];
    for (const file of uiFiles) {
      const src = readFileSync(file, 'utf8');
      for (const match of src.matchAll(/<kbd(?:\s[^>]*)?>([\s\S]*?)<\/kbd>/g)) {
        // Strip JSX expressions (`{...}`) and whitespace; leftover characters would be hardcoded key text.
        const leftover = match[1]!.replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '').replace(/\s+/g, '');
        if (leftover.length > 0) bad.push(`${file}: <kbd>${match[1]}</kbd>`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('no raw bracketed, parenthesised or "按 X" key hints remain in interface strings', () => {
    const keys = 'G|E|F|Q|R|H|V|X|B|I|K|C|M|Del|Delete|Tab|Space|Esc|Enter|左键|右键|中键|滚轮';
    const patterns = [
      new RegExp(`\\[(?:${keys})(?:\\s*/\\s*[A-Za-z]+)?\\]`),
      new RegExp(`（(?:G|E|F|Q|R|H|V|X|B|I|K|C|M|Tab|Esc|Space|Del|Enter)）`),
      new RegExp(`按\\s*\\[?(?:${keys})\\]?(?![A-Za-z0-9])`),
      /双击/,
    ];
    const bad: string[] = [];
    for (const file of hintSources) {
      if (file.endsWith('keymap.ts')) continue;
      for (const chunk of stringChunks(file)) {
        if (patterns.some((re) => re.test(chunk))) bad.push(`${file.replace(ROOT, '')}: ${chunk}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('Onboarding guides follow the current camera mode and fixed legacy key hints are gone', () => {
    const onboarding = read('src/ui/Onboarding.tsx');
    expect(onboarding).toContain("cameraMode === 'overview'");
    expect(onboarding).toContain("cameraMode === '2.5d'");
    expect(onboarding).toContain("keyLabel('interact')");
    expect(onboarding).toContain("keyLabel('switchTarget')");
    expect(onboarding).not.toContain('双击');
    expect(onboarding).not.toContain('使用、坐下');
    expect(onboarding).not.toContain('Ctrl / C');
    for (const rel of ['src/ui/PoseMenu.tsx', 'src/ui/ArtifactStage.tsx', 'src/ui/Toolbar.tsx', 'src/ui/RitualHud.tsx', 'src/ui/PlayOverlay.tsx', 'src/ui/HaulHud.tsx']) {
      const src = read(rel);
      if (rel.endsWith('RitualHud.tsx')) {
        // Beckon no longer advertises the haul key.
        expect(src).not.toContain('<kbd>');
        expect(src).not.toContain("t('G')");
      } else {
        expect(src, rel).toContain('../state/keymap');
      }
    }
    const toolbar = read('src/ui/Toolbar.tsx');
    expect(toolbar).toContain("keyLabel('meshOverlay')");
    expect(toolbar).not.toContain('（Tab）');
    expect(toolbar).not.toContain('（G）');
    expect(read('src/ui/PoseMenu.tsx')).toContain("keyLabel('interact')");
  });

  it('keyboard dispatch and HUD hotkeys use the keymap, filter repeats, and release Ctrl/Meta/Alt combos', () => {
    const keyboard = read('src/world/controls/keyboard.ts');
    const hud = read('src/ui/HudOverlay.tsx');
    expect(keyboard).toContain("from '../../state/keymap'");
    expect(keyboard).toContain('isBrowserShortcut(e)');
    expect(keyboard).not.toContain('ControlLeft');
    expect(keyboard).not.toContain('ctrlHeld');
    expect(keyboard).not.toContain('beforeunload');
    expect(keyboard).not.toContain("'KeyF'");
    expect(keyboard).not.toContain("'KeyE'");
    expect(hud).toContain('if (e.repeat) return;');
    expect(hud).toContain('isBrowserShortcut(e)');
    expect(hud).not.toContain("e.code === 'KeyF'");
    expect(hud).not.toContain("e.code === 'KeyC'");
    expect(hud).not.toContain("e.code === 'Tab'");
    // Neutralise the default on Ctrl/Meta/Alt combinations.
    expect(isBrowserShortcut({ ctrlKey: true })).toBe(true);
    expect(isBrowserShortcut({ metaKey: true })).toBe(true);
    expect(isBrowserShortcut({ altKey: true })).toBe(true);
    expect(isBrowserShortcut({})).toBe(false);
    // Ctrl+F/C/V/+/- must never be prevented by our handlers.
    for (const code of ['KeyF', 'KeyC', 'KeyV', 'Equal', 'Minus', 'KeyW']) {
      expect(isBrowserShortcut({ ctrlKey: true, code })).toBe(true);
    }
  });
});

describe('P1-4 dismantle confirmation requires a release and offers undo semantics', () => {
  const makeArt = (massKg: number) => ({
    artifactId: 'bldg_1', name: 'Hall', parentKind: 'chunk_ground', parentId: '0_0', pos: { x: 0, y: 0, z: 0 },
    creatorPeerId: 'me', holderPeerId: 'me', stateText: 'idle', accessRule: 'public', portable: false,
    createdAt: 1, lastMutatedAt: 1, lastWitnessedAt: 0, recentWitnesses: [], historyTail: [],
    physics: { massKg, hardness: 3, durability: 100, maxDurability: 100, footprintRadiusM: 2 },
  });

  it('heavy dismantle stays in confirm until the key is released', () => {
    const guard = createDismantleConfirmGuard(2500);
    const heavy = makeArt(1800);
    expect(guard.check(heavy as never, 'me', 1000)).toBe('confirm');
    // Holding the key (auto-repeat) or pressing again before releasing never dismantles.
    expect(guard.check(heavy as never, 'me', 1100)).toBe('confirm');
    expect(guard.check(heavy as never, 'me', 2000)).toBe('confirm');
    expect(guard.pendingId()).toBe('bldg_1');
    guard.release();
    expect(guard.check(heavy as never, 'me', 2200)).toBe('dismantle');
    expect(guard.pendingId()).toBeNull();
  });

  it('expired confirmations restart, light props dismantle immediately, non-owners are ignored', () => {
    const guard = createDismantleConfirmGuard(2500);
    const heavy = makeArt(1800);
    expect(guard.check(heavy as never, 'me', 1000)).toBe('confirm');
    guard.release();
    expect(guard.check(heavy as never, 'me', 4000)).toBe('confirm');
    expect(guard.pendingId()).toBe('bldg_1');
    expect(guard.check(heavy as never, 'stranger', 4100)).toBe('ignore');
    expect(guard.check(makeArt(50) as never, 'me', 4200)).toBe('dismantle');
    guard.reset();
  });

  it('dismantle flow defers the world write behind a 3s undo window and hides immediately', () => {
    const interact = read('src/app/interact.ts');
    expect(interact).toContain('export const UNDO_DISMANTLE_MS = 3000;');
    expect(interact).toContain('town.hideArtifact(artifact.artifactId)');
    expect(interact).toContain('undo_dismantle');
    expect(interact).toContain('noteDismantleKeyRelease');
    expect(interact).toContain('undoPendingDismantle');
    expect(interact).toContain('pagehide');
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).toContain('noteDismantleKeyRelease');
    expect(hud).toContain('undoPendingDismantle');
    expect(hud).toContain('toastAction');
    expect(read('src/world/controls/lockedMouse.ts')).toContain('pointer.cooldownUntil');
  });

  it('crosshair hint strings are generated from the keymap but keep the readable format', () => {
    const inv = { capacity: 8, heldSlot: 0, slots: [null, null, null, null, null, null, null, null] };
    const bench = {
      ...makeArt(42),
      artifactId: 'b1', propKind: 'bench', physics: { massKg: 42, hardness: 2, durability: 60, maxDurability: 100, footprintRadiusM: 0.9 },
    } as never;
    const hint = formatDirectArtifactHint({ artifact: bench, title: '木长椅', inventory: inv as never, activeHauls: [], peerId: 'me' });
    expect(hint).toBe('木长椅 (42kg) · [右键] 坐下 · [G] 搬运 · [左键] 敲击 · [Del] 拆除');
    expect(hint).toContain(`[${keyLabel('pointerSecondary')}]`);
    expect(hint).toContain(`[${keyLabel('haul')}]`);
  });
});

describe('P1-8 command errors speak human', () => {
  const isPlainCode = (text: string) => /^[A-Z_]+$/.test(text) || /^[a-z_]+$/.test(text);

  it('covers every CommandErrorCode with localized, non-code copy', () => {
    const codes = Object.values(CommandErrorCode);
    expect(codes.length).toBe(8);
    for (const code of codes) {
      const text = describeCommandError({ code }, '坐下');
      expect(text.length, code).toBeGreaterThan(1);
      expect(isPlainCode(text), `${code} -> ${text}`).toBe(false);
      expect(text).not.toBe(code);
      expect(text).toContain('坐下');
    }
  });

  it('includes remaining seconds, missing materials and required distance', () => {
    expect(describeCommandError({ code: 'ON_COOLDOWN', cooldownRemainingMs: 1500 }, '敲击')).toContain('2 秒');
    expect(describeCommandError({ code: 'ON_COOLDOWN', cooldownRemainingMs: 400 }, '敲击')).toContain('1 秒');
    const missing = describeCommandError({
      code: 'LOCKED_PRECONDITION', reason: 'missing_item', missingItems: [{ itemId: 'flour', qty: 2 }],
    }, '烘焙');
    expect(missing).toContain('面粉');
    expect(missing).toContain('×2');
    expect(missing).toContain('烘焙');
    const far = describeCommandError({ code: 'OUT_OF_RANGE', distanceM: 3.4, requiredRadiusM: 2.8 }, '坐下');
    expect(far).toContain('0.6 米');
    expect(far).toContain('坐下');
  });

  it('accepts legacy reason strings and passes already-human copy through', () => {
    expect(describeCommandError('too_far')).toContain('走近');
    expect(describeCommandError('mutate_cooldown')).toContain('稍等');
    expect(describeCommandError('ACCESS_DENIED')).not.toBe('ACCESS_DENIED');
    expect(describeCommandError('too_far', '改动')).toBe(mutateHint('too_far'));
    expect(mutateHint('ON_COOLDOWN')).toContain('稍等');
    expect(mutateHint('这是一句已经翻译好的话')).toBe('这是一句已经翻译好的话');
    expect(describeCommandError({ code: 'LOCKED_PRECONDITION', reason: '需要面粉 ×1' }, '烘焙')).toBe('需要面粉 ×1');
  });

  it('showToast can never surface a raw enum code', () => {
    for (const raw of ['ON_COOLDOWN', 'ACCESS_DENIED', 'too_far', 'command_rejected', 'artifact_dismantled']) {
      expect(isRawErrorCode(raw)).toBe(true);
      showToast(raw);
      const state = useTownStore.getState();
      expect(state.toast).toBeTruthy();
      expect(isPlainCode(state.toast!), `toast="${state.toast}"`).toBe(false);
      expect(isRawErrorCode(state.toast!)).toBe(false);
    }
    expect(isRawErrorCode('再走近 0.6 米才能坐下')).toBe(false);
    showToast('已收进背包');
    expect(useTownStore.getState().toast).toBe('已收进背包');
  });

  it('sources do not feed verdict.code / verdict.reason directly to toasts anymore', () => {
    const town = read('src/app/townClient.ts');
    expect(town.match(/verdict\.code \?\? verdict\.reason/g) ?? []).toEqual([]);
    expect(town).toContain('describeCommandError(verdict');
    const station = read('src/ui/StationModal.tsx');
    expect(station).toContain('describeCommandError(err');
    const copy = read('src/app/artifactCopy.ts');
    expect(copy).toContain('describeCommandError(error');
    // Source scan: no showToast(...) call hands over a bare raw-code string literal.
    const bad: string[] = [];
    for (const file of [...srcFiles(join(ROOT, 'src'), ['.ts', '.tsx'])]) {
      if (file.includes('/i18n/') || file.endsWith('useTownStore.ts')) continue;
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/showToast\(\s*(['"])([A-Za-z_]+)\1/g)) {
        if (isPlainCode(m[2]!)) bad.push(`${file.replace(ROOT, '')}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('combo cooldown is surfaced on the crosshair, not as repeated toasts', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain('pointer.cooldownUntil =');
    expect(town).toContain("verdict.code === 'ON_COOLDOWN'");
    const locked = read('src/world/controls/lockedMouse.ts');
    expect(locked).toContain('pointer.cooldownUntil <= Date.now()');
    const overlay = read('src/ui/PlayOverlay.tsx');
    expect(overlay).toContain('data-cooldown');
    expect(overlay).toContain('reticle-cooldown');
    expect(overlay).toContain('pointer.cooldownUntil');
    expect(read('src/styles.css')).toContain('.reticle-cooldown');
  });
});

describe('P1-2 error boundaries and WebGL probe', () => {
  it('probes WebGL without throwing and reports availability accurately', () => {
    expect(probeWebGLWith(() => null)).toBe(false);
    expect(probeWebGLWith(() => ({ getContext: () => null }))).toBe(false);
    expect(probeWebGLWith(() => ({ getContext: (id) => (id === 'webgl2' ? {} : null) }))).toBe(true);
    expect(probeWebGLWith(() => ({ getContext: (id) => (id === 'webgl' ? {} : null) }))).toBe(true);
    expect(probeWebGLWith(() => { throw new Error('blocked'); })).toBe(false);
  });

  it('provides a class boundary with retry and explains hardware acceleration', () => {
    expect(typeof ErrorBoundary.getDerivedStateFromError).toBe('function');
    expect(ErrorBoundary.getDerivedStateFromError(new Error('boom'))).toEqual({ error: expect.any(Error) });
    const boundary = new ErrorBoundary({ children: null, scope: 'canvas' });
    expect(boundary.state.error).toBeNull();
    const source = read('src/ui/ErrorBoundary.tsx');
    expect(source).toContain('WebGLUnavailable');
    expect(source).toContain("t('重试')");
    expect(source).toContain("t('怎么打开硬件加速')");
    expect(source).toContain('使用图形加速');
  });

  it('mounts the root and canvas boundaries and gates startup on the WebGL probe', () => {
    expect(read('src/main.tsx')).toContain('<ErrorBoundary scope="app">');
    expect(read('src/main.tsx')).toContain('<App />');
    const app = read('src/App.tsx');
    expect(app).toContain("probeWebGL()");
    expect(app).toContain('<ErrorBoundary scope="canvas">');
    expect(app).toContain('<TownCanvas />');
    expect(app).toContain('<WebGLUnavailable');
    expect(app).toContain('if (!webglOk) return;');
  });
});
