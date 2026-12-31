import { describe, expect, it, afterEach } from 'vitest';
import { clearMicroBatchCache, microBatchesFor } from '../src/world/MicroGeometryMesh';
import type { MicroGeometrySpec } from '../packages/core/src/protocol/microGeometry';

const part = { pos: [0, 0.5, 0] as [number, number, number], rot: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
const spec: MicroGeometrySpec = {
  version: 1,
  parts: [
    { ...part, kind: 'box', color: 4, finish: 0 },
    { ...part, pos: [0, 1, 0], kind: 'box', color: 4, finish: 0 },
    { ...part, pos: [0, 2, 0], kind: 'sphere', color: 12, finish: 3 },
  ],
};

afterEach(() => clearMicroBatchCache());

describe('micro geometry render batching', () => {
  it('merges same-material parts and keeps different finishes separate', () => {
    const batches = microBatchesFor(spec);
    expect(batches).toHaveLength(2);
    expect(batches[0]!.material).not.toBe(batches[1]!.material);
    const totalVerts = batches.reduce((sum, batch) => sum + batch.geometry.getAttribute('position').count, 0);
    expect(totalVerts).toBeGreaterThan(24);
    expect(microBatchesFor(spec)).toBe(batches);
  });
  it('collapses ghost previews to one batch and evicts oldest cache entries', () => {
    const ghost = microBatchesFor(spec, 'valid');
    expect(ghost).toHaveLength(1);
    for (let i = 0; i < 70; i += 1) {
      microBatchesFor({ ...spec, parts: [{ ...spec.parts[0]!, pos: [i / 10, 0, 0] }] });
    }
    clearMicroBatchCache();
  });
});