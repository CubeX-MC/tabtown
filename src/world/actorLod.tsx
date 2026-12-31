import { memo, useEffect, useState } from 'react';
import * as THREE from 'three';
import { MBTI, type Mbti } from '../state/looks';
import { getFarProxy, loadMbtiTemplates } from './mbtiAvatars';

/** 每个 MBTI 类型最多渲染的远景实例数 */
export const FAR_MAX_PER_TYPE = 128;

// ---------- near（完整骨架）选择状态 ----------
const actorNear = new Map<string, boolean>();
const nearListeners = new Map<string, Set<(near: boolean) => void>>();

export const getActorNear = (id: string): boolean => actorNear.get(id) === true;

export const subscribeActorNear = (id: string, listener: (near: boolean) => void): (() => void) => {
  let set = nearListeners.get(id);
  if (!set) {
    set = new Set();
    nearListeners.set(id, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) nearListeners.delete(id);
  };
};

export const setActorNear = (id: string, near: boolean): void => {
  const prev = actorNear.get(id) === true;
  if (prev === near) return;
  actorNear.set(id, near);
  const listeners = nearListeners.get(id);
  if (listeners) for (const listener of listeners) listener(near);
};

// ---------- 远景实例缓冲 ----------
interface FarItem { x: number; y: number; z: number; rotY: number; scale: number; phase: number; moving: boolean; }
interface FarBuffer { items: FarItem[]; count: number; }
const farBuffers = new Map<Mbti, FarBuffer>();
const farMeshes = new Map<Mbti, THREE.InstancedMesh>();
const dummy = new THREE.Object3D();

export const farBatch = {
  begin(): void {
    for (const buffer of farBuffers.values()) buffer.count = 0;
  },
  push(type: Mbti, x: number, y: number, z: number, rotY: number, scale: number, moving: boolean, time: number): void {
    let buffer = farBuffers.get(type);
    if (!buffer) {
      buffer = { items: [], count: 0 };
      farBuffers.set(type, buffer);
    }
    if (buffer.count >= FAR_MAX_PER_TYPE) return;
    let item = buffer.items[buffer.count];
    if (!item) {
      item = { x: 0, y: 0, z: 0, rotY: 0, scale: 1, phase: 0, moving: false };
      buffer.items[buffer.count] = item;
    }
    item.x = x; item.y = y; item.z = z; item.rotY = rotY; item.scale = scale; item.moving = moving;
    item.phase = time * 0.9 + x * 0.35 + z * 0.27;
    buffer.count += 1;
  },
  end(): void {
    for (const [type, mesh] of farMeshes) {
      const buffer = farBuffers.get(type);
      const count = buffer?.count ?? 0;
      if (!count) {
        if (mesh.visible) {
          mesh.visible = false;
          mesh.count = 0;
        }
        continue;
      }
      mesh.visible = true;
      mesh.count = count;
      for (let i = 0; i < count; i += 1) {
        const item = buffer!.items[i]!;
        const bob = item.moving ? Math.abs(Math.sin(item.phase)) * 0.05 : 0;
        dummy.position.set(item.x, item.y + bob, item.z);
        dummy.rotation.set(item.moving ? 0.07 : 0, item.rotY, item.moving ? Math.sin(item.phase) * 0.045 : 0);
        dummy.scale.setScalar(item.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  },
  get debug() { return { buffers: farBuffers.size, meshes: farMeshes.size }; },
};

const farMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });

/** 挂载每个 MBTI 类型一个 InstancedMesh；驱动器在 actorLod 选择后写入实例矩阵。 */
export const ActorLodMeshes = memo(() => {
  const [ready, setReady] = useState(false);
  const [meshes, setMeshes] = useState<THREE.InstancedMesh[]>([]);
  useEffect(() => {
    let active = true;
    loadMbtiTemplates()
      .then(() => { if (active) setReady(true); })
      .catch(() => { /* 回退至无远景代理 */ });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const created: THREE.InstancedMesh[] = [];
    for (const type of MBTI) {
      const geometry = getFarProxy(type);
      if (!geometry) continue;
      const mesh = new THREE.InstancedMesh(geometry, farMaterial, FAR_MAX_PER_TYPE);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.name = `far:${type}`;
      farMeshes.set(type, mesh);
      created.push(mesh);
    }
    setMeshes(created);
    return () => {
      for (const mesh of created) {
        const type = mesh.name.slice(4) as Mbti;
        if (farMeshes.get(type) === mesh) farMeshes.delete(type);
        mesh.count = 0;
        mesh.visible = false;
        mesh.dispose();
      }
      setMeshes([]);
    };
  }, [ready]);
  return (
    <>
      {meshes.map((mesh) => <primitive key={mesh.name} object={mesh} />)}
    </>
  );
});
ActorLodMeshes.displayName = 'ActorLodMeshes';