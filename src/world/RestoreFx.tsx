import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RESTORE_FX_MS, restorations } from '../state/fx';
import { heightAt } from './relief';

const POOL = 8;
const SPARKS = 28;
const START_RADIUS = 2.4;
const TOP_Y = 3.4;

/** 铭记的复原动画：光点沿螺旋向上收束，汇成一点 */
export const RestoreFx = () => {
  const group = useRef<THREE.Group>(null);
  const { geometry, materials } = useMemo(() => {
    const points = Array.from({ length: SPARKS }, (_, i) => {
      const angle = i * 2.399;
      return [Math.cos(angle), i / SPARKS, Math.sin(angle)];
    }).flat();
    return {
      geometry: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)),
      materials: Array.from({ length: POOL }, () => new THREE.PointsMaterial({ color: '#ffe2a0', size: 0.2, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending })),
    };
  }, []);
  useEffect(() => () => {
    geometry.dispose();
    materials.forEach((m) => m.dispose());
  }, [geometry, materials]);
  useFrame(() => {
    const now = Date.now();
    group.current?.children.forEach((points, i) => {
      const fx = restorations.list[i];
      const life = fx ? (now - fx.at) / RESTORE_FX_MS : 1;
      points.visible = !!fx && life < 1;
      if (!fx || !points.visible) return;
      const radius = START_RADIUS * (1 - life) ** 1.4 + 0.05;
      points.position.set(fx.x, life * TOP_Y * 0.6 + heightAt(fx.x, fx.z), fx.z);
      points.scale.set(radius, TOP_Y * (1 - life * 0.8), radius);
      points.rotation.y = life * 5;
      materials[i]!.opacity = Math.min(1, (1 - life) * 2);
    });
  });
  return (
    <group ref={group}>
      {materials.map((material, i) => <points key={i} geometry={geometry} material={material} visible={false} frustumCulled={false} />)}
    </group>
  );
};
