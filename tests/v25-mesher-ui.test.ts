import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createSigner,
  encodeSubchunkOverrides,
  generateSecretKeyHex,
  ITEM_IDS,
  voxelIndexKey,
  type VoxelMatId,
} from '../packages/core/src/index';
import { createYjsWorld } from '../src/state/yjsWorld';
import { buildGreedySubchunkMesh } from '../src/world/greedyMesher';
import { getContainerPixelSprite, getItemPixelSprite, getVoxelTileSprite } from '../src/world/pixelAtlas';
import {
  clustersOf,
  mergedVoxelGridOf,
  placeNamesOf,
  setChunkClusters,
  setChunkPlaceNames,
  setChunkVoxelOverrides,
  voxelOverridesOf,
} from '../src/state/voxelWorld';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('v2.5 Phase D: greedy mesher, baked corner AO & 3-role Agents UI hygiene', () => {
  test('greedily merges coplanar faces into fewer quads and emits emissive pass separately', () => {
    const grid = new Map<number, VoxelMatId>();
    // Flat 4x1x4 timber slab on ground
    for (let x = 2; x <= 5; x += 1) {
      for (let z = 2; z <= 5; z += 1) {
        grid.set(voxelIndexKey(x, 0, z), 1);
      }
    }
    grid.set(voxelIndexKey(3, 1, 3), 12); // lantern_block (emissive)

    const opaque = buildGreedySubchunkMesh(grid, 0, 0, { emissiveOnly: false });
    // Without greedy merging, 16 cubes would produce >= 64 visible faces; greedy merges top/bottom/sides massively
    expect(opaque.quadCount).toBeGreaterThan(0);
    expect(opaque.quadCount).toBeLessThan(30);
    expect(opaque.positions.length).toBe(opaque.quadCount * 4 * 3);
    expect(opaque.colors.length).toBe(opaque.positions.length);

    const emissive = buildGreedySubchunkMesh(grid, 0, 0, { emissiveOnly: true });
    expect(emissive.quadCount).toBe(5); // bottom face culled against timber block at (3, 0, 3)

    // Sub-chunk boundary culling: adjacent solid blocks across x=15 | x=16 emit zero seam faces
    const border = new Map<number, VoxelMatId>([
      [voxelIndexKey(15, 0, 5), 3],
      [voxelIndexKey(16, 0, 5), 3],
    ]);
    const leftSub = buildGreedySubchunkMesh(border, 0, 0);
    expect(leftSub.quadCount).toBe(5); // +X face culled across sub-chunk boundary!
  });

  test('voxelWorld merges seed structures with sparse overrides', () => {
    setChunkVoxelOverrides('0_0', new Map([[voxelIndexKey(42, 1, 25), 0]]));
    const merged = mergedVoxelGridOf('0_0');
    expect(merged.has(voxelIndexKey(42, 1, 25))).toBe(false);
    expect(merged.has(voxelIndexKey(45, 2, 26))).toBe(true); // seed lantern intact
  });

  test('CastSettings removes 4-way radio grid and standalone Turn off sovereign identity button', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/ui/settings/CastSettings.tsx'), 'utf8');
    expect(src).not.toContain('停用独立主权身份');
    expect(src).not.toContain('两个都要');
    expect(src).not.toContain('都不扮演');
    expect(src).toContain('托管我的角色');
    expect(src).toContain('部署我的独立 AI 公民');
    expect(src).toContain('向世界原住民出租空闲算力');
  });

  test('covers pixelAtlas sprites, voxelWorld caches & yjsWorld v2.4/v2.5 helpers', async () => {
    const noopCtx = {
      imageSmoothingEnabled: true,
      fillStyle: '',
      fillRect: vi.fn(),
    };
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => noopCtx }),
    });
    for (const id of ITEM_IDS) expect(getItemPixelSprite(id)).toBeDefined();
    expect(getContainerPixelSprite('crate', { isLocked: false, damageRatio: 0 })).toBeDefined();
    expect(getContainerPixelSprite('lockbox', { isLocked: true, damageRatio: 0.8 })).toBeDefined();
    expect(getContainerPixelSprite('chest', { isLocked: false, damageRatio: 0.4 })).toBeDefined();
    for (let m = 0; m <= 15; m += 1) expect(getVoxelTileSprite(m as VoxelMatId)).toBeDefined();

    // voxelWorld cache helpers
    expect(voxelOverridesOf('1_1').size).toBe(0);
    setChunkPlaceNames('1_1', new Map([['vox_1_1_1_0_1', [{ peerId: 'a'.repeat(64), label: 'Camp', ts: 1 }]]]));
    expect(placeNamesOf('1_1').get('vox_1_1_1_0_1')?.[0]?.label).toBe('Camp');
    setChunkClusters('1_1', []);
    expect(clustersOf('1_1')).toEqual([]);

    // yjsWorld v2.4/v2.5 helpers (groundItems, containers, incidents, yVoxelSubchunks, yPlaceNames)
    const signer = createSigner(generateSecretKeyHex());
    const world = createYjsWorld({ signer, links: () => [], send: () => {}, onChange: () => {} });
    world.setWindow(['0_0']);
    const now = Date.now();
    expect(world.putGroundItem('0_0', {
      id: 'gi1', chunk: '0_0', pos: { x: 1, y: 0, z: 1 }, slot: { kind: 'item', itemId: 'timber', qty: 2 },
      droppedByPeerId: signer.peerId, createdAt: now,
    })).toBe(true);
    expect(world.putContainer('0_0', {
      id: 'ct1', kind: 'crate', chunk: '0_0', pos: { x: 2, y: 0, z: 2 }, rotY: 0, creatorPeerId: signer.peerId,
      capacity: 8, durability: 100, maxDurability: 100, lockKind: 'unlocked',
      slots: [null, null, null, null, null, null, null, null], createdAt: now, lastMutatedAt: now,
    })).toBe(true);
    expect(world.addIncident('0_0', {
      id: 'inc1', kind: 'strike', perpetratorPeerId: signer.peerId, targetId: 't1', chunk: '0_0',
      pos: { x: 0, y: 0, z: 0 }, eventSeq: 1, eventSignature: 'sig', detail: 'd', ts: now,
    })).toBe(true);
    expect(world.putVoxelSubchunk('0_0', '2_1', encodeSubchunkOverrides([{ lx: 2, y: 0, lz: 2, mat: 1 }]))).toBe(true);
    expect(world.putPlaceName('0_0', 'vox_0_0_42_0_24', 'East Shelter')).toBe(true);

    await vi.waitFor(() => {
      expect(world.allGroundItems().length).toBeGreaterThanOrEqual(1);
      expect(world.allContainers().length).toBeGreaterThanOrEqual(1);
      expect(world.allIncidents().length).toBeGreaterThanOrEqual(1);
      expect(world.view('0_0').voxelOverrides.size).toBeGreaterThanOrEqual(1);
      expect(world.view('0_0').placeNames.get('vox_0_0_42_0_24')?.[0]?.label).toBe('East Shelter');
    });

    world.putVoxelSubchunk('0_0', '2_1', null);
    world.removeGroundItem('0_0', 'gi1');
    world.removeContainer('0_0', 'ct1');
    world.close();
  });
});
