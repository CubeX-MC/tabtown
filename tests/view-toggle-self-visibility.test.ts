import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import type { CameraMode } from '../src/state/cameraMode';
import { getActorNear, setActorNear, subscribeActorNear } from '../src/world/actorLod';
import {
  applyNearDiff,
  isSelfHiddenInView,
  resolveActorVisibility,
  selectActorLod,
  shouldForceSelfNear,
  shouldMountActorMesh,
  type LodCandidate,
} from '../src/world/actorLodModel';
import { buildMbtiRig } from '../src/world/mbtiAvatars';

interface ViewState {
  cameraMode: CameraMode;
  viewMode: 'visitor' | 'iso25d' | 'observer';
  isFirstPerson: boolean;
}

const viewFor = (cameraMode: CameraMode): ViewState => ({
  cameraMode,
  viewMode: cameraMode === '2.5d' ? 'iso25d' : cameraMode === 'overview' ? 'observer' : 'visitor',
  isFirstPerson: cameraMode === '1p',
});

interface DriverState {
  prevNear: Set<string>;
}

const createDriver = (): DriverState => ({ prevNear: new Set<string>() });

const stepDriver = (
  driver: DriverState,
  cameraMode: CameraMode,
  candidates: readonly LodCandidate[],
  opts: { nearCap?: number; nearDist?: number; farDist?: number } = {},
) => {
  const view = viewFor(cameraMode);
  const result = selectActorLod({
    ...view,
    nearCap: opts.nearCap ?? 4,
    nearDist: opts.nearDist ?? 10,
    farDist: opts.farDist ?? 22,
    prevNear: driver.prevNear,
    candidates,
  });
  const next = new Set(result.near.map((item) => item.id));
  applyNearDiff(driver.prevNear, next, (id) => setActorNear(id, true), (id) => setActorNear(id, false));
  driver.prevNear = next;
  return result;
};

/** Minimal deterministic model of ActorMesh's subscription + effect + render gate. */
const createMeshCell = (id: string) => {
  let unsubscribe: (() => void) | null = null;
  const cell = {
    wantNear: getActorNear(id),
    subscribe(view: ViewState) {
      unsubscribe?.();
      cell.wantNear = getActorNear(id);
      unsubscribe = subscribeActorNear(id, (near) => { cell.wantNear = near; });
      // Effect body follows subscription setup in ActorMesh.
      cell.wantNear = getActorNear(id);
      applySelfWakeEffect(view);
      return cell;
    },
    onViewChange(view: ViewState) {
      // ActorMesh's selfShown effect re-runs whenever the view (or id) changes.
      applySelfWakeEffect(view);
    },
    mounted(view: ViewState) {
      const selfShown = !isSelfHiddenInView(view.cameraMode, view.isFirstPerson, view.viewMode);
      return shouldMountActorMesh(cell.wantNear, selfShown);
    },
    visible(view: ViewState) {
      if (!cell.mounted(view)) return false;
      const isFirstPerson = view.cameraMode === '1p' || view.isFirstPerson;
      const isOverview = view.cameraMode === 'overview' || view.viewMode === 'observer';
      return resolveActorVisibility({ isSelf: true, isFirstPerson, isOverview, hidden: false, hasRig: true }).rootVisible;
    },
    dispose() {
      unsubscribe?.();
      unsubscribe = null;
    },
  };
  const applySelfWakeEffect = (view: ViewState) => {
    const selfShown = !isSelfHiddenInView(view.cameraMode, view.isFirstPerson, view.viewMode);
    if (shouldForceSelfNear(selfShown, getActorNear(id))) setActorNear(id, true);
    cell.wantNear = getActorNear(id);
  };
  return cell;
};

const selfCandidate = (id: string): LodCandidate => ({ id, dist: -1, isSelf: true });

