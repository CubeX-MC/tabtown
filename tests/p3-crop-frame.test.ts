import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyCropSway,
  CROP_CHECK_INTERVAL_MS,
  CROP_DETAIL_CULL_M,
  cropSwayAmplitude,
  isCropDetailCulled,
  shouldRefreshCropView,
} from '../src/world/cropFrame';

const root = process.cwd();
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('P3.4 crop frame helpers', () => {
  it('keeps the original per-stage sway amplitudes', () => {
    expect(cropSwayAmplitude(0)).toBe(0);
    expect(cropSwayAmplitude(1)).toBe(0.025);
    expect(cropSwayAmplitude(2)).toBe(0.045);
    expect(cropSwayAmplitude(3)).toBe(0.075);
    expect(cropSwayAmplitude(9)).toBe(0);
  });

  it('culls crops beyond the 45 m XZ detail radius only', () => {
    expect(CROP_DETAIL_CULL_M).toBe(45);
    expect(isCropDetailCulled(0, 0, 0, 0)).toBe(false);
    expect(isCropDetailCulled(30, 0, 0, 0)).toBe(false);
    expect(isCropDetailCulled(46, 0, 0, 0)).toBe(true);
    expect(isCropDetailCulled(3, 4, 0, 0)).toBe(false); // exactly 5 m
    expect(isCropDetailCulled(0, 40, 0, 8)).toBe(false); // 32 m
    expect(isCropDetailCulled(0, 40, 0, -8)).toBe(true); // 48 m
  });

  it('gates stage re-evaluation at the 500 ms cadence', () => {
    expect(CROP_CHECK_INTERVAL_MS).toBe(500);
    expect(shouldRefreshCropView(0, 499)).toBe(false);
    expect(shouldRefreshCropView(0, 500)).toBe(true);
    expect(shouldRefreshCropView(1000, 1499)).toBe(false);
    expect(shouldRefreshCropView(1000, 1500)).toBe(true);
  });

  it('applies the same sway math as the original useFrame', () => {
    const rot = { x: 0, z: 0 };
    const t = 12.345;
    const phase = 2.6;
    const amp = 0.075;
    applyCropSway(rot, t, phase, amp);
    expect(rot.z).toBe(Math.sin(t * 1.85 + phase) * amp);
    expect(rot.x).toBe(Math.cos(t * 1.35 + phase * 0.7) * amp * 0.55);
  });

  it('writes zero sway when amplitude is zero (seedling stage)', () => {
    const rot = { x: 0.3, z: -0.2 };
    applyCropSway(rot, 5, 1, 0);
    // sin(x) * 0 may yield -0 (same as the original code), so compare magnitudes.
    expect(Math.abs(rot.x)).toBe(0);
    expect(Math.abs(rot.z)).toBe(0);
  });
});

describe('P3.4 FarmingLayer uses a single Layer-level frame scheduler', () => {
  const src = read('src/world/FarmingLayer.tsx');
  const cropMeshBody = src.slice(src.indexOf('const CropMesh = memo'), src.indexOf('CropMesh.displayName'));
  const schedulerBody = src.slice(src.indexOf('const CropFrameScheduler'), src.indexOf('/** 注册作物级帧任务'));

  it('CropMesh registers via useCropFrame and never calls useFrame itself', () => {
    expect(cropMeshBody).toContain('useCropFrame(');
    expect(cropMeshBody).not.toMatch(/\buseFrame\(/);
  });

  it('exactly one useFrame call exists, inside CropFrameScheduler', () => {
    const matches = src.match(/\buseFrame\(/g) ?? [];
    expect(matches.length).toBe(1);
    expect(schedulerBody).toContain('useFrame(');
  });

  it('FarmingLayer mounts the scheduler once', () => {
    const layerBody = src.slice(src.indexOf('export const FarmingLayer'));
    expect(layerBody.match(/<CropFrameScheduler \/>/g)?.length).toBe(1);
  });

  it('keeps dispose behaviour for the crop bed library', () => {
    expect(src).toContain('useEffect(() => () => lib.dispose(), [lib]);');
  });
});
