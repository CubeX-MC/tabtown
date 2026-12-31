import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { evaluateCropStage, type CropPlotRecord } from '../../packages/core/src/protocol/farming';
import { useTownStore } from '../state/useTownStore';
import { createCropBedLibrary, type CropBedLibrary } from './cropModels';
import { applyCropSway, cropSwayAmplitude, isCropDetailCulled, shouldRefreshCropView } from './cropFrame';
import { heightAt } from './relief';

const MATTE_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });

// ---------- P3.4 Layer-level frame scheduler ----------
// 各作物不再各自挂 useFrame：由 FarmingLayer 内唯一的 CropFrameScheduler 统一驱动已注册的任务。

interface CropFrameState { clock: THREE.Clock; camera: THREE.Camera; }
type CropFrameTask = (state: CropFrameState) => void;
const cropFrameTasks = new Map<string, CropFrameTask>();

const CropFrameScheduler = () => {
  useFrame((state) => {
    // forEach 避免每帧创建 Map 迭代器对象
    cropFrameTasks.forEach((task) => task(state));
  });
  return null;
};

/** 注册作物级帧任务：挂载时登记、卸载时注销；每帧调用的是最新渲染的闭包。 */
const useCropFrame = (task: CropFrameTask): void => {
  const id = useId();
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    const run: CropFrameTask = (state) => latest.current(state);
    cropFrameTasks.set(id, run);
    return () => {
      if (cropFrameTasks.get(id) === run) cropFrameTasks.delete(id);
    };
  }, [id]);
};

const CropMesh = memo(({ plot, lib }: { plot: CropPlotRecord; lib: CropBedLibrary }) => {
  const foliageRef = useRef<THREE.Group>(null);
  const lastCheckAtRef = useRef(0);
  const [view, setView] = useState(() => evaluateCropStage(plot, Date.now()));
  const geo = lib.stageGeo(plot.cropType, view.stage);
  const y = heightAt(plot.x, plot.z);
  const phase = plot.x * 1.3 + plot.z * 0.9;

  useCropFrame(({ clock, camera }) => {
    const nowMs = Date.now();
    if (shouldRefreshCropView(lastCheckAtRef.current, nowMs)) {
      lastCheckAtRef.current = nowMs;
      const next = evaluateCropStage(plot, nowMs);
      if (next.stage !== view.stage || next.isWatered !== view.isWatered || next.isRipe !== view.isRipe) setView(next);
    }
    const f = foliageRef.current;
    if (!f || isCropDetailCulled(plot.x, plot.z, camera.position.x, camera.position.z)) return;
    applyCropSway(f.rotation, clock.elapsedTime, phase, cropSwayAmplitude(view.stage));
  });

  return (
    <group name={`crop:${plot.cropType}:${plot.id}`} position={[plot.x, y, plot.z]}>
      <mesh geometry={view.isWatered ? lib.wetBed : lib.dryBed} material={MATTE_MAT} receiveShadow dispose={null} />
      <group ref={foliageRef} position={[0, 0.09, 0]}>
        <mesh geometry={geo} material={MATTE_MAT} receiveShadow dispose={null} />
      </group>
      {view.isWatered && (
        <mesh position={[0.28, 0.16, 0.24]}>
          <sphereGeometry args={[0.032, 6, 5]} />
          <meshStandardMaterial color="#8fd4f0" transparent opacity={0.72} roughness={0.25} />
        </mesh>
      )}
      {view.isRipe && (
        <mesh position={[0, plot.cropType === 'wheat' ? 0.8 : 0.64, 0]}>
          <octahedronGeometry args={[0.045, 0]} />
          <meshStandardMaterial
            color={plot.cropType === 'berry' ? '#ff6a78' : plot.cropType === 'herb' ? '#d8c4ff' : '#ffe08a'}
            emissive={plot.cropType === 'herb' ? '#b9a0e8' : plot.cropType === 'berry' ? '#e85262' : '#f0d070'}
            emissiveIntensity={0.48}
            roughness={0.35}
          />
        </mesh>
      )}
    </group>
  );
});
CropMesh.displayName = 'CropMesh';

export const FarmingLayer = () => {
  const crops = useTownStore((s) => s.crops);
  const lib = useMemo(() => createCropBedLibrary(), []);
  useEffect(() => () => lib.dispose(), [lib]);
  return (
    <group name="farming-layer">
      <CropFrameScheduler />
      {crops.map((plot) => <CropMesh key={plot.id} plot={plot} lib={lib} />)}
    </group>
  );
};
