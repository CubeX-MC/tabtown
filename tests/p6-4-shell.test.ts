import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasSeenOnboarding, markOnboarded, ONBOARD_KEY } from '../src/ui/onboardingState';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('P3-4 top-layer toast', () => {
  it('renders the toast via the Popover API with a fixed high-z fallback', () => {
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).toContain("area.setAttribute('popover', 'manual')");
    expect(hud).toContain('area.showPopover()');
    expect(hud).toContain('area.hidePopover()');
    expect(hud).toContain('data-toast-layer="popover"');
    expect(hud).toContain("matches(':popover-open')");
    const css = read('src/styles.css');
    expect(css).toContain('.toast-area[popover]');
    expect(css).toContain('.toast-area[popover]:not(:popover-open)');
    expect(css).toContain('z-index: 1000');
    expect(css).toMatch(/\.toast \{ pointer-events: auto; \}/);
    // Toast stays mounted outside the modal Suspense boundary so feedback never waits for lazy chunks.
    const toastIndex = hud.indexOf('<Toast />');
    const modalSuspense = hud.lastIndexOf('<Suspense fallback={<div className="lazy-fallback"');
    expect(toastIndex).toBeGreaterThan(0);
    expect(toastIndex).toBeLessThan(modalSuspense);
  });
});

describe('P3-5 single-row toolbar and unified bottom HUD grid', () => {
  it('folds secondary tools into a keyboard/pointer accessible 更多 menu on narrow screens', () => {
    const toolbar = read('src/ui/Toolbar.tsx');
    expect(toolbar).toContain('className="toolbar-secondary"');
    expect(toolbar).toContain('className="toolbar-more-wrap"');
    expect(toolbar).toContain("aria-label={t('更多')}");
    expect(toolbar).toContain('aria-haspopup="menu"');
    expect(toolbar).toContain('role="menu"');
    expect(toolbar).toContain("prefetchPanel('settings')");
    expect(toolbar).toContain("prefetchPanel('map')");
    expect(toolbar).toContain("prefetchPanel('claims')");
    expect(toolbar).toContain("prefetchPanel('build')");
    expect(toolbar).toContain("onAudioStateChange(() => setAudioOn(isSoundOn()))");
    const css = read('src/styles.css');
    const toolbarBlock = css.slice(css.indexOf('/* P3-5: toolbar is a single line.'));
    expect(toolbarBlock).toContain('flex-wrap: nowrap');
    expect(toolbarBlock).toContain('@media (max-width: 1180px)');
    expect(toolbarBlock).toContain('.toolbar-secondary { display: none; }');
    expect(toolbarBlock).toContain('.toolbar-more-wrap { display: block; }');
    expect(toolbarBlock).toContain('.toolbar-more-menu');
  });

  it('docks chat, vitals, inventory and build/nearby cues in one named grid (desktop) with mobile fallbacks', () => {
    const css = read('src/styles.css');
    const grid = css.slice(css.indexOf('/* P3-5: every docked bottom block participates in one grid'));
    expect(grid).toContain('grid-template-areas:');
    expect(grid).toContain('"top top"');
    expect(grid).toContain('"chat vitals"');
    expect(grid).toContain('"chat inventory"');
    expect(grid).toContain('.hud-bottom .chat {');
    expect(grid).toContain('.hud-bottom .vitals-dock {');
    expect(grid).toContain('.hud-bottom .inventory-dock {');
    expect(grid).toContain('.hud-bottom .build {');
    expect(grid).toContain('.hud-bottom .nearby {');
    expect(grid).toContain('.hud[data-chronicle-open="1"] .hud-bottom-top');
    expect(grid).toContain('.hud-bottom, .hud-bottom-top { display: contents; }');
    expect(grid).toContain('.hud[data-chronicle-open="1"] .mobile-controls { display: none; }');
    expect(grid).toContain('.hud[data-chronicle-open="1"] .onboarding,');
    expect(grid).toContain('.hud[data-building="1"] .onboarding { display: none; }');
    const hud = read('src/ui/HudOverlay.tsx');
    expect(hud).toContain('className="hud-bottom"');
    expect(hud).toContain('className="hud-bottom-top"');
    expect(hud).toContain("data-chronicle-open={isChronicleOpen ? '1' : '0'}");
    expect(hud).toContain("data-building={isBuilding ? '1' : '0'}");
    expect(hud).toContain('{isBuilding && !isLocked && <BuildToolbar />}');
    expect(hud).toContain('<NearbyPrompt />');
    expect(hud).toContain('<ChatPanel />');
    expect(hud).toContain('<VitalsHud />');
    expect(hud).toContain('<InventoryHotbar />');
  });
});

