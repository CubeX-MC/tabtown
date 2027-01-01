import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const rf = vi.hoisted(() => ({
  frame: null as null | (() => void),
  gl: {
    info: {
      render: { calls: 12, triangles: 34 },
      programs: [{ id: 1 }] as Array<{ id: number }> | undefined,
      memory: { geometries: 5, textures: 6 },
    },
  },
}));
vi.mock('@react-three/fiber', () => ({
  useThree: (selector: (state: { gl: typeof rf.gl }) => unknown) => selector({ gl: rf.gl }),
  useFrame: (callback: () => void) => { rf.frame = callback; },
}));

import {
  actorVisualSnapshot,
  removeActorVisualEntry,
  setActorVisualEntry,
} from '../src/world/actorVisualDebug';
import {
  browserArtifactAffordanceLabels,
  browserArtifactCopy,
  browserItemLabel,
} from '../src/agent/artifactText';
import {
  buildingArtifactChunkOf,
  buildingChunkSignature,
  registryBuildingArtifactChunkOf,
} from '../src/world/buildingBatches';
import { pickPlot, rayInPlot } from '../src/world/plotPick';
import { useTownStore } from '../src/state/useTownStore';
import { plotOriginOf } from '../src/state/voxelSync';
import { voxelIndex } from '../src/world/voxel';
import { generateSeedWorldArtifacts, generateAllSeedArtifacts } from '../src/world/worldSeeds';
import { perfSnapshot, PerfSampler } from '../src/state/perfSampler';
import type { ChunkKey, SemanticArtifact } from '../src/types/protocol';

afterEach(() => {
  vi.restoreAllMocks();
  useTownStore.setState({ window: ['0_0'], plots: {} });
});

describe('actorVisualDebug snapshot branches', () => {
  it('reports null, detached, hidden and skinned rigs accurately and removes entries', () => {
    const ids = ['cov-empty', 'cov-visible', 'cov-detached'];
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    const torso = new THREE.Group();
    const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    hiddenMesh.visible = false;
    torso.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), hiddenMesh);
    root.add(torso);
    const rigRoot = new THREE.Group();
    const skinnedGeometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(30).fill(0), 3));
    const skinned = new THREE.SkinnedMesh(skinnedGeometry, new THREE.MeshBasicMaterial());
    skinned.getVertexPosition = (_i, target) => target.set(0, 0, 0);
    const noPosition = Object.assign(new THREE.Object3D(), {
      isSkinnedMesh: true, geometry: new THREE.BufferGeometry(),
    });
    rigRoot.add(skinned, noPosition);
    root.add(rigRoot);
    scene.add(root);
    setActorVisualEntry({ id: 'cov-empty', root: null, torso: null, rigRoot: null, wantNear: false });
    setActorVisualEntry({
      id: 'cov-visible', root, torso, rigRoot, wantNear: true, seed: 7, mbtiType: 'INTJ',
    });
    const detachedRoot = new THREE.Group();
    const hiddenParent = new THREE.Group();
    hiddenParent.visible = false;
    hiddenParent.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
    detachedRoot.add(hiddenParent);
    setActorVisualEntry({ id: 'cov-detached', root: detachedRoot, torso: null, rigRoot: null, wantNear: false });

    const snaps = actorVisualSnapshot('cov-visible');
    const empty = snaps.find((s) => s.id === 'cov-empty')!;
    expect(empty).toMatchObject({
      isSelf: false, mounted: false, sceneAttached: false, rootVisible: false, rootInScene: false,
      torsoMounted: false, torsoVisible: false, torsoInScene: false, rigMounted: false,
      rigVisible: false, rigInScene: false, torsoMeshCount: 0, rigMeshCount: 0,
      torsoVisibleMeshCount: 0, rigVisibleMeshCount: 0, visibleMeshesUnderRoot: 0,
      seed: null, mbtiType: null, rigScale: null, rigWorldPosition: null, rigBounds: null, rigSkinnedBounds: null,
    });
    const visible = snaps.find((s) => s.id === 'cov-visible')!;
    expect(visible).toMatchObject({
      isSelf: true, wantNear: true, mounted: true, sceneAttached: true, rootVisible: true,
      torsoMounted: true, torsoVisible: true, rigMounted: true, rigVisible: true,
      seed: 7, mbtiType: 'INTJ', rigScale: [1, 1, 1],
    });
    expect(visible.torsoMeshCount).toBe(2);
    expect(visible.torsoVisibleMeshCount).toBe(1);
    expect(visible.rigMeshCount).toBe(1);
    expect(visible.rigSkinnedBounds).not.toBeNull();
    expect(visible.rigBounds).not.toBeNull();
    const detached = snaps.find((s) => s.id === 'cov-detached')!;
    expect(detached).toMatchObject({ sceneAttached: false, rootVisible: true, rootInScene: false });
    expect(detached.visibleMeshesUnderRoot).toBe(0);
    // snake_case/no selfId variant
    expect(actorVisualSnapshot().length).toBeGreaterThanOrEqual(3);
    ids.forEach(removeActorVisualEntry);
    expect(actorVisualSnapshot('cov-visible')).toHaveLength(0);
  });
});