describe('view toggle self visibility — LOD policy', () => {
  test('local player is always near when visible and never offered to far proxies; hidden in 1P/overview', () => {
    const id = 'self:lod-policy';
    for (const mode of ['2.5d', '3d'] as const) {
      const res = selectActorLod({
        ...viewFor(mode), nearCap: 1, nearDist: 5, farDist: 22, prevNear: new Set(),
        candidates: [selfCandidate(id), { id: 'remote-close', dist: 1, isSelf: false }],
      });
      expect(res.selfHidden).toBe(false);
      expect(res.near.map((c) => c.id)).toContain(id);
      expect(res.near.some((c) => c.isSelf)).toBe(true);
      expect(res.far.some((c) => c.id === id)).toBe(false);
    }
    for (const mode of ['1p', 'overview'] as const) {
      const res = selectActorLod({
        ...viewFor(mode), nearCap: 4, nearDist: 5, farDist: 22, prevNear: new Set(),
        candidates: [selfCandidate(id), { id: 'remote-close', dist: 1, isSelf: false }],
      });
      expect(res.selfHidden).toBe(true);
      expect(res.near.some((c) => c.id === id)).toBe(false);
      expect(res.far.some((c) => c.id === id)).toBe(false);
    }
    expect(isSelfHiddenInView('1p', true, 'visitor')).toBe(true);
    expect(isSelfHiddenInView('3d', false, 'observer')).toBe(true);
    expect(isSelfHiddenInView('3d', false, 'visitor')).toBe(false);
    expect(isSelfHiddenInView('2.5d', false, 'iso25d')).toBe(false);
  });

  test('remote actors keep the 4m exit hysteresis and near-cap budget', () => {
    const self: LodCandidate = { id: 'self:hysteresis', dist: -1, isSelf: true };
    const nearRemote: LodCandidate = { id: 'r-near', dist: 2, isSelf: false };
    const farRemote: LodCandidate = { id: 'r-far', dist: 6, isSelf: false };
    const exiting: LodCandidate = { id: 'r-exit', dist: 8, isSelf: false }; // nearDist 5 + 4m margin = 9
    const candidates = [self, nearRemote, farRemote, exiting];
    const base = { ...viewFor('2.5d'), nearCap: 5, nearDist: 5, farDist: 7 };

    const first = selectActorLod({ ...base, prevNear: new Set(), candidates });
    expect(first.near.map((c) => c.id).sort()).toEqual(['r-far', 'r-near', 'self:hysteresis']);
    expect(first.far).toEqual([]);
    // r-exit at 8m is beyond farDist and was not previously near, so it is neither near nor far proxy.
    expect(first.near.some((c) => c.id === 'r-exit')).toBe(false);

    // Previously near at dist 8 -> kept near through the 4m exit hysteresis (8 <= 5 + 4).
    const prevNear = new Set([self.id, nearRemote.id, farRemote.id, exiting.id]);
    const second = selectActorLod({ ...base, prevNear, candidates });
    expect(second.near.map((c) => c.id).sort()).toEqual(['r-exit', 'r-far', 'r-near', 'self:hysteresis']);

    // Once beyond nearDist + 4m, the remote drops back to its far proxy.
    const beyond = { ...exiting, dist: 9.5 };
    const dropped = selectActorLod({
      ...base, nearCap: 3, farDist: 20, prevNear,
      candidates: [self, nearRemote, beyond, farRemote],
    });
    expect(dropped.near.some((c) => c.id === 'r-exit')).toBe(false);
    expect(dropped.far.some((c) => c.id === 'r-exit')).toBe(true);

    // nearCap=1 still reserves the local player; overflowing remotes within farDist become far proxies.
    const capped = selectActorLod({
      ...viewFor('2.5d'), nearCap: 1, nearDist: 5, farDist: 20, prevNear: new Set(),
      candidates: [self, { id: 'r1', dist: 1, isSelf: false }, { id: 'r2', dist: 2, isSelf: false }],
    });
    expect(capped.near.map((c) => c.id)).toEqual(['self:hysteresis']);
    expect(capped.far.map((c) => c.id).sort()).toEqual(['r1', 'r2']);
    expect(shouldMountActorMesh(false, true)).toBe(true);
    expect(shouldMountActorMesh(false, false)).toBe(false);
    expect(shouldForceSelfNear(true, false)).toBe(true);
    expect(shouldForceSelfNear(true, true)).toBe(false);
    expect(shouldForceSelfNear(false, false)).toBe(false);
  });
});