describe('P3-6 static placeholder, lazy panels and chunk layout', () => {
  it('puts a JS-independent painted placeholder before the module script', () => {
    const html = read('index.html');
    expect(html).toContain('id="boot-splash"');
    expect(html).toContain('正在点亮路灯');
    expect(html).toContain('TabTown');
    expect(html).toContain('<style>');
    expect(html).toContain('boot-bar');
    expect(html.indexOf('id="boot-splash"')).toBeLessThan(html.indexOf('<script type="module"'));
    expect(html).toContain('id="root"');
    const splash = html.slice(html.indexOf('<div id="root">'), html.indexOf('</div>', html.indexOf('id="boot-splash"')));
    expect(splash).not.toContain('<script');
  });

  it('lazy-loads every low-frequency panel through one module with hover prefetch', () => {
    const hud = read('src/ui/HudOverlay.tsx');
    const lazy = read('src/ui/lazyPanels.ts');
    for (const name of [
      'SettingsModal', 'ChronicleDrawer', 'TownMapModal', 'ClaimsModal', 'Onboarding', 'DebugPanel',
      'ContainerModal', 'RelicModal', 'ArchiveMintModal', 'MediaStationModal',
    ]) {
      expect(lazy, name).toContain(`export const ${name} = lazy(`);
    }
    for (const mod of ['./SettingsModal', './TownMapModal', './ChronicleDrawer', './ClaimsModal', './Onboarding', './DebugPanel', './ArchiveMintModal', './ContainerModal']) {
      expect(lazy).toContain(`import('${mod}')`);
    }
    expect(lazy).toContain('prefetchPanel');
    expect(lazy).toContain('settings: () => import(\'./SettingsModal\')');
    expect(lazy).toContain('map: () => import(\'./TownMapModal\')');
    expect(lazy).toContain('claims: () => import(\'./ClaimsModal\')');
    expect(lazy).toContain('build: () => import(\'./BuildToolbar\')');
    // HudOverlay must not statically import the heavy/low-frequency panels.
    for (const heavy of ['./SettingsModal', './TownMapModal', './ChronicleDrawer', './ClaimsModal', './Onboarding', './DebugPanel', './ArchiveMintModal', './RelicModal', './MediaStationModal', './ContainerModal', './PostcardModal', './TownMapModal']) {
      expect(hud, heavy).not.toContain(`from '${heavy}'`);
    }
    expect(hud).toContain("from './lazyPanels'");
    expect(hud).toContain('<Suspense fallback={<div className="lazy-fallback"');
    expect(hud).toContain('{isChronicleOpen && <Suspense fallback={null}><ChronicleDrawer /></Suspense>}');
    expect(hud).toContain('{containerModalId && <ContainerModal />}');
    expect(hud).toContain('{showOnboarding && <Suspense fallback={null}><Onboarding /></Suspense>}');
    // uqr is only reachable through the lazy Settings chunk.
    const uqrImports = [];
    for (const file of ['src/ui/HudOverlay.tsx', 'src/ui/lazyPanels.ts', 'src/ui/Toolbar.tsx']) {
      if (read(file).includes("from 'uqr'")) uqrImports.push(file);
    }
    expect(uqrImports).toEqual([]);
    expect(read('src/ui/settings/DeviceSettings.tsx')).toContain("from 'uqr'");
    expect(hud).toContain('hasSeenOnboarding');
  });

  it('keeps onboarding state in a tiny eager helper used by the lazy chunk', () => {
    expect(ONBOARD_KEY).toBe('tabtown-onboarded-v2');
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    expect(hasSeenOnboarding()).toBe(false);
    markOnboarded();
    expect(store.get(ONBOARD_KEY)).toBe('1');
    expect(hasSeenOnboarding()).toBe(true);
    expect(read('src/ui/Onboarding.tsx')).toContain("from './onboardingState'");
  });

  it('splits stable vendor chunks and heavy app subsystems, with a 500 kB warning policy that names exact offenders', async () => {
    const cfg = read('vite.config.ts');
    expect(cfg).toContain('chunkSizeWarningLimit: CHUNK_WARN_LIMIT_KB');
    expect(cfg).toMatch(/const CHUNK_WARN_LIMIT_KB = 500;/);
    expect(cfg).toContain("'vendor-three'");
    expect(cfg).toContain("'vendor-react'");
    expect(cfg).toContain("'vendor-yjs'");
    expect(cfg).toContain("'vendor-net'");
    expect(cfg).toContain("'agent-runtime'");
    expect(cfg).toContain("'world-props'");
    expect(cfg).toContain('manualChunks');
    expect(cfg).toContain('CHUNK_WARNING_ALLOWLIST');
    expect(cfg).toMatch(/vendor-three\|transformers\|web-llm\|onnx\|model\|lib/);
    expect(cfg).toContain('Some chunks are larger than');
    expect(cfg).toContain("readdirSync(join(outDir, 'assets'))");
    expect(cfg).toContain('p64-chunk-budget-policy');
    // Sanity-check the chunking function semantics by evaluating it in isolation.
    const mod = await import('../vite.config');
    expect(mod.default).toBeTruthy();
    expect((mod.default as { build?: { chunkSizeWarningLimit?: number } }).build?.chunkSizeWarningLimit).toBe(500);
  });
});
