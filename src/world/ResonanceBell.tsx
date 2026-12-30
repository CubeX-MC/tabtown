import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { bell } from '../state/fx';
import { blob, cylinder, flatMaterial, mergeParts } from './geometry';
import { LANDMARKS } from './layout';

const RING_MS = 5_000;
const WAVES = 3;
const WAVE_REACH = 46;

/** 钟体随敲击摆动，并荡出覆盖整个广场的金色声波 */
export const ResonanceBell = ({ x = LANDMARKS.bell.x, z = LANDMARKS.bell.z }: { x?: number; z?: number } = {}) => {
  const body = useRef<THREE.Mesh>(null);
  const waves = useRef<THREE.Group>(null);
  const parts = useMemo(() => ({
    bell: mergeParts([
      cylinder(0.32, 0.42, 0.5, 10, '#d9a441', { at: [0, -0.45, 0] }),
      cylinder(0.42, 0.68, 0.45, 10, '#c98f30', { at: [0, -0.9, 0] }),
      cylinder(0.12, 0.32, 0.18, 8, '#c98f30', { at: [0, -0.12, 0] }),
      cylinder(0.44, 0.46, 0.07, 10, '#835124', { at: [0, -0.66, 0] }),
      cylinder(0.68, 0.72, 0.09, 10, '#f2c96f', { at: [0, -1.13, 0] }),
      cylinder(0.59, 0.59, 0.03, 10, '#644125', { at: [0, -1.18, 0] }),
      blob(0.14, '#6b4630', { at: [0, -1.25, 0] }),
    ]),
    wave: new THREE.RingGeometry(0.94, 1, 80).rotateX(-Math.PI / 2),
    materials: Array.from({ length: WAVES }, () => new THREE.MeshBasicMaterial({ color: '#ffd46b', transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
  }), []);
  useEffect(() => () => {
    parts.bell.dispose();
    parts.wave.dispose();
    parts.materials.forEach((m) => m.dispose());
  }, [parts]);
  useFrame(() => {
    const age = Date.now() - bell.rungAt;
    const life = age / RING_MS;
    if (body.current) body.current.rotation.x = life < 1 ? Math.sin(age / 190) * 0.55 * (1 - life) ** 1.5 : 0;
    waves.current?.children.forEach((mesh, i) => {
      const phase = life * 1.6 - i * 0.2;
      mesh.visible = phase > 0 && phase < 1;
      if (!mesh.visible) return;
      mesh.scale.setScalar(1 + phase * WAVE_REACH);
      parts.materials[i]!.opacity = 0.7 * (1 - phase);
    });
  });
  return (
    <group position={[x, 0, z]}>
      <mesh ref={body} geometry={parts.bell} material={flatMaterial} position={[0, 3.42, 0]} castShadow />
      <group ref={waves} position={[0, 0.2, 0]}>
        {parts.materials.map((m, i) => <mesh key={i} geometry={parts.wave} material={m} visible={false} />)}
      </group>
    </group>
  );
};
