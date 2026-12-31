import { afterEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { acquireLabelAtlas, labelAtlasStats, releaseLabelAtlas } from '../src/world/labelBatch';

describe('P3.4 label atlas reference counting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    // 清理潜在残留引用，保证用例之间互不影响
    while (labelAtlasStats().refs > 0) releaseLabelAtlas();
  });

  test('materials stay alive while any label batch is mounted and are fully disposed on the last release', () => {
    const disposeSpy = vi.spyOn(THREE.ShaderMaterial.prototype, 'dispose');
    expect(labelAtlasStats().refs).toBe(0);

    acquireLabelAtlas();
    acquireLabelAtlas();
    expect(labelAtlasStats()).toMatchObject({ refs: 2, hasMaterial: true });

    releaseLabelAtlas();
    expect(labelAtlasStats()).toMatchObject({ refs: 1, hasMaterial: true });
    expect(disposeSpy).not.toHaveBeenCalled();

    releaseLabelAtlas();
    expect(labelAtlasStats()).toMatchObject({ refs: 0, hasMaterial: false, hasTexture: false, slots: 0 });
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  test('re-acquiring after a full release recreates the material (canvas remount path)', () => {
    acquireLabelAtlas();
    releaseLabelAtlas();
    expect(labelAtlasStats().hasMaterial).toBe(false);
    acquireLabelAtlas();
    expect(labelAtlasStats()).toMatchObject({ refs: 1, hasMaterial: true });
  });

  test('extra releases never drive the count negative', () => {
    releaseLabelAtlas();
    releaseLabelAtlas();
    expect(labelAtlasStats().refs).toBe(0);
  });
});
