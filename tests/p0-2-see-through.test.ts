import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { air } from '../src/world/atmosphere';
import { WEAR_MAT_CRIT, WEAR_MAT_FULL, WEAR_MAT_WORN } from '../src/world/BuildingsLayer';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const compileFragment = (material: THREE.Material): string => {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.phong.vertexShader,
    fragmentShader: THREE.ShaderLib.phong.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader.fragmentShader;
};

describe('P0-2 进屋掀屋顶', () => {
  test('three building wear materials use the see-through air shader and preserve wear colors', () => {
    expect([WEAR_MAT_FULL, WEAR_MAT_WORN, WEAR_MAT_CRIT].map((m) => `#${m.color.getHexString()}`)).toEqual([
      '#ffffff',
      '#c8b8a4',
      '#6a5848',
    ]);
    for (const material of [WEAR_MAT_FULL, WEAR_MAT_WORN, WEAR_MAT_CRIT]) {
      expect(material.customProgramCacheKey()).toContain(':matter:true:');
      expect(compileFragment(material)).toContain('if (airFocus.w > 0.5)');
    }
    const src = read('src/world/BuildingsLayer.tsx');
    expect(src.match(/breathe\(surface\(\), \{ isSeeThrough: true, look: 'matter' \}\)/g)).toHaveLength(3);
  });

  test('2.5d writes a fresh fixed-depth focus every frame and overview clears airFocus.w', () => {
    const src = read('src/world/PlayerController.tsx');
    const overview = src.slice(src.indexOf("if (cameraMode === 'overview')"), src.indexOf("wasOverview.current = false;"));
    expect(overview).toContain('air.focus.value.w = 0;');
    const isoStart = src.indexOf("if (cameraMode === '2.5d')");
    const isoEnd = src.indexOf('// MC Third-Person', isoStart);
    expect(isoStart).toBeGreaterThan(-1);
    expect(src.slice(isoStart, isoEnd)).toContain('air.focus.value.set(targetX, targetY, targetZ, 1);');

    air.focus.value.set(12, 3, -4, 1);
    expect(air.focus.value.toArray()).toEqual([12, 3, -4, 1]);
    air.focus.value.w = 0;
    expect(air.focus.value.w).toBe(0);
  });
});
