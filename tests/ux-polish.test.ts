import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MICRO_PRESETS, generateSeedSmallvilleArtifacts } from '../packages/core/src/index';
import { testBridgeConnection } from '../src/agent/engines/bridgeEngine';
import {
  aiStatusSummary,
  buildDaemonCommands,
  chatScopeAt,
  checkCatalogPlacement,
  cycleHotbarSlot,
  isInputFocused,
  loadTouchPref,
  normalizeJoystickVector,
  QUICK_CHAT_CHIPS,
  roomIdFromSearch,
  rotateMicroSpecY,
  sampleVoxelMaterial,
  saveTouchPref,
  stepBuildRotation,
} from '../src/state/ux';
import { layoutOf } from '../src/world/layout';

describe('TabTown UX Polish Helpers', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('input focus isolation guard blocks hotkeys in inputs, textareas, selects, contentEditable, and open modals', () => {
    const el = (props: Record<string, unknown>) => props as unknown as EventTarget;
    expect(isInputFocused(el({ tagName: 'INPUT' }), null, 'none')).toBe(true);
    expect(isInputFocused(el({ tagName: 'textarea' }), null, 'none')).toBe(true);
    expect(isInputFocused(el({ tagName: 'SELECT' }), null, 'none')).toBe(true);
    expect(isInputFocused(el({ tagName: 'DIV', isContentEditable: true }), null, 'none')).toBe(true);
    expect(isInputFocused(el({ tagName: 'BUTTON', closest: (sel: string) => sel.includes('dialog') }), null, 'none')).toBe(true);
    expect(isInputFocused(el({ tagName: 'BODY' }), null, 'settings')).toBe(true);
    expect(isInputFocused(el({ tagName: 'BODY' }), el({ tagName: 'INPUT' }), 'none')).toBe(true);

    // Allowed when focused on canvas/body and no blocking modal is open
    expect(isInputFocused(el({ tagName: 'CANVAS' }), el({ tagName: 'BODY' }), 'none')).toBe(false);
    expect(isInputFocused(null, null, 'debug')).toBe(false);
  });

  test('placement ghost rotation math & obstacle collision checks', () => {
    expect(stepBuildRotation(0, 45)).toBeCloseTo(Math.PI / 4);
    expect(stepBuildRotation((7 * Math.PI) / 4, 45)).toBeCloseTo(0);
    expect(stepBuildRotation(0, 90)).toBeCloseTo(Math.PI / 2);

    const spec = MICRO_PRESETS.trophy_cup!;
    expect(rotateMicroSpecY(spec, 0)).toBe(spec);
    const turned = rotateMicroSpecY(spec, Math.PI / 2);
    expect(turned.parts.length).toBe(spec.parts.length);
    expect(turned.parts[0]!.rot[1]).toBeCloseTo(Math.PI / 2, 2);

    const layout = layoutOf('0_0');
    // Central fountain at (0, 0) must be invalid
    expect(checkCatalogPlacement(0, 0, [], [], layout.footprints, { x: 0, z: 0 })).toEqual({ valid: false, reason: 'obstacle' });
    // Clear grass spot far from footprints
    expect(checkCatalogPlacement(20, 2, [], [], layout.footprints, { x: 0, z: 0 })).toEqual({ valid: true, reason: 'ok' });
    // Overlapping prop or ground artifact must be rejected
    expect(
      checkCatalogPlacement(20, 2, [{ prefabId: 'bench', pos: { x: 20, y: 0, z: 2 } }], [], layout.footprints, { x: 0, z: 0 }),
    ).toEqual({ valid: false, reason: 'overlap' });
    expect(
      checkCatalogPlacement(20, 2, [], [{ parentKind: 'chunk_ground', pos: { x: 20.2, y: 0, z: 2.1 } }], layout.footprints, { x: 0, z: 0 }),
    ).toEqual({ valid: false, reason: 'overlap' });
  });

  test('eyedropper brush samples valid solid voxels and rejects air or out-of-bounds', () => {
    const cells = new Uint8Array(4096);
    cells[(2 << 8) | (3 << 4) | 4] = 11; // material 11 at (4,2,3)
    expect(sampleVoxelMaterial(cells, 4, 2, 3)).toBe(11);
    expect(sampleVoxelMaterial(cells, 0, 0, 0)).toBeNull();
    expect(sampleVoxelMaterial(cells, -1, 0, 0)).toBeNull();
    expect(sampleVoxelMaterial(cells, 16, 0, 0)).toBeNull();
    expect(sampleVoxelMaterial(cells, 1.5, 0, 0)).toBeNull();
    cells[(0 << 8) | (0 << 4) | 0] = 20;
    expect(sampleVoxelMaterial(cells, 0, 0, 0)).toBeNull();
  });

  test('quick chat broadcast scope switches to chunk when near plaza_microphone', () => {
    const seeds = generateSeedSmallvilleArtifacts('0_0');
    const mic = seeds.find((s) => s.catalogId === 'plaza_microphone')!;
    expect(chatScopeAt({ x: mic.pos!.x + 0.4, z: mic.pos!.z }, seeds)).toEqual({
      channel: 'chunk',
      isMic: true,
      radiusM: 32,
    });
    expect(chatScopeAt({ x: 25, z: 25 }, seeds)).toEqual({
      channel: 'proximity',
      isMic: false,
      radiusM: 32,
    });
    expect(QUICK_CHAT_CHIPS.length).toBeGreaterThanOrEqual(4);
  });

  test('mobile virtual joystick vector normalization applies deadzone, clamping, and outer-rim sprint', () => {
    expect(normalizeJoystickVector(0, 0, 44)).toMatchObject({ x: 0, y: 0, magnitude: 0, isSprinting: false });
    // Inside deadzone
    expect(normalizeJoystickVector(2, 1, 44)).toMatchObject({ x: 0, y: 0, magnitude: 0, isSprinting: false });
    // Halfway up (negative screen dy => positive forward y)
    const half = normalizeJoystickVector(0, -22, 44);
    expect(half.x).toBeCloseTo(0);
    expect(half.y).toBeGreaterThan(0.3);
    expect(half.y).toBeLessThan(0.6);
    expect(half.isSprinting).toBe(false);
    // Past outer rim => clamped to magnitude 1 and sprint active
    const sprint = normalizeJoystickVector(100, 0, 44);
    expect(sprint.magnitude).toBeCloseTo(1);
    expect(sprint.knobX).toBeCloseTo(44);
    expect(sprint.x).toBeCloseTo(1);
    expect(sprint.isSprinting).toBe(true);
  });

  test('AI status pill summary, daemon command builder, hotbar cycle, and touch prefs', () => {
    expect(aiStatusSummary({ engineState: 'ready', engineTier: 0, standInOn: false, sovereignOn: false, rentalOn: false }))
      .toEqual({ mode: 'off', activeRoles: 0, tone: 'muted' });
    expect(aiStatusSummary({ engineState: 'loading', engineTier: 1, standInOn: true, sovereignOn: false, rentalOn: false }))
      .toEqual({ mode: 'loading', activeRoles: 1, tone: 'amber' });
    expect(aiStatusSummary({ engineState: 'ready', engineTier: 2, hasBridge: false, standInOn: true, sovereignOn: false, rentalOn: true }))
      .toEqual({ mode: 'local', activeRoles: 2, tone: 'teal' });
    expect(aiStatusSummary({ engineState: 'ready', engineTier: 3, hasBridge: true, standInOn: false, sovereignOn: true, rentalOn: false }))
      .toEqual({ mode: 'bridge', activeRoles: 1, tone: 'teal' });
    expect(aiStatusSummary({ engineState: 'ready', engineTier: 0, standInOn: false, sovereignOn: false, rentalOn: false, mcpConnectedCount: 1 }))
      .toEqual({ mode: 'mcp', activeRoles: 0, tone: 'teal' });

    const defCmds = buildDaemonCommands('default', '0_0');
    expect(defCmds.cli).toContain('npx tabtown-daemon');
    expect(defCmds.cli).not.toContain('--room');
    expect(buildDaemonCommands('town', '0_0').cli).not.toContain('--room');
    const roomCmds = buildDaemonCommands('studio-42', '1_-2');
    expect(roomCmds.cli).toContain('--room studio-42');
    expect(roomCmds.cli).toContain('--chunks 1_-2');
    expect(JSON.parse(roomCmds.mcpConfig).mcpServers.tabtown.args).toContain('studio-42');
    expect(buildDaemonCommands('bad room!!', 'invalid').room).toBe('town');

    expect(roomIdFromSearch('?room=my_town-1')).toBe('my_town-1');
    expect(roomIdFromSearch('?room=default')).toBe('town');
    expect(roomIdFromSearch('?room=main')).toBe('town');
    expect(roomIdFromSearch('?room=bad%20room')).toBe('town');
    expect(roomIdFromSearch('')).toBe('town');

    expect(cycleHotbarSlot(0, -1, 8)).toBe(7);
    expect(cycleHotbarSlot(7, 1, 8)).toBe(0);
    expect(cycleHotbarSlot(3, 0, 8)).toBe(3);

    expect(loadTouchPref()).toBe('auto');
    saveTouchPref('on');
    expect(loadTouchPref()).toBe('on');
    saveTouchPref('off');
    expect(loadTouchPref()).toBe('off');
  });

  test('bridge one-click connection probe handles ok, HTTP error, and invalid URL', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ id: 'qwen3.5:9b' }, { id: 'llama3.2' }] }),
    })));
    const ok = await testBridgeConnection('http://localhost:11434/v1');
    expect(ok.ok).toBe(true);
    expect(ok.models).toEqual(['qwen3.5:9b', 'llama3.2']);
    expect(ok.latencyMs).toBeGreaterThanOrEqual(1);

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401 })));
    const fail = await testBridgeConnection('http://localhost:11434/v1', 'bad');
    expect(fail.ok).toBe(false);
    expect(fail.error).toContain('401');

    const invalid = await testBridgeConnection('ftp://nope');
    expect(invalid.ok).toBe(false);
  });
});
