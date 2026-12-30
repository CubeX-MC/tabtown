import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import {
  ambientDuckFactor,
  ambientNightMix,
  CAMPFIRE_HEAR_RADIUS_M,
  campfireGainAt,
  createAmbientSoundscape,
  FOUNTAIN_HEAR_RADIUS_M,
  fountainGainAt,
  GRAMOPHONE_DUCK_FACTOR,
} from '../src/audio/ambient';
import {
  DEFAULT_FOLEY_VOLUME,
  getMasterVolume,
  playFootstep,
  playHarvestPop,
  playHaulDrop,
  playHaulRotate,
  playHaulStrain,
  playLampClick,
  playPaperRustle,
  playVinylNeedle,
  playWarmChord,
  playWaterChime,
  setMasterVolume,
  surfaceKindAt,
} from '../src/audio/foley';
import { formatHaulHudText } from '../src/ui/HaulHud';
import { clockLabel, skyAt } from '../src/world/dayCycle';
import { computeDropSquash, drainDropDust, DROP_BOUNCE_MS, enqueueDropDust } from '../src/world/dropJuice';
import { elderTree, FLORA } from '../src/world/flora';
import { DAY_LENGTH_S } from '../src/types/world';

const checkGeos = (geos: THREE.BufferGeometry[]) => {
  for (const g of geos) {
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    expect(pos.count).toBeGreaterThan(0);
    expect(col).toBeDefined();
    for (let i = 0; i < pos.count; i += 1) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
    }
    g.dispose();
  }
};

describe('v3.9.5 mobile haul HUD formatter', () => {
  it('omits desktop keyboard hints on compact/mobile viewports', () => {
    const mobileSolo = formatHaulHudText({ title: '长椅', massKg: 38.4, deg: 45, helpers: 1, canMove: true, isCompact: true });
    expect(mobileSolo).toContain('38kg');
    expect(mobileSolo).toContain('45°');
    expect(mobileSolo).not.toContain('[Q/R]');
    expect(mobileSolo).not.toContain('[F]');
    expect(mobileSolo).not.toContain('[E]');

    const mobileCrew = formatHaulHudText({ title: '钢琴', massKg: 240, deg: 90, helpers: 3, canMove: true, isCompact: true });
    expect(mobileCrew).toContain('3');
    expect(mobileCrew).not.toContain('[Q/R]');

    const mobileStuck = formatHaulHudText({ title: '市政厅', massKg: 35000, deg: 0, helpers: 1, canMove: false, isCompact: true });
    expect(mobileStuck).toContain('35000kg');
    expect(mobileStuck).not.toContain('[E]');
  });

  it('keeps keyboard shortcut hints on desktop viewports', () => {
    const deskSolo = formatHaulHudText({ title: '长椅', massKg: 38, deg: 90, helpers: 1, canMove: true, isCompact: false });
    expect(deskSolo).toContain('[Q/R]');
    expect(deskSolo).toContain('[F]');
    expect(deskSolo).toContain('[E]');

    const deskCrew = formatHaulHudText({ title: '钢琴', massKg: 240, deg: 180, helpers: 2, canMove: true, isCompact: false });
    expect(deskCrew).toContain('2');
    expect(deskCrew).toContain('[Q/R]');

    const deskStuck = formatHaulHudText({ title: '市政厅', massKg: 35000, deg: 0, helpers: 1, canMove: false, isCompact: false });
    expect(deskStuck).toContain('[E]');
  });
});

describe('v3.9.5 procedural foley safety & surface classification', () => {
  it('classifies plaza/roads as stone and open meadows as grass', () => {
    expect(surfaceKindAt(0, 0)).toBe('stone');
    expect(surfaceKindAt(10, 0)).toBe('stone');
    expect(surfaceKindAt(0, 22)).toBe('stone');
    expect(surfaceKindAt(18, 18)).toBe('grass');
    expect(surfaceKindAt(-20, 20)).toBe('grass');
  });

  it('clamps master volume cleanly and defaults safely', () => {
    expect(DEFAULT_FOLEY_VOLUME).toBeCloseTo(0.35, 2);
    setMasterVolume(0.5);
    expect(getMasterVolume()).toBeCloseTo(0.5, 2);
    setMasterVolume(2.5);
    expect(getMasterVolume()).toBe(1);
    setMasterVolume(-0.4);
    expect(getMasterVolume()).toBe(0);
    setMasterVolume(Number.NaN);
    expect(getMasterVolume()).toBeCloseTo(DEFAULT_FOLEY_VOLUME, 2);
  });

  it('runs every foley trigger safely without AudioContext in headless Node', () => {
    expect(() => playFootstep('stone', false)).not.toThrow();
    expect(() => playFootstep('grass', true)).not.toThrow();
    expect(() => playHaulRotate(false)).not.toThrow();
    expect(() => playHaulRotate(true)).not.toThrow();
    expect(() => playHaulDrop()).not.toThrow();
    expect(() => playHaulStrain()).not.toThrow();
    expect(() => playPaperRustle()).not.toThrow();
    expect(() => playWaterChime()).not.toThrow();
    expect(() => playHarvestPop()).not.toThrow();
    expect(() => playWarmChord()).not.toThrow();
    expect(() => playLampClick(true)).not.toThrow();
    expect(() => playLampClick(false)).not.toThrow();
    expect(() => playVinylNeedle()).not.toThrow();
  });
});

