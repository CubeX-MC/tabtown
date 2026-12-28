import { describe, expect, test } from 'vitest';
import {
  compileCarveMacro,
  compileFillMacro,
  compileHollowBoxMacro,
  computeDeltaOverride,
  computeSubjectiveNames,
  createSigner,
  decodeSubchunkOverrides,
  detectVoxelClusters,
  dirtyNavRegion,
  encodeSubchunkOverrides,
  findVoxelPath,
  generateSecretKeyHex,
  generateSeedVoxels,
  mergeSeedAndOverrides,
  packChunkOverridesToSubchunks,
  packVoxel,
  unpackSubchunksToOverrides,
  unpackVoxel,
  upsertPlaceNameEntry,
  voxelDecayMultiplier,
  voxelDurabilityFor,
  voxelIndexKey,
  type VoxelMatId,
} from '../packages/core/src/index';

describe('v2.5 core voxel kernel, CCL clustering, deictic naming & multi-level navgraph', () => {
  test('Uint16 pack/unpack & sorted RLE sub-chunk codec achieve high compression', () => {
    const sample = packVoxel(13, 7, 4, 12);
    expect(unpackVoxel(sample)).toEqual({ lx: 13, y: 7, lz: 4, mat: 12 });

    // Create a 6x4x6 hollow-like wall batch (100+ voxels) to observe real compressed bytes
    const entries = [];
    for (let x = 2; x <= 9; x += 1) {
      for (let y = 0; y <= 3; y += 1) {
        entries.push({ lx: x, y, lz: 2, mat: 1 as VoxelMatId });
        entries.push({ lx: x, y, lz: 7, mat: 1 as VoxelMatId });
      }
    }
    const rawBytes = entries.length * 2;
    const encoded = encodeSubchunkOverrides(entries);
    expect(encoded.byteLength).toBeLessThan(rawBytes);
    const decoded = decodeSubchunkOverrides(encoded);
    expect(decoded).toHaveLength(entries.length);

    // Sparse delta against seed round-trips identically
    const seed = generateSeedVoxels('0_0');
    expect(seed.size).toBeGreaterThan(80);
    const overrides = new Map<number, VoxelMatId>();
    const carved = computeDeltaOverride(seed, 42, 1, 25, 0);
    expect(carved).toBe(0);
    overrides.set(voxelIndexKey(42, 1, 25), carved!);
    overrides.set(voxelIndexKey(30, 0, 30), 3);

    const packed = packChunkOverridesToSubchunks(overrides);
    const restored = unpackSubchunksToOverrides(packed.entries());
    expect(restored.get(voxelIndexKey(42, 1, 25))).toBe(0);
    expect(restored.get(voxelIndexKey(30, 0, 30))).toBe(3);

    const merged = mergeSeedAndOverrides(seed, restored);
    expect(merged.has(voxelIndexKey(42, 1, 25))).toBe(false);
    expect(merged.get(voxelIndexKey(30, 0, 30))).toBe(3);

    // Log compressed sub-chunk sizes for audit reporting
    console.info(`[v2.5 codec] ${entries.length} voxels -> raw=${rawBytes}B, rle=${encoded.byteLength}B; seed0_0=${seed.size} voxels`);
  });

  test('enforces macro caps, MetabolicTier durability, and 4x isolated dust decay', () => {
    expect(compileFillMacro(0, 0, 0, 10, 10, 10, 3).ok).toBe(false);
    expect(compileHollowBoxMacro(0, 0, 0, 4, 3, 4, 1, 'south').ok).toBe(true);
    expect(compileCarveMacro(Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, z: 0 }))).ok).toBe(false);

    expect(voxelDurabilityFor(3, 'resonant')).toBeGreaterThan(voxelDurabilityFor(3, 'steady'));
    expect(voxelDurabilityFor(3, 'faint')).toBeLessThan(voxelDurabilityFor(3, 'steady'));

    const grid = new Map<number, VoxelMatId>([
      [voxelIndexKey(5, 0, 5), 1], // isolated dust
      [voxelIndexKey(10, 0, 10), 3],
      [voxelIndexKey(11, 0, 10), 3],
      [voxelIndexKey(10, 1, 10), 3],
    ]);
    expect(voxelDecayMultiplier(grid, 5, 0, 5)).toBe(4);
    expect(voxelDecayMultiplier(grid, 10, 0, 10)).toBe(1);
  });

  test('sparse 6-connectivity CCL keeps canonical clusterId stable across door carving and roof edits', () => {
    const box = compileHollowBoxMacro(10, 0, 10, 15, 3, 14, 1);
    const grid = new Map<number, VoxelMatId>(box.entries.map((e) => [voxelIndexKey(e.x, e.y, e.z), e.mat]));
    // Add isolated dust (< 8 voxels) which must be filtered out
    grid.set(voxelIndexKey(2, 0, 2), 3);

    const before = detectVoxelClusters('0_0', grid);
    expect(before).toHaveLength(1);
    const originalId = before[0]!.clusterId;
    expect(originalId).toBe('vox_0_0_10_0_10');
    expect(before[0]!.hasRoof).toBe(true);

    // Carve doorway + remove one roof tile -> canonical lowest anchor clusterId MUST remain identical!
    grid.delete(voxelIndexKey(12, 0, 14));
    grid.delete(voxelIndexKey(12, 1, 14));
    grid.delete(voxelIndexKey(12, 3, 12));
    const after = detectVoxelClusters('0_0', grid);
    expect(after).toHaveLength(1);
    expect(after[0]!.clusterId).toBe(originalId);
    expect(after[0]!.openings).toContain('south');
  });

  test('deictic naming applies WoT weights and caps untrusted Sybil ballots at 0.3', () => {
    const trusted = createSigner(generateSecretKeyHex()).peerId;
    const sybils = Array.from({ length: 10 }, () => createSigner(generateSecretKeyHex()).peerId);
    let entries = upsertPlaceNameEntry([], { peerId: trusted, label: 'East Gate Depot', ts: 100 });
    for (const [i, id] of sybils.entries()) {
      entries = upsertPlaceNameEntry(entries, { peerId: id, label: 'Raider Den', ts: 200 + i });
    }
    const ranked = computeSubjectiveNames(entries, (p) => (p === trusted ? 1.0 : 0));
    expect(ranked[0]?.label).toBe('East Gate Depot');
    expect(ranked[0]?.weight).toBe(1);
    expect(ranked[1]?.label).toBe('Raider Den');
    expect(ranked[1]?.weight).toBeLessThanOrEqual(0.3);
  });

  test('multi-level navgraph supports |Δy| <= 1 steps and ladder climbing', () => {
    const grid = new Map<number, VoxelMatId>();
    // Step up y=0 -> y=1 slab, then climb ladder y=1 -> y=3
    grid.set(voxelIndexKey(5, 0, 5), 3);
    grid.set(voxelIndexKey(6, 0, 5), 3);
    grid.set(voxelIndexKey(6, 1, 5), 10); // ladder rung at y=1
    grid.set(voxelIndexKey(6, 2, 5), 10); // ladder rung at y=2
    grid.set(voxelIndexKey(6, 3, 5), 10); // ladder rung at y=3

    expect(dirtyNavRegion(6, 1, 5)).toEqual({ minX: 5, minY: 0, minZ: 4, maxX: 7, maxY: 2, maxZ: 6 });
    const stepPath = findVoxelPath(grid, { x: 4, y: 0, z: 5 }, { x: 5, y: 1, z: 5 });
    expect(stepPath).not.toBeNull();
    const ladderPath = findVoxelPath(grid, { x: 6, y: 1, z: 5 }, { x: 6, y: 3, z: 5 });
    expect(ladderPath).toEqual([
      { x: 6, y: 1, z: 5 },
      { x: 6, y: 2, z: 5 },
      { x: 6, y: 3, z: 5 },
    ]);
  });
});
