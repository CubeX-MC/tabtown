import * as THREE from 'three';
import type { TownClient } from '../../app/townClient';
import { actors } from '../../state/actors';
import { useTownStore } from '../../state/useTownStore';
import { pickPlot } from '../plotPick';
import { pointer } from '../pointer';
import { groundHit, heightAt } from '../relief';

const ACTOR_HEIGHT = 1.9;
const ACTOR_PICK_RADIUS = 0.5;

export const isMasonry = (): boolean => {
  const { isBuilding, buildPrefab } = useTownStore.getState();
  return isBuilding && buildPrefab === 'voxel';
};

/** 从镜头打出一条视线，找它碰到的地面、方块或人 */
export const createPicker = (canvas: HTMLCanvasElement, camera: THREE.Camera, town: TownClient) => {
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const [foot, head, onRay, onBody] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  /** 更新共用的指向点；返回地面上的落点 */
  const aim = (): THREE.Vector3 | null => {
    raycaster.setFromCamera(ndc, camera);
    const ground = groundHit(raycaster.ray.origin, raycaster.ray.direction, hit);
    if (ground) Object.assign(pointer, { x: ground.x, z: ground.z, isValid: true });
    pointer.plot = isMasonry() ? pickPlot(raycaster.ray) : null;
    return ground;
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
    /** 视线与身体中轴足够近的角色；近者优先 */
    actor: (): string | null => {
      let best: { id: string; depth: number } | null = null;
      for (const actor of actors.values()) {
        if (actor.id === town.self.id || actor.kind === 'sprite' || town.isHidden(actor.ownerPeerId)) continue;
        const ground = heightAt(actor.pos.x, actor.pos.z) + actor.pos.y;
        foot.set(actor.pos.x, ground + 0.2, actor.pos.z);
        head.set(actor.pos.x, ground + ACTOR_HEIGHT, actor.pos.z);
        const gap = raycaster.ray.distanceSqToSegment(foot, head, onRay, onBody);
        const depth = onRay.distanceTo(raycaster.ray.origin);
        if (gap < ACTOR_PICK_RADIUS ** 2 && (!best || depth < best.depth)) best = { id: actor.id, depth };
      }
      return best?.id ?? null;
    },
  };
};
export type Picker = ReturnType<typeof createPicker>;