describe('v3.9.5 spatial ambient math & headless lifecycle', () => {
  it('attenuates fountain murmur and campfire crackle smoothly with distance', () => {
    expect(fountainGainAt(0)).toBe(1);
    expect(fountainGainAt(8)).toBeGreaterThan(0);
    expect(fountainGainAt(8)).toBeLessThan(1);
    expect(fountainGainAt(FOUNTAIN_HEAR_RADIUS_M)).toBe(0);
    expect(fountainGainAt(Number.NaN)).toBe(0);

    expect(campfireGainAt(1)).toBe(1);
    expect(campfireGainAt(5)).toBeGreaterThan(0);
    expect(campfireGainAt(5)).toBeLessThan(1);
    expect(campfireGainAt(CAMPFIRE_HEAR_RADIUS_M)).toBe(0);
    expect(campfireGainAt(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('ducks ambient bed when a nearby Gramophone plays and crossfades breeze/crickets', () => {
    expect(ambientDuckFactor(false)).toBe(1);
    expect(ambientDuckFactor(true)).toBeCloseTo(GRAMOPHONE_DUCK_FACTOR, 2);

    const day = ambientNightMix(0);
    expect(day.breeze).toBe(1);
    expect(day.crickets).toBe(0);

    const night = ambientNightMix(1);
    expect(night.breeze).toBeLessThan(day.breeze);
    expect(night.crickets).toBe(1);
    expect(ambientNightMix(Number.NaN).breeze).toBe(1);
  });

  it('creates, updates, and disposes ambient soundscape safely without AudioContext', () => {
    const amb = createAmbientSoundscape();
    expect(() => amb.update({ fountainDistM: 3, campfireDistM: 2, night01: 0.9, gramophonePlaying: true })).not.toThrow();
    expect(() => amb.dispose()).not.toThrow();
  });
});

describe('v3.9.5 drop juice & day/night cycle', () => {
  it('enqueues, caps, and drains landing dust events', () => {
    drainDropDust();
    for (let i = 0; i < 20; i += 1) enqueueDropDust(i, i * 0.5, 0.8, 100 + i);
    const events = drainDropDust();
    expect(events.length).toBe(16);
    expect(events[0]!.x).toBe(4);
    expect(drainDropDust()).toEqual([]);
  });

  it('computes volume-preserving squash-and-stretch across 180ms drop settle', () => {
    expect(computeDropSquash(-1)).toEqual({ sx: 1, sy: 1, sz: 1 });
    expect(computeDropSquash(DROP_BOUNCE_MS)).toEqual({ sx: 1, sy: 1, sz: 1 });
    const squash = computeDropSquash(DROP_BOUNCE_MS * 0.35);
    expect(squash.sy).toBeLessThan(0.95);
    expect(squash.sx * squash.sx * squash.sy).toBeCloseTo(1, 3);
    const rebound = computeDropSquash(DROP_BOUNCE_MS * 0.72);
    expect(rebound.sy).toBeGreaterThan(1.01);
    const settling = computeDropSquash(DROP_BOUNCE_MS * 0.88);
    expect(settling.sy).toBeGreaterThanOrEqual(1);
    expect(settling.sy).toBeLessThanOrEqual(1.03);
  });

  it('blends dawn, midday, golden hour, dusk, and deep indigo night keys', () => {
    const dawn = skyAt(0);
    expect(dawn.from.glow).toBeGreaterThan(0.6);
    const day = skyAt(DAY_LENGTH_S * 0.25);
    expect(day.from.sunIntensity).toBeGreaterThan(2.5);
    const golden = skyAt(DAY_LENGTH_S * 0.5);
    expect(golden.from.horizon).toBe('#ffbb82');
    const night = skyAt(DAY_LENGTH_S * 0.75);
    expect(night.from.glow).toBe(1);
    expect(night.from.top).toBe('#162244');
    expect(clockLabel(0)).toBe('06:00');
  });
});

describe('v3.9.5 upgraded low-poly flora geometry', () => {
  it('builds valid vertex-colored geometries for all flora kinds and elderTree', () => {
    const kinds = Object.keys(FLORA) as Array<keyof typeof FLORA>;
    expect(kinds.length).toBeGreaterThanOrEqual(10);
    for (const kind of kinds) {
      const builder = FLORA[kind]!;
      const parts = builder({ kind, x: 0, z: 0, rotY: 0, size: [1.1, 1, 1], color: '#7db06a', accent: '#e0b04e' });
      checkGeos([...parts.solid, ...(parts.foliage ?? []), ...parts.glow]);
    }
    const elder = elderTree('#6fa866');
    checkGeos([...elder.solid, ...(elder.foliage ?? []), ...elder.glow]);
  });
});
