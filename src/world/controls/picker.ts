import * as THREE from 'three';
import type { TownClient } from '../../app/townClient';
import { actors } from '../../state/actors';
import { useTownStore } from '../../state/useTownStore';
import { bubbleAnchor } from '../bubblePick';
import { pickPlot } from '../plotPick';
import { pointer } from '../pointer';
import { groundHit, heightAt } from '../relief';

const ACTOR_HEIGHT = 1.9;
const ACTOR_PICK_RADIUS = 0.5;
/** P1-10：点击上限量的是“角色到目标”，不再量镜头到目标（2.5D 镜头默认在 30m 外）。 */
export const OBJECT_PICK_RANGE_M = 16;
export const BUBBLE_PICK_RANGE_M = 28;

export const isMasonry = (): boolean => {
  const { isBuilding, buildPrefab, buildCatalogId, buildMicroSpec } = useTownStore.getState();
  return isBuilding && buildPrefab === 'voxel' && !buildCatalogId && !buildMicroSpec;
};

export const isCatalogPlacing = (): boolean => {
  const { isBuilding, buildCatalogId, buildMicroSpec } = useTownStore.getState();
  return isBuilding && Boolean(buildCatalogId || buildMicroSpec);
};

/** 从镜头打出一条视线，找它碰到的地面、方块或人 */
export const createPicker = (canvas: HTMLCanvasElement, camera: THREE.Camera, town: TownClient) => {
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const [foot, head, onRay, onBody] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  /** 视线命中的地面语义物件/容器/资源点 */
  const findInteractable = (): { kind: 'artifact' | 'container' | 'ground'; id: string } | null => {
    const { artifacts, containers, groundItems } = useTownStore.getState();
    let best: { kind: 'artifact' | 'container' | 'ground'; id: string; depth: number } | null = null;
    const probe = (kind: 'artifact' | 'container' | 'ground', id: string, px: number, py: number, pz: number, r: number) => {
      // P1-10：拾取/点击上限按角色到目标的水平距离计算，而不是相机 depths。
      if (Math.hypot(town.self.pos.x - px, town.self.pos.z - pz) > OBJECT_PICK_RANGE_M) return;
      foot.set(px, py, pz);
      const depth = raycaster.ray.origin.distanceTo(foot);
      const distSq = raycaster.ray.distanceSqToPoint(foot);
      if (distSq <= r * r && (!best || depth < best.depth)) best = { kind, id, depth };
    };
    for (const a of artifacts) {
      if (a.parentKind !== 'chunk_ground' || !a.pos) continue;
      const isPortal = a.propKind === 'portal_arch' || a.propKind === 'portal' || a.propKind === 'portal_gate' || a.catalogId === 'portal_arch' || a.catalogId === 'portal_gate';
      probe('artifact', a.artifactId, a.pos.x, heightAt(a.pos.x, a.pos.z) + (isPortal ? 1.55 : 0.65), a.pos.z, isPortal ? 2.1 : 0.9);
    }
    for (const c of containers) {
      probe('container', c.id, c.pos.x, heightAt(c.pos.x, c.pos.z) + 0.45, c.pos.z, 0.8);
    }
    for (const g of groundItems) {
      probe('ground', g.id, g.pos.x, heightAt(g.pos.x, g.pos.z) + 0.3, g.pos.z, 0.65);
    }
    return best;
  };

  /** 更新共用的指向点；返回地面上的落点 */
  const aim = (): THREE.Vector3 | null => {
    raycaster.setFromCamera(ndc, camera);
    const ground = groundHit(raycaster.ray.origin, raycaster.ray.direction, hit);
    if (ground) Object.assign(pointer, { x: ground.x, z: ground.z, isValid: true });
    else pointer.isValid = false;
    pointer.plot = isMasonry() ? pickPlot(raycaster.ray) : null;
    const hasActor = !!findActor();
    const hasBubble = !!findBubble();
    const hasObj = !!findInteractable();
    const hasNearby = !!useTownStore.getState().nearby;
    pointer.isInteractable = hasActor || hasBubble || hasObj || hasNearby || !!pointer.plot?.hit.solid;
    return ground;
  };
  const findBubble = (): string | null => {
    const now = Date.now();
    let best: { id: string; depth: number } | null = null;
    for (const actor of actors.values()) {
      if (actor.id === town.self.id || town.isHidden(actor.ownerPeerId)) continue;
      const anchor = bubbleAnchor(actor, now);
      if (!anchor) continue;
      if (Math.hypot(town.self.pos.x - anchor.x, town.self.pos.z - anchor.z) > BUBBLE_PICK_RANGE_M) continue;
      foot.set(anchor.x, anchor.y, anchor.z);
      const depth = raycaster.ray.origin.distanceTo(foot);
      if (raycaster.ray.distanceSqToPoint(foot) <= anchor.radius ** 2 && (!best || depth < best.depth)) best = { id: actor.id, depth };
    }
    return best?.id ?? null;
  };
  const findActor = (): string | null => {
    let best: { id: string; depth: number } | null = null;
    for (const actor of actors.values()) {
      // 自己的角色平时不挡视线；托管时它由分身操作，要能点开看心智流（第一人称下镜头就在它身上，仍然忽略）
      const { isAfk, isFirstPerson } = useTownStore.getState();
      if (actor.id === town.self.id && (!isAfk || isFirstPerson)) continue;
      if (actor.kind === 'sprite' || town.isHidden(actor.ownerPeerId)) continue;
      const ground = heightAt(actor.pos.x, actor.pos.z) + actor.pos.y;
      foot.set(actor.pos.x, ground + 0.2, actor.pos.z);
      head.set(actor.pos.x, ground + ACTOR_HEIGHT, actor.pos.z);
      const gap = raycaster.ray.distanceSqToSegment(foot, head, onRay, onBody);
      const depth = onRay.distanceTo(raycaster.ray.origin);
      if (gap < ACTOR_PICK_RADIUS ** 2 && (!best || depth < best.depth)) best = { id: actor.id, depth };
    }
    return best?.id ?? null;
  };
  return {
    ray: raycaster.ray,
    aimAt: (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
      return aim();
    },
    aimCenter: () => {
      ndc.set(0, 0);
      return aim();
    },
    actor: findActor,
    bubble: findBubble,
    interactable: findInteractable,
  };
};
export type Picker = ReturnType<typeof createPicker>;
