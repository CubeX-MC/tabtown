import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { CROP_CONFIGS, evaluateCropStage, type CropPlotRecord } from '../../packages/core/src/protocol/farming';
import { useTownStore } from '../state/useTownStore';
import { blob, box, cone, cylinder, mergeParts, speck } from './geometry';
import { heightAt } from './relief';

const soilGeo = box(0.92, 0.08, 0.92, '#6b4a32', { at: [0, 0.04, 0] });
const wetSoilGeo = box(0.92, 0.08, 0.92, '#4a3424', { at: [0, 0.04, 0] });

const cropGeo = (plot: CropPlotRecord, stage: 0 | 1 | 2 | 3): THREE.BufferGeometry => {
  if (stage === 0) {
    return mergeParts([
      blob(0.08, '#8a6a48', { at: [-0.16, 0.1, -0.1] }),
      blob(0.07, '#7a5a3c', { at: [0.14, 0.09, 0.08] }),
      speck(0.035, '#d8c08a', { at: [0.02, 0.12, -0.04] }),
    ]);
  }
  if (plot.cropType === 'wheat') {
    if (stage === 1) return mergeParts([cone(0.05, 0.22, 5, '#7dbe62', { at: [0, 0.18, 0] }), cone(0.04, 0.18, 5, '#8fd070', { at: [0.12, 0.16, 0.06] })]);
    if (stage === 2) return mergeParts([cylinder(0.03, 0.035, 0.42, 5, '#6aaa4e', { at: [0, 0.28, 0] }), cylinder(0.025, 0.03, 0.38, 5, '#78b85a', { at: [0.12, 0.26, 0.08] }), blob(0.06, '#c6d978', { at: [0, 0.52, 0] })]);
    return mergeParts([
      cylinder(0.028, 0.032, 0.52, 5, '#c9a24a', { at: [0, 0.34, 0] }),
      cylinder(0.024, 0.028, 0.48, 5, '#d4b056', { at: [0.13, 0.32, 0.07] }),
      cone(0.07, 0.18, 5, '#e6c56e', { at: [0, 0.66, 0] }),
      cone(0.06, 0.16, 5, '#f0d48a', { at: [0.13, 0.62, 0.07] }),
    ]);
  }
  if (plot.cropType === 'herb') {
    if (stage === 1) return mergeParts([cone(0.06, 0.2, 5, '#6fbf78', { at: [0, 0.16, 0] })]);
    if (stage === 2) return mergeParts([blob(0.16, '#5aa86a', { at: [0, 0.22, 0] }), speck(0.05, '#c9b6e8', { at: [0.06, 0.34, 0.02] })]);
    return mergeParts([blob(0.2, '#7dcea0', { at: [0, 0.26, 0] }), blob(0.1, '#b7e0c4', { at: [0.08, 0.38, 0.04] }), speck(0.06, '#d8c8f4', { at: [-0.04, 0.4, -0.02] })]);
  }
  if (stage === 1) return mergeParts([blob(0.14, '#4f9a58', { at: [0, 0.18, 0] })]);
  if (stage === 2) return mergeParts([blob(0.22, '#3f8a4c', { at: [0, 0.26, 0] }), blob(0.12, '#4c9a56', { at: [0.12, 0.22, 0.08] })]);
  return mergeParts([
    blob(0.26, '#3d8648', { at: [0, 0.3, 0] }),
    speck(0.055, '#d23b4a', { at: [0.12, 0.34, 0.1] }),
    speck(0.05, '#e24b58', { at: [-0.1, 0.32, 0.08] }),
    speck(0.048, '#c43344', { at: [0.02, 0.42, -0.08] }),
  ]);
};

const CropMesh = ({ plot }: { plot: CropPlotRecord }) => {
  const group = useRef<THREE.Group>(null);
  const [view, setView] = useState(() => evaluateCropStage(plot, Date.now()));
  const geo = useMemo(() => cropGeo(plot, view.stage), [plot.cropType, view.stage, plot.id]);
  useEffect(() => () => geo.dispose(), [geo]);
  const y = heightAt(plot.x, plot.z);
  useFrame(({ clock }) => {
    const next = evaluateCropStage(plot, Date.now());
    if (next.stage !== view.stage || next.isWatered !== view.isWatered || next.isRipe !== view.isRipe) setView(next);
    if (!group.current) return;
    const sway = next.stage >= 2 ? Math.sin(clock.elapsedTime * 1.6 + plot.x) * 0.04 : 0;
    group.current.rotation.z = sway;
    if (next.isRipe) group.current.position.y = y + Math.sin(clock.elapsedTime * 2.2) * 0.015;
    else group.current.position.y = y;
  });
  return (
    <group ref={group} position={[plot.x, y, plot.z]}>
      <mesh geometry={view.isWatered ? wetSoilGeo : soilGeo} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {view.isWatered && (
        <mesh position={[0.18, 0.16, 0.12]}>
          <sphereGeometry args={[0.035, 6, 6]} />
          <meshStandardMaterial color="#8fd4f0" transparent opacity={0.7} />
        </mesh>
      )}
      {view.isRipe && (
        <mesh position={[0, 0.72, 0]}>
          <sphereGeometry args={[0.05, 6, 6]} />
          <meshStandardMaterial color={plot.cropType === 'berry' ? '#ff6a78' : '#ffe08a'} emissive={plot.cropType === 'herb' ? '#b9a0e8' : '#f0d070'} emissiveIntensity={0.45} />
        </mesh>
      )}
      <mesh position={[0, 0.01, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.5, 10]} />
        <meshBasicMaterial color={CROP_CONFIGS[plot.cropType].type === 'wheat' ? '#5a4030' : '#4a3828'} transparent opacity={0.0} />
      </mesh>
    </group>
  );
};

export const FarmingLayer = () => {
  const crops = useTownStore((s) => s.crops);
  return (
    <group>
      {crops.map((plot) => <CropMesh key={plot.id} plot={plot} />)}
    </group>
  );
};
