import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { evaluateCropStage, type CropPlotRecord } from '../../packages/core/src/protocol/farming';
import { useTownStore } from '../state/useTownStore';
import { createCropBedLibrary, type CropBedLibrary } from './cropModels';
import { heightAt } from './relief';

const MATTE_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
const CROP_DETAIL_CULL_M = 45;

const CropMesh = memo(({ plot, lib }: { plot: CropPlotRecord; lib: CropBedLibrary }) => {
  const foliageRef = useRef<THREE.Group>(null);
  const lastCheckAtRef = useRef(0);
  const [view, setView] = useState(() => evaluateCropStage(plot, Date.now()));
  const geo = lib.stageGeo(plot.cropType, view.stage);
  const y = heightAt(plot.x, plot.z);
  const phase = plot.x * 1.3 + plot.z * 0.9;

  useFrame(({ clock, camera }) => {
    const nowMs = Date.now();
    if (nowMs - lastCheckAtRef.current >= 500) {
      lastCheckAtRef.current = nowMs;
      const next = evaluateCropStage(plot, nowMs);
      if (next.stage !== view.stage || next.isWatered !== view.isWatered || next.isRipe !== view.isRipe) setView(next);
    }
    const f = foliageRef.current;
    if (!f || Math.hypot(plot.x - camera.position.x, plot.z - camera.position.z) > CROP_DETAIL_CULL_M) return;
    const t = clock.elapsedTime;
    const amp = view.stage === 3 ? 0.075 : view.stage === 2 ? 0.045 : view.stage === 1 ? 0.025 : 0;
    f.rotation.z = Math.sin(t * 1.85 + phase) * amp;
    f.rotation.x = Math.cos(t * 1.35 + phase * 0.7) * amp * 0.55;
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
      {crops.map((plot) => <CropMesh key={plot.id} plot={plot} lib={lib} />)}
    </group>
  );
};