describe('view toggle self visibility — ActorFrameDriver / ActorMesh mount ordering', () => {
  test('mesh subscribes before driver first frame: self mounts and is visible immediately', () => {
    const id = 'self:mesh-first';
    const driver = createDriver();
    const cell = createMeshCell(id).subscribe(viewFor('2.5d'));
    expect(cell.wantNear).toBe(true); // self-wake effect latches near without waiting for a frame
    expect(cell.visible(viewFor('2.5d'))).toBe(true);

    const result = stepDriver(driver, '2.5d', [selfCandidate(id)]);
    expect(result.near.map((c) => c.id)).toEqual([id]);
    expect(cell.wantNear).toBe(true);
    expect(cell.visible(viewFor('2.5d'))).toBe(true);
    cell.dispose();
  });

  test('driver selects self before mesh mounts: late-mounting ActorMesh reads the warm near state', () => {
    const id = 'self:driver-first';
    const driver = createDriver();
    const result = stepDriver(driver, '2.5d', [selfCandidate(id)]);
    expect(result.near.map((c) => c.id)).toEqual([id]);
    expect(getActorNear(id)).toBe(true);

    const cell = createMeshCell(id).subscribe(viewFor('2.5d'));
    expect(cell.wantNear).toBe(true);
    expect(cell.mounted(viewFor('2.5d'))).toBe(true);
    expect(cell.visible(viewFor('2.5d'))).toBe(true);
    cell.dispose();
  });

  test('driver frames run before the actor exists: the actor appearing later still wakes', () => {
    const id = 'self:late-actor';
    const driver = createDriver();
    expect(stepDriver(driver, '2.5d', []).near).toEqual([]);
    const cell = createMeshCell(id).subscribe(viewFor('2.5d'));
    expect(cell.wantNear).toBe(true); // self-shown latch, even before any driver frame sees the actor
    stepDriver(driver, '2.5d', [selfCandidate(id)]);
    expect(cell.visible(viewFor('2.5d'))).toBe(true);
    cell.dispose();
  });

  test('mounting ActorMesh while in first-person keeps it hidden, then the first third-person frame wakes it', () => {
    const id = 'self:mount-in-1p';
    const driver = createDriver();
    const view1p = viewFor('1p');
    stepDriver(driver, '1p', [selfCandidate(id)]);
    const cell = createMeshCell(id).subscribe(view1p);
    expect(getActorNear(id)).toBe(false);
    expect(cell.wantNear).toBe(false);
    expect(cell.mounted(view1p)).toBe(false);
    expect(cell.visible(view1p)).toBe(false);

    const view3d = viewFor('3d');
    const result = stepDriver(driver, '3d', [selfCandidate(id)]);
    expect(result.near.map((c) => c.id)).toEqual([id]);
    expect(getActorNear(id)).toBe(true);
    expect(cell.wantNear).toBe(true);
    expect(cell.visible(view3d)).toBe(true);
    cell.dispose();
  });

  test('switching from first-person to third-person wakes self even before the next ActorFrameDriver frame', () => {
    const id = 'self:pre-frame-wake';
    const driver = createDriver();
    const cell = createMeshCell(id).subscribe(viewFor('1p'));
    stepDriver(driver, '1p', [selfCandidate(id)]);
    expect(cell.visible(viewFor('1p'))).toBe(false);

    // ActorMesh re-renders first (view store changed) while the driver has not stepped yet.
    const view3d = viewFor('3d');
    cell.onViewChange(view3d);
    expect(getActorNear(id)).toBe(true);
    expect(cell.wantNear).toBe(true);
    expect(cell.visible(view3d)).toBe(true);

    // No vacuum even if near were somehow still cold: selfShown mounts and visibility resolves true.
    const vacuumId = 'self:vacuum-guard';
    setActorNear(vacuumId, false);
    const vacuumCell = createMeshCell(vacuumId).subscribe(viewFor('2.5d'));
    expect(vacuumCell.visible(viewFor('2.5d'))).toBe(true);
    vacuumCell.dispose();
    cell.dispose();
  });

  test.each(['2.5d-first', '3d-first'] as const)('repeated 2.5D / 3D / 1P switches stay consistent with %s mount order', (order) => {
    const id = `self:repeat:${order}`;
    const driver = createDriver();
    const start = order === '2.5d-first' ? '2.5d' : '3d';
    let cell = order === '2.5d-first' ? createMeshCell(id).subscribe(viewFor(start)) : null;
    const sequence: CameraMode[] = ['2.5d', '3d', '1p', 'overview', '2.5d', '1p', '3d', 'overview', '3d', '2.5d'];
    for (const mode of sequence) {
      const view = viewFor(mode);
      if (!cell && mode !== '1p' && mode !== 'overview') cell = createMeshCell(id).subscribe(view);
      stepDriver(driver, mode, [selfCandidate(id)]);
      cell?.onViewChange(view);
      const hiddenByView = mode === '1p' || mode === 'overview';
      if (hiddenByView) {
        expect(getActorNear(id), `${mode}: near registry`).toBe(false);
        expect(cell?.wantNear ?? false, `${mode}: wantNear`).toBe(false);
        // No vacuum: hidden modes are explicitly hidden by the view, and 3D/2.5D never enter this branch.
        if (cell) expect(cell.visible(view), `${mode}: must stay hidden`).toBe(false);
      } else {
        // If the mesh mounted late (3d-first), mount it now before checking.
        if (!cell) cell = createMeshCell(id).subscribe(view);
        expect(getActorNear(id), `${mode}: near registry`).toBe(true);
        expect(cell.wantNear, `${mode}: wantNear`).toBe(true);
        expect(cell.mounted(view), `${mode}: mounted`).toBe(true);
        expect(cell.visible(view), `${mode}: visible`).toBe(true);
      }
    }
    cell?.dispose();
  });
});

