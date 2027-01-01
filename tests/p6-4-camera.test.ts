import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shouldReleasePointerLock } from '../src/state/cameraMode';
import { useTownStore } from '../src/state/useTownStore';
import { THIRD_PERSON_DIST } from '../src/world/controls/cameraRig';
import {
  createPointerLockRestorer,
  isPointerLockBlocked,
  shouldRelockPointerLock,
  type PointerLockPolicyState,
  type PointerLockTransition,
} from '../src/world/controls/pointerLockPolicy';
import {
  ISO_DEFAULT_DIST,
  ISO_DIST_MAX,
  ISO_DIST_MIN,
  OVERVIEW_ALTITUDE_MAX,
  OVERVIEW_ALTITUDE_MIN,
  OVERVIEW_ALTITUDE_PER_DIST,
  OVERVIEW_DEFAULT_DIST,
  OVERVIEW_DIST_MAX,
  OVERVIEW_DIST_MIN,
  ZOOM_DEFAULTS,
  clampZoomDistance,
  createZoomMemory,
  getZoomDistance,
  overviewAltitudeToDist,
  overviewDistToAltitude,
  scaleZoomDistance,
  setZoomDistance,
  zoomModeForCamera,
} from '../src/world/controls/zoomMemory';
import { OVERVIEW_Y_MAX, OVERVIEW_Y_MIN } from '../src/world/directActions';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

// ---------------------------------------------------------------------------
// P3-9 A — per-view zoom memory (pure)
// ---------------------------------------------------------------------------