describe('artifactText localized copy branches', () => {
  it('covers item fallback, every affordance action label and production copy callbacks', () => {
    expect(browserItemLabel('timber')).toBeTruthy();
    expect(browserItemLabel('stone')).toBeTruthy();
    const labels = browserArtifactAffordanceLabels();
    const actions = ['bake_bread', 'warm_up', 'add_fuel', 'take_output', 'store_item', 'take_item', 'read_sign', 'leave_message', 'unknown'];
    for (const action of actions) expect(labels.artifactAction(action as never, 'Stove')).toBeTruthy();
    expect(labels.leaveArtifact('Stove')).toContain('Stove');
    expect(labels.approachArtifact('Stove', ['cook', 'warm'], 3.5)).toContain('3.5');
    expect(labels.tooFar('Stove', 2.8)).toContain('2.8');
    const copy = browserArtifactCopy();
    expect(copy.itemLabel('flour')).toBeTruthy();
    expect(copy.state.needsTraits('heat_source')).toContain('heat_source');
    expect(copy.state.coolingDown(4)).toContain('4');
    expect(copy.state.surfaceOccupied('bread', 2)).toContain('2');
    expect(copy.state.surfaceFull('bread', 2)).toContain('2');
    expect(copy.state.needsFlour(1, 0)).toContain('1');
    expect(copy.state.smelterBusy('bread')).toContain('bread');
    expect(copy.state.needsFuel(0)).toContain('0');
    expect(copy.state.chamberOccupied('timber', 2)).toContain('timber');
    expect(copy.state.backpackFull('bread', 1)).toContain('bread');
    expect(copy.state.needStorable(0)).toContain('0');
    expect(copy.state.containerFull(10, 10)).toContain('10');
    expect(copy.cost.flour(2)).toContain('2');
    expect(copy.cost.stack('Flour', 2)).toContain('Flour');
    expect(copy.yield.take('Bread', 1)).toContain('Bread');
    expect(copy.stateText.baked('Bread', 1)).toContain('Bread');
    expect(copy.stateText.fuelAdded('Timber')).toContain('Timber');
    expect(copy.stateText.stored('Timber')).toContain('Timber');
    expect(copy.stateText.withdrew('Bread', 1)).toContain('Bread');
    expect(copy.stateText.message('hi')).toContain('hi');
    expect(copy.receipt.baked('Bread', 1)).toContain('Bread');
    expect(copy.receipt.took('Bread', 1)).toContain('Bread');
    expect(copy.receipt.fuelAdded('Timber')).toContain('Timber');
    expect(copy.receipt.stored('Timber', 'Stove')).toContain('Stove');
    expect(copy.receipt.withdrew('Bread', 1)).toContain('Bread');
    expect(copy.receipt.messageLeft('Board')).toContain('Board');
    expect(copy.receipt.messageRead('hi')).toContain('hi');
    expect(copy.receipt.warmed('Stove')).toContain('Stove');
  });
});

