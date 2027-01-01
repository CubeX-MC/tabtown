import * as THREE from 'three';

/** Lightweight, read-only snapshot registry for headless smoke checks of actor meshes. */
export interface ActorVisualEntry {
  id: string;
  root: THREE.Group | null;
  torso: THREE.Group | null;
  rigRoot: THREE.Group | null;
  wantNear: boolean;
  seed?: number;
  mbtiType?: string;
}

const visuals = new Map<string, ActorVisualEntry>();

export const setActorVisualEntry = (entry: ActorVisualEntry): void => {
  visuals.set(entry.id, entry);
};

export const removeActorVisualEntry = (id: string): void => {
  visuals.delete(id);
};

const isVisibleInScene = (object: THREE.Object3D | null): boolean => {
  if (!object) return false;
  let node: THREE.Object3D | null = object;
  while (node) {
    if (!node.visible) return false;
    node = node.parent;
  }
  // Must be attached to a scene graph (parent chain reaching a Scene) to be drawn.
  let top: THREE.Object3D = object;
  while (top.parent) top = top.parent;
  return (top as THREE.Scene).isScene === true;
};

const countMeshes = (object: THREE.Object3D | null, requireVisible: boolean): number => {
  if (!object) return 0;
  let count = 0;
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && (!requireVisible || isVisibleInScene(node))) count += 1;
  });
  return count;
};

export interface ActorVisualSnapshot {
  id: string;
  isSelf: boolean;
  wantNear: boolean;
  mounted: boolean;
  sceneAttached: boolean;
  rootVisible: boolean;
  rootInScene: boolean;
  torsoMounted: boolean;
  torsoVisible: boolean;
  torsoInScene: boolean;
  rigMounted: boolean;
  rigVisible: boolean;
  rigInScene: boolean;
  torsoMeshCount: number;
  rigMeshCount: number;
  torsoVisibleMeshCount: number;
  rigVisibleMeshCount: number;
  visibleMeshesUnderRoot: number;
  seed: number | null;
  mbtiType: string | null;
  rigScale: [number, number, number] | null;
  rigWorldPosition: [number, number, number] | null;
  rigBounds: { min: [number, number, number]; max: [number, number, number]; empty: boolean } | null;
  rigSkinnedBounds: { count: number; min: [number, number, number]; max: [number, number, number] } | null;
}

export const actorVisualSnapshot = (selfId?: string): ActorVisualSnapshot[] =>
  [...visuals.values()].map((entry) => {
    let rigBounds: ActorVisualSnapshot['rigBounds'] = null;
    if (entry.rigRoot) {
      entry.rigRoot.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(entry.rigRoot);
      rigBounds = { min: box.min.toArray(), max: box.max.toArray(), empty: box.isEmpty() };
    }
    let rigSkinnedBounds: ActorVisualSnapshot['rigSkinnedBounds'] = null;
    if (entry.rigRoot) {
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      let count = 0;
      entry.rigRoot.updateWorldMatrix(true, true);
      entry.rigRoot.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!(mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) return;
        const pos = mesh.geometry.getAttribute('position');
        if (!pos) return;
        const step = Math.max(1, Math.floor(pos.count / 96));
        for (let i = 0; i < pos.count; i += step) {
          mesh.getVertexPosition(i, v);
          v.applyMatrix4(mesh.matrixWorld);
          box.expandByPoint(v);
          count += 1;
        }
      });
      if (count > 0) rigSkinnedBounds = { count, min: box.min.toArray(), max: box.max.toArray() };
    }
    return {
      id: entry.id,
      isSelf: entry.id === selfId,
      wantNear: entry.wantNear,
      mounted: !!entry.root,
      sceneAttached: isVisibleInScene(entry.root),
      rootVisible: entry.root?.visible ?? false,
      rootInScene: isVisibleInScene(entry.root),
      torsoMounted: !!entry.torso,
      torsoVisible: entry.torso?.visible ?? false,
      torsoInScene: isVisibleInScene(entry.torso),
      rigMounted: !!entry.rigRoot,
      rigVisible: entry.rigRoot?.visible ?? false,
      rigInScene: isVisibleInScene(entry.rigRoot),
      torsoMeshCount: countMeshes(entry.torso, false),
      rigMeshCount: countMeshes(entry.rigRoot, false),
      torsoVisibleMeshCount: countMeshes(entry.torso, true),
      rigVisibleMeshCount: countMeshes(entry.rigRoot, true),
      visibleMeshesUnderRoot: countMeshes(entry.root, true),
      seed: entry.seed ?? null,
      mbtiType: entry.mbtiType ?? null,
      rigScale: entry.rigRoot ? [entry.rigRoot.scale.x, entry.rigRoot.scale.y, entry.rigRoot.scale.z] : null,
      rigWorldPosition: entry.rigRoot ? entry.rigRoot.getWorldPosition(new THREE.Vector3()).toArray() : null,
      rigBounds,
      rigSkinnedBounds,
    };
  });