describe('P3-9 per-view zoom memory', () => {
  it('starts at 2.5D 31 / overview 32 and keeps every view independent', () => {
    const memory = createZoomMemory();
    expect(getZoomDistance(memory, '2.5d')).toBe(31);
    expect(getZoomDistance(memory, 'overview')).toBe(32);
    expect(ZOOM_DEFAULTS).toEqual({ '2.5d': 31, overview: 32 });

    // 3D always uses the fixed third-person distance and 1P has no zoom at all.
    expect(zoomModeForCamera('2.5d')).toBe('2.5d');
    expect(zoomModeForCamera('overview')).toBe('overview');
    expect(zoomModeForCamera('3d')).toBeNull();
    expect(zoomModeForCamera('1p')).toBeNull();
    expect(Object.keys(memory).sort()).toEqual(['2.5d', 'overview']);
    expect(THIRD_PERSON_DIST).toBe(4.2);

    setZoomDistance(memory, '2.5d', 22);
    expect(getZoomDistance(memory, '2.5d')).toBe(22);
    expect(getZoomDistance(memory, 'overview')).toBe(32);

    setZoomDistance(memory, 'overview', 44);
    expect(getZoomDistance(memory, '2.5d')).toBe(22);
    expect(getZoomDistance(memory, 'overview')).toBe(44);
  });

  it('restores each view after 2.5d→3d→2.5d and 2.5d→overview→2.5d switches', () => {
    const memory = createZoomMemory();
    // Mirrors PlayerController's mode switch: 3D pins THIRD_PERSON_DIST, 1P ignores dist,
    // 2.5D/overview read only their own remembered slot.
    let dist = ISO_DEFAULT_DIST;
    const enter = (mode: '2.5d' | '3d' | '1p' | 'overview') => {
      if (mode === '3d') dist = THIRD_PERSON_DIST;
      else if (mode === '2.5d') dist = getZoomDistance(memory, '2.5d');
      else if (mode === 'overview') dist = getZoomDistance(memory, 'overview');
    };

    dist = scaleZoomDistance(memory, '2.5d', 0.5); // 31 × 0.5 = 15.5 → clamped to ISO_DIST_MIN 18
    expect(dist).toBe(18);
    enter('3d');
    expect(dist).toBe(THIRD_PERSON_DIST); // 3D remains fixed; 2.5D memory is untouched
    expect(getZoomDistance(memory, '2.5d')).toBe(18);
    enter('2.5d');
    expect(dist).toBe(18);

    scaleZoomDistance(memory, '2.5d', 1.5); // 18 → 27
    enter('overview');
    expect(dist).toBe(OVERVIEW_DEFAULT_DIST);
    expect(getZoomDistance(memory, '2.5d')).toBe(27); // overview never overwrites 2.5D
    scaleZoomDistance(memory, 'overview', 0.5);
    enter('2.5d');
    expect(dist).toBe(27);
    enter('3d');
    expect(dist).toBe(THIRD_PERSON_DIST);
    expect(getZoomDistance(memory, '2.5d')).toBe(27);
    expect(getZoomDistance(memory, 'overview')).toBe(16);
    enter('overview');
    expect(dist).toBe(16);
    enter('1p');
    expect(getZoomDistance(memory, '2.5d')).toBe(27);
    expect(getZoomDistance(memory, 'overview')).toBe(16);
    enter('2.5d');
    expect(dist).toBe(27);
  });

  it('clamps 2.5D to 18..48 m and overview to the 10..48 m altitude window', () => {
    expect([ISO_DIST_MIN, ISO_DIST_MAX]).toEqual([18, 48]);
    const memory = createZoomMemory();

    expect(setZoomDistance(memory, '2.5d', 1)).toBe(18);
    expect(setZoomDistance(memory, '2.5d', 999)).toBe(48);
    expect(scaleZoomDistance(memory, '2.5d', 0.01)).toBe(18);
    expect(scaleZoomDistance(memory, '2.5d', 100)).toBe(48);

    // Overview remembers rig.dist; altitude = dist × 0.85 must stay inside [10, 48].
    expect(OVERVIEW_Y_MIN).toBe(OVERVIEW_ALTITUDE_MIN);
    expect(OVERVIEW_Y_MAX).toBe(OVERVIEW_ALTITUDE_MAX);
    expect(OVERVIEW_Y_MIN).toBe(10);
    expect(OVERVIEW_Y_MAX).toBe(48);
    expect(OVERVIEW_ALTITUDE_PER_DIST).toBe(0.85);
    expect(OVERVIEW_DIST_MIN).toBeCloseTo(OVERVIEW_Y_MIN / 0.85);
    expect(OVERVIEW_DIST_MAX).toBeCloseTo(OVERVIEW_Y_MAX / 0.85);
    expect(overviewAltitudeToDist(OVERVIEW_ALTITUDE_MIN)).toBeCloseTo(OVERVIEW_DIST_MIN);
    expect(overviewDistToAltitude(OVERVIEW_DIST_MIN)).toBeCloseTo(OVERVIEW_ALTITUDE_MIN);
    expect(overviewDistToAltitude(OVERVIEW_DIST_MAX)).toBeCloseTo(OVERVIEW_ALTITUDE_MAX);
    expect(overviewDistToAltitude(OVERVIEW_DEFAULT_DIST)).toBeCloseTo(27.2);

    expect(setZoomDistance(memory, 'overview', 0)).toBeCloseTo(OVERVIEW_DIST_MIN);
    expect(overviewDistToAltitude(getZoomDistance(memory, 'overview'))).toBeCloseTo(10);
    expect(setZoomDistance(memory, 'overview', 999)).toBeCloseTo(OVERVIEW_DIST_MAX);
    expect(overviewDistToAltitude(getZoomDistance(memory, 'overview'))).toBeCloseTo(48);
    expect(setZoomDistance(memory, 'overview', OVERVIEW_DEFAULT_DIST)).toBe(32);
    expect(scaleZoomDistance(memory, 'overview', 1000)).toBeCloseTo(OVERVIEW_DIST_MAX);
    expect(scaleZoomDistance(memory, 'overview', 0.001)).toBeCloseTo(OVERVIEW_DIST_MIN);
  });

  it('handles NaN / invalid / missing values and bad zoom factors safely', () => {
    expect(clampZoomDistance('2.5d', Number.NaN)).toBe(31);
    expect(clampZoomDistance('overview', Number.NaN)).toBe(32);
    expect(clampZoomDistance('2.5d', Number.POSITIVE_INFINITY)).toBe(48);
    expect(clampZoomDistance('2.5d', Number.NEGATIVE_INFINITY)).toBe(18);
    expect(clampZoomDistance('overview', Number.POSITIVE_INFINITY)).toBeCloseTo(OVERVIEW_DIST_MAX);
    expect(clampZoomDistance('overview', Number.NEGATIVE_INFINITY)).toBeCloseTo(OVERVIEW_DIST_MIN);
    expect(clampZoomDistance('2.5d', undefined as unknown as number)).toBe(31);

    const memory = createZoomMemory({ '2.5d': Number.NaN, overview: 999 });
    expect(getZoomDistance(memory, '2.5d')).toBe(31);
    expect(getZoomDistance(memory, 'overview')).toBeCloseTo(OVERVIEW_DIST_MAX);

    setZoomDistance(memory, '2.5d', Number.NaN);
    expect(getZoomDistance(memory, '2.5d')).toBe(31);
    memory['2.5d'] = Number.NaN; // corrupt stored value self-heals on read
    expect(getZoomDistance(memory, '2.5d')).toBe(31);

    const before = getZoomDistance(memory, '2.5d');
    expect(scaleZoomDistance(memory, '2.5d', Number.NaN)).toBe(before);
    expect(scaleZoomDistance(memory, '2.5d', 0)).toBe(before);
    expect(scaleZoomDistance(memory, '2.5d', -2)).toBe(before);
    expect(scaleZoomDistance(memory, '2.5d', Number.POSITIVE_INFINITY)).toBe(before);
    expect(getZoomDistance(memory, '2.5d')).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// P3-9 B — pointer-lock relock policy (pure)
// ---------------------------------------------------------------------------

const baseState = (over: Partial<PointerLockPolicyState> = {}): PointerLockPolicyState => ({
  cameraMode: '3d',
  controls: 'mc',
  panel: 'none',
  isPoseMenuOpen: false,
  isChatSheetOpen: false,
  isCraftOpen: false,
  isBuilding: false,
  isChronicleOpen: false,
  isArchiveMintOpen: false,
  inspectedArtifactId: null,
  inspectedRelicId: null,
  inspectedId: null,
  mediaStationId: null,
  stationModalId: null,
  containerModalId: null,
  postcard: null,
  ...over,
});

/** Every blocking overlay kind referenced by the task (key, archive, stages, modals, postcard). */
const BLOCKED_OVERLAYS: ReadonlyArray<readonly [string, Partial<PointerLockPolicyState>]> = [
  ['panel settings', { panel: 'settings' }],
  ['panel bulletin', { panel: 'bulletin' }],
  ['panel map', { panel: 'map' }],
  ['pose menu', { isPoseMenuOpen: true }],
  ['chat sheet', { isChatSheetOpen: true }],
  ['craft / inventory', { isCraftOpen: true }],
  ['chronicle drawer', { isChronicleOpen: true }],
  ['archive mint modal', { isArchiveMintOpen: true }],
  ['artifact stage', { inspectedArtifactId: 'art_stage' }],
  ['relic modal', { inspectedRelicId: 'relic_1' }],
  ['actor card', { inspectedId: 'actor_1' }],
  ['media station modal', { mediaStationId: 'art_media' }],
  ['station modal', { stationModalId: 'art_station' }],
  ['container modal', { containerModalId: 'container_1' }],
  ['postcard', { postcard: { postcard: { id: 'p1' } } }],
];

describe('P3-9 pointer-lock relock policy', () => {
  it('detects every blocking overlay, while debug/build remain unblocked', () => {
    const base = baseState();
    expect(isPointerLockBlocked(base)).toBe(false);
    expect(isPointerLockBlocked(baseState({ panel: 'debug' }))).toBe(false);
    expect(isPointerLockBlocked(baseState({ isBuilding: true }))).toBe(false);

    for (const [label, patch] of BLOCKED_OVERLAYS) {
      const blocked = baseState(patch);
      expect(isPointerLockBlocked(blocked), label).toBe(true);
      // Must agree with the existing "release on open" guard for the same overlay.
      expect(shouldReleasePointerLock(blocked, base), label).toBe(true);
    }
    expect(shouldReleasePointerLock(baseState({ isBuilding: true }), base)).toBe(false);
    expect(shouldReleasePointerLock(baseState({ panel: 'debug' }), base)).toBe(false);
  });

  it('relocks a blocked→unblocked transition only in 3d/1p + mc + desktop', () => {
    const base = baseState();
    for (const [label, patch] of BLOCKED_OVERLAYS) {
      for (const cameraMode of ['3d', '1p'] as const) {
        expect(
          shouldRelockPointerLock(
            baseState({ cameraMode }),
            baseState({ ...patch, cameraMode }),
            { isTouch: false, wasLockedBeforeOverlay: true },
          ),
          `${label} @ ${cameraMode}`,
        ).toBe(true);
      }
    }

    const open = baseState({ isCraftOpen: true });
    const closed = baseState();
    expect(shouldRelockPointerLock(closed, open, { isTouch: false, wasLockedBeforeOverlay: true })).toBe(true);
    // Touch / drag controls / 2.5D / overview never relock.
    expect(shouldRelockPointerLock(closed, open, { isTouch: true, wasLockedBeforeOverlay: true })).toBe(false);
    expect(
      shouldRelockPointerLock(
        baseState({ controls: 'drag' }),
        baseState({ controls: 'drag', isCraftOpen: true }),
        { isTouch: false, wasLockedBeforeOverlay: true },
      ),
    ).toBe(false);
    for (const cameraMode of ['2.5d', 'overview'] as const) {
      expect(
        shouldRelockPointerLock(
          baseState({ cameraMode }),
          baseState({ cameraMode, isCraftOpen: true }),
          { isTouch: false, wasLockedBeforeOverlay: true },
        ),
        cameraMode,
      ).toBe(false);
    }
    // Intentional Esc/Alt unlock (no overlay captured the lock) never relocks.
    expect(shouldRelockPointerLock(closed, open, { isTouch: false, wasLockedBeforeOverlay: false })).toBe(false);
    // Not a close (still blocked / overlay simply opening / no overlay at all) → no relock.
    expect(shouldRelockPointerLock(open, base, { isTouch: false, wasLockedBeforeOverlay: true })).toBe(false);
    expect(shouldRelockPointerLock(base, base, { isTouch: false, wasLockedBeforeOverlay: true })).toBe(false);
    expect(
      shouldRelockPointerLock(
        baseState({ inspectedId: 'actor_1' }),
        baseState({ isCraftOpen: true }),
        { isTouch: false, wasLockedBeforeOverlay: true },
      ),
    ).toBe(false);
  });

  it('arms only when a locked canvas opens an overlay and relocks on key or click close', () => {
    const lockedCtx = { isLocked: true, isTouch: false };
    const unlockedCtx = { isLocked: false, isTouch: false };
    const base = baseState();

    // Keyboard close (E toggles inventory/craft).
    const key = createPointerLockRestorer();
    expect(key.isArmed()).toBe(false);
    expect(key.onStoreChange(baseState({ isCraftOpen: true }), base, lockedCtx)).toBe('release');
    expect(key.isArmed()).toBe(true);
    // pointerlockchange lands while the panel is still open: must not disarm.
    expect(key.onStoreChange(baseState({ isCraftOpen: true }), baseState({ isCraftOpen: true }), unlockedCtx)).toBe('none');
    expect(key.isArmed()).toBe(true);
    expect(key.onStoreChange(base, baseState({ isCraftOpen: true }), unlockedCtx)).toBe('relock');
    expect(key.isArmed()).toBe(false);

    // Click close (modal × / backdrop / close-panel button) produces the same store transition.
    const click = createPointerLockRestorer();
    expect(click.onStoreChange(baseState({ inspectedArtifactId: 'art_1' }), base, lockedCtx)).toBe('release');
    expect(click.onStoreChange(base, baseState({ inspectedArtifactId: 'art_1' }), unlockedCtx)).toBe('relock');

    // 1P behaves like 3D.
    const fp = createPointerLockRestorer();
    expect(
      fp.onStoreChange(baseState({ cameraMode: '1p', isCraftOpen: true }), baseState({ cameraMode: '1p' }), lockedCtx),
    ).toBe('release');
    expect(
      fp.onStoreChange(baseState({ cameraMode: '1p' }), baseState({ cameraMode: '1p', isCraftOpen: true }), unlockedCtx),
    ).toBe('relock');

    // Opening an overlay while already unlocked never arms a restore.
    const free = createPointerLockRestorer();
    expect(free.onStoreChange(baseState({ isCraftOpen: true }), base, unlockedCtx)).toBe('release');
    expect(free.isArmed()).toBe(false);
    expect(free.onStoreChange(base, baseState({ isCraftOpen: true }), unlockedCtx)).toBe('none');
  });

  it('never relocks after intentional Esc/Alt unlock, on touch, or after leaving lock modes', () => {
    const base = baseState();
    const craft = baseState({ isCraftOpen: true });
    const unlockedCtx = { isLocked: false, isTouch: false };

    // Intentional Esc while no overlay was open (pointerlockchange disarms) → later open/close stays unlocked.
    const esc = createPointerLockRestorer();
    esc.onPointerLockLost();
    expect(esc.onStoreChange(craft, base, unlockedCtx)).toBe('release'); // opening still runs the release guard
    expect(esc.isArmed()).toBe(false);
    expect(esc.onStoreChange(base, craft, unlockedCtx)).toBe('none');

    // Overlay opened while locked, but the player leaves 3D / mc before closing it.
    const exits: ReadonlyArray<readonly [string, Partial<PointerLockPolicyState>]> = [
      ['2.5d', { cameraMode: '2.5d' }],
      ['overview', { cameraMode: 'overview' }],
      ['drag controls', { controls: 'drag' }],
    ];
    for (const [label, exit] of exits) {
      const restorer = createPointerLockRestorer();
      expect(restorer.onStoreChange(craft, base, { isLocked: true, isTouch: false })).toBe('release');
      const exitedWithOverlay = baseState({ ...exit, isCraftOpen: true });
      expect(restorer.onStoreChange(exitedWithOverlay, craft, unlockedCtx), label).not.toBe('relock');
      const exitedClosed = baseState(exit);
      expect(restorer.onStoreChange(exitedClosed, exitedWithOverlay, unlockedCtx), label).not.toBe('relock');
      expect(restorer.isArmed(), label).toBe(false);
    }

    // Touch: an overlay can never capture a lock, even if a stray locked flag arrives.
    const touch = createPointerLockRestorer();
    expect(touch.onStoreChange(craft, base, { isLocked: true, isTouch: true })).toBe('release');
    expect(touch.isArmed()).toBe(false);
    expect(touch.onStoreChange(base, craft, { isLocked: false, isTouch: true })).toBe('none');
  });

  it('stays armed across overlay→overlay navigation and across a non-relock close', () => {
    const base = baseState();
    const stage = baseState({ inspectedArtifactId: 'art_1' });
    const portal = baseState({ panel: 'portal' });
    const unlockedCtx = { isLocked: false, isTouch: false };

    const chain = createPointerLockRestorer();
    expect(chain.onStoreChange(stage, base, { isLocked: true, isTouch: false })).toBe('release');
    // ArtifactStage E → portal panel: still blocked, so no relock yet and the restore stays armed.
    expect(chain.onStoreChange(portal, stage, unlockedCtx)).toBe('release');
    expect(chain.isArmed()).toBe(true);
    expect(chain.onStoreChange(base, portal, unlockedCtx)).toBe('relock');
    expect(chain.isArmed()).toBe(false);

    // After a close that could not relock (2.5D), the armed flag is cleared.
    const clear = createPointerLockRestorer();
    expect(clear.onStoreChange(stage, base, { isLocked: true, isTouch: false })).toBe('release');
    const isoStage = baseState({ cameraMode: '2.5d', inspectedArtifactId: 'art_1' });
    expect(clear.onStoreChange(isoStage, stage, unlockedCtx)).toBe('release');
    expect(clear.onStoreChange(baseState({ cameraMode: '2.5d' }), isoStage, unlockedCtx)).toBe('release');
    expect(clear.isArmed()).toBe(false);
  });

  it('replays real zustand store transitions (no DOM): open releases, close relocks synchronously', () => {
    const saved = useTownStore.getState();
    useTownStore.setState({
      cameraMode: '3d',
      controls: 'mc',
      panel: 'none',
      isPoseMenuOpen: false,
      isChatSheetOpen: false,
      isCraftOpen: false,
      isBuilding: false,
      isChronicleOpen: false,
      isArchiveMintOpen: false,
      inspectedArtifactId: null,
      inspectedRelicId: null,
      inspectedId: null,
      mediaStationId: null,
      stationModalId: null,
      containerModalId: null,
      postcard: null,
    });
    const actions: PointerLockTransition[] = [];
    let locked = true;
    const restorer = createPointerLockRestorer();
    const unsubscribe = useTownStore.subscribe((s, before) => {
      const action = restorer.onStoreChange(s, before, { isLocked: locked, isTouch: false });
      actions.push(action);
      if (action === 'release') locked = false;
      if (action === 'relock') locked = true;
    });
    try {
      // E opens Inventory/Craft while locked → release (same store update as the real subscription).
      useTownStore.setState({ isCraftOpen: true });
      expect(actions).toEqual(['release']);
      expect(locked).toBe(false);
      expect(restorer.isArmed()).toBe(true);
      // E / × closes the panel → relock requested in the same store update.
      useTownStore.setState({ isCraftOpen: false });
      expect(actions.at(-1)).toBe('relock');
      expect(locked).toBe(true);

      // Intentional Esc unlock while no overlay is open → later panel open/close must not relock.
      locked = false;
      restorer.onPointerLockLost();
      useTownStore.setState({ isCraftOpen: true });
      expect(actions.at(-1)).toBe('release');
      expect(restorer.isArmed()).toBe(false);
      useTownStore.setState({ isCraftOpen: false });
      expect(actions.at(-1)).toBe('none');
      expect(locked).toBe(false);

      // ArtifactStage closed after switching to 2.5D: release only, never relock.
      locked = true;
      useTownStore.setState({ inspectedArtifactId: 'art_stage' });
      expect(actions.at(-1)).toBe('release');
      useTownStore.setState({ cameraMode: '2.5d' });
      expect(actions.at(-1)).toBe('release');
      useTownStore.setState({ inspectedArtifactId: null });
      expect(actions.at(-1)).not.toBe('relock');
      expect(locked).toBe(false);
    } finally {
      unsubscribe();
      useTownStore.setState(saved);
    }
  });
});

// ---------------------------------------------------------------------------
// Static wiring checks — keep the pure helpers connected to the live controller.
// ---------------------------------------------------------------------------

describe('P3-9 source wiring', () => {
  it('PlayerController remembers per-view zoom on mode switches and only resets smoothing for 3D', () => {
    const pc = read('src/world/PlayerController.tsx');
    expect(pc).toContain("from './controls/zoomMemory'");
    expect(pc).toContain('const zoomMemory = createZoomMemory();');
    expect(pc).toContain('scaleZoomDistance(zoomMemory, mode, factor)');
    expect(pc).toContain('zoomModeForCamera(');
    // Wheel / pinch / ± keys all share the same memory-aware zoom closure.
    expect(pc).toContain('attachKeyboard(town, zoom)');
    expect(pc).toContain('attachLockedMouse({ canvas, town, rig, picker: pick, zoom })');
    expect(pc).toContain('attachFreePointer({ canvas, town, rig, picker: pick, mouse, zoom, onWalk, onOverviewPan })');
    expect(pc).toContain("rig.dist = getZoomDistance(zoomMemory, '2.5d');");
    expect(pc).toContain("rig.dist = getZoomDistance(zoomMemory, 'overview');");
    expect(pc).toContain('overviewDistToAltitude(remembered)');
    expect(pc).toContain('overviewAltitudeToDist(observerPos.current.y)');
    expect(pc).toContain("setZoomDistance(zoomMemory, 'overview', rig.dist)");
    // Overview zoom must move the real observer altitude, not just rig.dist (which frames overwrite).
    expect(pc).toContain('pos.y = clampOverviewAltitude(overviewDistToAltitude(dist), heightAt(pos.x, pos.z));');
    // No hard-coded reset of chosen zoom left on mode switches / frame loops.
    expect(pc).not.toContain('rig.dist = 31;');
    expect(pc).not.toContain('rig.dist = 32;');
    // 3D entry resets collision smoothing + fixes the third-person distance, without touching memory.
    const threeD = pc.slice(pc.indexOf("if (s.cameraMode === '3d')"), pc.indexOf("} else if (s.cameraMode === '1p')"));
    expect(threeD).toContain('resetCameraDistance();');
    expect(threeD).toContain('rig.dist = THIRD_PERSON_DIST;');
    expect(threeD).not.toMatch(/zoomMemory|ZoomDistance/);
    // 3D stays fixed at THIRD_PERSON_DIST every frame; 2.5D clamps through the remembered value.
    expect(pc.match(/rig\.dist = THIRD_PERSON_DIST;/g)).toHaveLength(2);
    expect(pc).toContain("const isoDist = getZoomDistance(zoomMemory, '2.5d');");

    // resetDistance() on the rig resets collision smoothing state only.
    const rigSrc = read('src/world/controls/cameraRig.ts');
    const reset = rigSrc.slice(rigSrc.indexOf('const resetDistance ='), rigSrc.indexOf('return { update, jolt, resetDistance }'));
    expect(reset).toContain('smoothedDist = null;');
    expect(reset).not.toMatch(/zoom|memory|localStorage/i);
  });

  it('lockedMouse uses the relock restorer in its store subscription and disarms on intentional unlock', () => {
    const src = read('src/world/controls/lockedMouse.ts');
    expect(src).toContain("from './pointerLockPolicy'");
    expect(src).toContain('const restorer = createPointerLockRestorer();');
    const sub = src.slice(src.indexOf('const unsubscribe = useTownStore.subscribe'), src.indexOf('const onFocus ='));
    expect(sub).toContain('restorer.onStoreChange(s, before, { isLocked: isLocked(), isTouch: isTouchDevice() })');
    expect(sub).toContain("if (action === 'release') release();");
    expect(sub).toContain("else if (action === 'relock' && !isLocked()) lock();");
    // Relock must happen synchronously inside the store update (same key/click user gesture).
    expect(sub).not.toMatch(/setTimeout|requestAnimationFrame|queueMicrotask|Promise\.resolve/);
    const onChange = src.slice(src.indexOf('const onChange = () =>'), src.indexOf('// 打开任何面板'));
    expect(onChange).toContain('if (!locked && !isPointerLockBlocked(st)) restorer.onPointerLockLost();');
    // Existing Alt-peek relock-on-keyup behavior stays in place, now using the shared blocked predicate.
    expect(src).toContain("if (e.key !== 'Alt') return;");
    expect(src).toContain("window.addEventListener('keyup', onAlt)");
    expect(src).toContain('!isPointerLockBlocked(st) && !isLocked()) lock();');
  });

  it('keeps zoomMemory and pointerLockPolicy DOM-free pure modules', () => {
    for (const rel of ['src/world/controls/zoomMemory.ts', 'src/world/controls/pointerLockPolicy.ts']) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/\bwindow\b|\bdocument\b/);
      expect(src, rel).not.toContain("from 'three'");
      expect(src, rel).not.toContain("from 'react'");
    }
  });
});