describe('buildingBatches branch coverage', () => {
  const art = (id: string, chunk: string, over: Partial<SemanticArtifact> = {}): SemanticArtifact => ({
    artifactId: id, name: id, buildingKind: 'house', parentKind: 'chunk_ground', parentId: chunk,
    pos: { x: 4, y: 0, z: 4 }, rot: 0, creatorPeerId: 'a'.repeat(64), holderPeerId: 'a'.repeat(64),
    stateText: '', accessRule: 'public', portable: false, createdAt: 1, lastMutatedAt: 1, lastWitnessedAt: 1,
    recentWitnesses: [], historyTail: [], ...over,
  } as SemanticArtifact);

  it('handles missing kinds/positions, hauling markers and chunk-scoped removals', () => {
    expect(buildingArtifactChunkOf({ artifactId: 'x', buildingKind: undefined, pos: { x: 1, y: 0, z: 1 } })).toBeNull();
    expect(buildingArtifactChunkOf({ artifactId: 'no-pos', buildingKind: 'house', pos: undefined })).toBeNull();
    expect(buildingArtifactChunkOf({ artifactId: 'bldg_bad', buildingKind: 'house', pos: { x: 40, y: 0, z: 5 } })).toBe('1_0');
    expect(registryBuildingArtifactChunkOf('plain-id')).toBeNull();
    expect(registryBuildingArtifactChunkOf('bldg_0_0:b1:house')).toBe('0_0');
    const a = art('bldg_0_0:b1:house', '0_0', { pos: { x: 4, y: 0, z: 4 } });
    const b = art('bldg_1_0:b1:house', '1_0', { pos: { x: 40, y: 0, z: 5 } });
    expect(buildingChunkSignature('0_0', [a, b], [], [])).toContain('bldg_0_0:b1:house');
    expect(buildingChunkSignature('0_0', [a, b], [], [])).not.toContain('bldg_1_0:b1:house');
    const sig = buildingChunkSignature('0_0', [a, b], ['bldg_0_0:b1:house', 'bldg_1_0:b1:house', 'custom-removed', 'bldg_unrelated'], [{ artifactId: 'bldg_0_0:b1:house' }, { artifactId: 'bldg_1_0:b1:house' }]);
    expect(sig).toContain('|haul');
    expect(sig).toContain('|H:bldg_0_0:b1:house');
    expect(sig).not.toContain('|H:bldg_1_0:b1:house');
    expect(sig).toContain('|R:bldg_0_0:b1:house');
    expect(sig).toContain('|R:custom-removed');
    expect(sig).not.toContain('|R:bldg_1_0:b1:house');
    const sigNoHaul = buildingChunkSignature('1_0', [a], [], [{ artifactId: 'bldg_0_0:b1:house' }]);
    expect(sigNoHaul).not.toContain('|haul');
    expect(sigNoHaul).not.toContain('|H:bldg_0_0:b1:house');
    const otherNull = buildingChunkSignature('1_0', [a, b], ['custom-removed'], []);
    expect(otherNull).toContain('|R:custom-removed');
    expect(buildingChunkSignature('1_0', [a, b], ['bldg_0_0:b1:house'], [])).not.toContain('|R:bldg_0_0');
  });
});