describe('MBTI rig normalization', () => {
  const sampleWorldBounds = (root: THREE.Object3D): THREE.Box3 => {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const vertex = new THREE.Vector3();
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const position = mesh.geometry?.getAttribute('position');
      if (!position) return;
      for (let i = 0; i < position.count; i += 1) {
        mesh.getVertexPosition(i, vertex);
        vertex.applyMatrix4(mesh.matrixWorld);
        box.expandByPoint(vertex);
      }
    });
    return box;
  };

  /** Grid-packed GLB analog: geometry bounds sit at the origin while the armature translates skinned vertices. */
  const makeOffsetSkinnedTemplate = (gridX: number, gridZ: number): THREE.Object3D => {
    const root = new THREE.Group();
    root.name = 'intj skeleton test';
    const geometry = new THREE.BoxGeometry(1, 2, 1, 2, 4, 2);
    const count = geometry.getAttribute('position').count;
    const skinIndex: number[] = [];
    const skinWeight: number[] = [];
    for (let i = 0; i < count; i += 1) {
      skinIndex.push(0, 0, 0, 0);
      skinWeight.push(1, 0, 0, 0);
    }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ color: '#fff' }));
    mesh.name = 'intj mesh';
    const armature = new THREE.Bone();
    armature.name = 'body 1';
    armature.position.set(gridX, 0, gridZ);
    root.add(mesh, armature);
    mesh.bind(new THREE.Skeleton([armature]));
    root.updateMatrixWorld(true);
    return root;
  };

  test('buildMbtiRig centers real skinned vertices instead of trusting the unskinned geometry bounds', () => {
    const template = makeOffsetSkinnedTemplate(4.2, -4.2);
    const rig = buildMbtiRig(template);
    const bounds = sampleWorldBounds(rig.root);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    // Regression: Box3.setFromObject ignored the armature offset, leaving the visible mesh ~4–6m away.
    expect(Math.abs(center.x)).toBeLessThan(0.05);
    expect(Math.abs(center.z)).toBeLessThan(0.05);
    expect(Math.abs(bounds.min.y)).toBeLessThan(0.05);
    expect(size.y).toBeCloseTo(1.72, 2);
    rig.dispose();
    template.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose?.();
      }
    });
  });
});
