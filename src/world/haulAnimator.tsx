import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useRef, type RefObject } from 'react';
import type * as THREE from 'three';
import type { SemanticArtifact } from '../types/protocol';
import { lerpAngle } from '../app/haulRuntime';
import { useTownStore } from '../state/useTownStore';
import { computeDropSquash, DROP_BOUNCE_MS, enqueueDropDust } from './dropJuice';
import { heightAt } from './relief';

/**
 * 所有可搬运物件共用一个帧更新：只有正在搬运或刚落地回弹的目标才写变换。
 * 静止/离屏目标每帧只做一次 Map 查找 + 跳过，不再各自注册 useFrame。
 */
interface HaulLike {
  artifactId: string;
  x: number;
  z: number;
  rot?: number;
  strain01: number;
  strainWobbleUntil?: number;
}

interface HaulTarget {
  artifactId: string;
  node: THREE.Group | null;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseRot: number;
  groundOffset: number;
  liftM: number;
  lift: number;
  dustRadius: number;
  enqueueDust: boolean;
  spin: number;
  turnRate: number;
  yaw: number;
  wasHauled: boolean;
  dropAt: number;
}

export interface HaulTargetOptions {
  groundOffset?: number;
  liftM?: number;
  dustRadius?: number;
  enqueueDust?: boolean;
  spin?: number;
  turnRate?: number;
}

const targets = new Map<string, HaulTarget>();
const haulIndex = new Map<string, HaulLike>();

const useHaulTarget = (
  artifactId: string,
  baseX: number,
  baseY: number,
  baseZ: number,
  baseRot: number,
  options: HaulTargetOptions,
): RefObject<THREE.Group> => {
  const ref = useRef<THREE.Group>(null);
  const targetRef = useRef<HaulTarget | null>(null);
  if (!targetRef.current) {
    targetRef.current = {
      artifactId, node: null, baseX, baseY, baseZ, baseRot,
      groundOffset: options.groundOffset ?? 0, liftM: options.liftM ?? 0, lift: 0, dustRadius: options.dustRadius ?? 0.75,
      enqueueDust: options.enqueueDust ?? true, spin: options.spin ?? 0.55, turnRate: options.turnRate ?? 12,
      yaw: baseRot, wasHauled: false, dropAt: -Infinity,
    };
  }
  const target = targetRef.current;
  // 基础位置/朝向随 React 渲染更新；搬运期间由驱动器覆盖，落地后回到最新基础值。
  target.artifactId = artifactId;
  target.baseX = baseX;
  target.baseY = baseY;
  target.baseZ = baseZ;
  target.baseRot = baseRot;
  target.groundOffset = options.groundOffset ?? 0;
  target.liftM = options.liftM ?? 0;
  target.dustRadius = options.dustRadius ?? 0.75;
  target.enqueueDust = options.enqueueDust ?? true;
  target.spin = options.spin ?? 0.55;
  target.turnRate = options.turnRate ?? 12;
  target.node = ref.current;
  useEffect(() => {
    targets.set(artifactId, target);
    return () => {
      if (targets.get(artifactId) === target) targets.delete(artifactId);
    };
  }, [artifactId, target]);
  // 组件可能先返回 null、之后才真正挂载网格（如蓝图变为实体），每次提交后同步节点引用
  useEffect(() => {
    target.node = ref.current;
  });
  return ref;
};

export const useHaulTransform = (artifact: SemanticArtifact, x: number, z: number) => {
  const groundOffset = artifact.relic ? 0.02 : 0;
  const groupRef = useHaulTarget(artifact.artifactId, x, heightAt(x, z) + groundOffset, z, artifact.rot ?? 0, {
    groundOffset,
    liftM: artifact.buildingKind ? 0.18 : 0.12,
    dustRadius: artifact.physics?.footprintRadiusM ?? 0.75,
    enqueueDust: true,
    spin: 0.55,
  });
  return { groupRef, x, z, rot: artifact.rot ?? 0 };
};

export const usePropHaulTransform = (artifactId: string, x: number, z: number, rot: number, footprintRadiusM: number) => {
  return useHaulTarget(artifactId, x, heightAt(x, z), z, rot, { liftM: 0.18, dustRadius: footprintRadiusM, enqueueDust: true, spin: 0.6 });
};

export const useBuildingHaulTransform = (artifactId: string, x: number, z: number, rot: number) => {
  return useHaulTarget(artifactId, x, 0, z, rot, { groundOffset: 0, liftM: 0.16, dustRadius: 0, enqueueDust: false, spin: 0.6, turnRate: 10 });
};

export const HaulAnimator = memo(() => {
  useFrame((_, dt) => {
    if (!targets.size) return;
    const hauls = useTownStore.getState().activeHauls;
    haulIndex.clear();
    for (const haul of hauls) haulIndex.set(haul.artifactId, haul);
    const nowMs = performance.now();
    for (const target of targets.values()) {
      const node = target.node;
      if (!node) continue;
      const haul = haulIndex.get(target.artifactId);
      if (haul) {
        if (!target.wasHauled) {
          target.wasHauled = true;
          target.yaw = target.baseRot;
        }
        const alpha = 1 - Math.exp(-Math.min(dt, 0.08) * target.turnRate);
        target.yaw = lerpAngle(target.yaw, haul.rot ?? target.baseRot, alpha);
        const straining = haul.strain01 > 0.7 || (haul.strainWobbleUntil ?? 0) > Date.now();
        const wobble = straining ? Math.sin(nowMs / 36) * 0.032 : 0;
        const liftAlpha = 1 - Math.exp(-Math.min(dt, 0.08) * 14);
        target.lift += (target.liftM - target.lift) * liftAlpha;
        const heave = straining ? Math.abs(Math.sin(nowMs / 70)) * 0.018 : 0;
        node.position.set(haul.x + wobble, heightAt(haul.x, haul.z) + target.groundOffset + target.lift + heave, haul.z);
        node.rotation.y = target.yaw + (straining ? wobble * target.spin : 0);
        const sq = computeDropSquash(nowMs - target.dropAt);
        node.scale.set(sq.sx, sq.sy, sq.sz);
        continue;
      }
      if (!target.wasHauled && nowMs - target.dropAt >= DROP_BOUNCE_MS && target.lift < 0.001) continue;
      if (target.wasHauled) {
        target.wasHauled = false;
        target.dropAt = nowMs;
        if (target.enqueueDust) enqueueDropDust(target.baseX, target.baseZ, target.dustRadius, nowMs);
      }
      target.yaw = target.baseRot;
      target.lift *= Math.exp(-Math.min(dt, 0.08) * 14);
      if (target.lift < 0.001) target.lift = 0;
      node.position.set(target.baseX, target.baseY + target.lift, target.baseZ);
      node.rotation.y = target.baseRot;
      const sq = computeDropSquash(nowMs - target.dropAt);
      node.scale.set(sq.sx, sq.sy, sq.sz);
    }
  });
  return null;
});
HaulAnimator.displayName = 'HaulAnimator';