describe('plotPick ray branches', () => {
  const cells = () => new Uint8Array(4096);
  const rayDown = (chunk: ChunkKey, x: number, z: number) => {
    const corner = plotOriginOf(chunk);
    return new THREE.Ray(new THREE.Vector3(corner.x + x, 8, corner.z + z), new THREE.Vector3(0, -1, 0));
  };

  it('localizes ray origins and picks the nearest solid/empty hit across windows', () => {
    const corner = plotOriginOf('0_0');
    const ray = rayDown('0_0', 2.5, 2.5);
    expect(rayInPlot('0_0', ray)[0]).toEqual({ x: 2.5, y: 8, z: 2.5 });
    useTownStore.setState({ window: [], plots: {} });
    expect(pickPlot(ray)).toBeNull();
    const solid = cells();
    solid[voxelIndex(2, 0, 2)] = 1;
    useTownStore.setState({ window: ['0_0'], plots: { '0_0': { cells: solid, owners: [], tags: [] } } });
    const hit = pickPlot(ray);
    expect(hit?.chunk).toBe('0_0');
    expect(hit?.hit.solid).toEqual({ x: 2, y: 0, z: 2 });
    // Empty plot: ground hit still provides an empty placement cell.
    useTownStore.setState({ window: ['0_0'], plots: { '0_0': { cells: cells(), owners: [], tags: [] } } });
    const ground = pickPlot(ray);
    expect(ground?.hit.solid).toBeNull();
    expect(ground?.hit.empty).not.toBeNull();
    // Ray that never enters the plot box is skipped.
    useTownStore.setState({ window: ['0_0'], plots: { '0_0': { cells: solid, owners: [], tags: [] } } });
    const upward = new THREE.Ray(new THREE.Vector3(corner.x + 2.5, 30, corner.z + 2.5), new THREE.Vector3(0, 1, 0));
    expect(pickPlot(upward)).toBeNull();
    // Two chunks: chooses the closest depth deterministically.
    const c1 = cells();
    c1[voxelIndex(2, 0, 2)] = 1;
    useTownStore.setState({ window: ['0_0', '1_0'], plots: { '0_0': { cells: solid, owners: [], tags: [] }, '1_0': { cells: c1, owners: [], tags: [] } } });
    expect(pickPlot(rayDown('1_0', 2.5, 2.5))?.chunk).toBe('1_0');
  });
});

describe('worldSeeds and seed filtering branches', () => {
  it('handles existing-id filtering for starter and outer chunks', () => {
    const town = generateSeedWorldArtifacts('0_0');
    expect(town.length).toBeGreaterThan(0);
    const filtered = generateSeedWorldArtifacts('0_0', new Set([town[0]!.artifactId]));
    expect(filtered.length).toBe(town.length - 1);
    for (const chunk of ['1_0', '2_0', '0_1', '1_1'] as ChunkKey[]) {
      const all = generateAllSeedArtifacts(chunk);
      const outer = generateSeedWorldArtifacts(chunk);
      expect(outer.length).toBeGreaterThan(0);
      expect(generateSeedWorldArtifacts(chunk, new Set(all.map((a) => a.artifactId)))).toEqual([]);
    }
  });
});

describe('perfSampler frame windows', () => {
  it('resets after long background gaps and samples renderer counters', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    rf.frame = null;
    rf.gl.info.programs = [{ id: 1 }];
    renderToStaticMarkup(React.createElement(PerfSampler));
    expect(rf.frame).not.toBeNull();
    rf.frame!();
    now = 100;
    rf.frame!();
    expect(perfSnapshot.fps).toBe(0);
    now = 500;
    rf.frame!();
    expect(perfSnapshot.fps).toBe(6);
    expect(perfSnapshot.drawCalls).toBe(12);
    expect(perfSnapshot.triangles).toBe(34);
    expect(perfSnapshot.programs).toBe(1);
    expect(perfSnapshot.geometries).toBe(5);
    expect(perfSnapshot.textures).toBe(6);
    const before = { ...perfSnapshot };
    now = 3000;
    rf.frame!();
    expect(perfSnapshot.fps).toBe(before.fps);
    // Missing programs array falls back to 0.
    rf.frame = null;
    rf.gl.info.programs = undefined;
    renderToStaticMarkup(React.createElement(PerfSampler));
    now = 3100;
    rf.frame!();
    now = 3700;
    rf.frame!();
    expect(perfSnapshot.programs).toBe(0);
  });
});
