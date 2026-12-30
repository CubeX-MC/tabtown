import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { bell } from '../state/fx';
import { cylinder, lathe, mergeParts, speck } from './geometry';
import { LANDMARKS } from './layout';

const RING_MS = 5_000;
const WAVES = 3;
const WAVE_REACH = 46;

/** Graceful curved bronze bell silhouette (LatheGeometry, hanging from local y=0). */
const BELL_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.14, -0.14],
  [0.24, -0.22],
  [0.32, -0.34],
  [0.36, -0.52],
  [0.41, -0.74],
  [0.52, -0.94],
  [0.68, -1.1],
  [0.72, -1.16],
  [0.62, -1.18],
  [0.44, -0.92],
  [0.32, -0.56],
];

export const buildBronzeBellGeo = (): THREE.BufferGeometry =>
  mergeParts([
    // Hanging crown yoke
    cylinder(0.16, 0.22, 0.16, 8, '#7a5232', { at: [0, -0.06, 0] }),
    // True curved LatheGeometry bronze bell body
    lathe(BELL_PROFILE, 12, '#d39f42', { at: [0, 0, 0] }),
    // Decorative waist band & gleaming lip rim
    cylinder(0.415, 0.43, 0.065, 12, '#8c5d26', { at: [0, -0.68, 0] }),
    cylinder(0.71, 0.74, 0.075, 12, '#f0c86d', { at: [0, -1.13, 0] }),
    // Clapper ball hanging inside
    cylinder(0.032, 0.032, 0.42, 6, '#5c3c24', { at: [0, -1.02, 0] }),
    speck(0.135, '#5c3c24', { at: [0, -1.25, 0] }),
  ]);

/** 钟体随敲击摆动，并荡出覆盖整个广场的金色声波 */
export const ResonanceBell = ({ x = LANDMARKS.bell.x, z = LANDMARKS.bell.z }: { x?: number; z?: number } = {}) => {
  const body = useRef<THREE.Mesh>(null);
  const waves = useRef<THREE.Group>(null);
  const parts = useMemo(() => ({
    bell: buildBronzeBellGeo(),
    bronzeMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 }),
    wave: new THREE.RingGeometry(0.94, 1, 80).rotateX(-Math.PI / 2),
    materials: Array.from({ length: WAVES }, () => new THREE.MeshBasicMaterial({ color: '#ffd46b', transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })),
  }), []);
  useEffect(() => () => {
    parts.bell.dispose();
    parts.bronzeMat.dispose();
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
      <mesh ref={body} geometry={parts.bell} material={parts.bronzeMat} position={[0, 3.42, 0]} castShadow />
      <group ref={waves} position={[0, 0.2, 0]}>
        {parts.materials.map((m, i) => <mesh key={i} geometry={parts.wave} material={m} visible={false} />)}
      </group>
    </group>
  );
};
