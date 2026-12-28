import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RIPPLE_LIFETIME_MS, ripples } from '../state/ripples';
import { heightAt } from './relief';

const POOL = 4;
const MAX_RADIUS = 34;
const RIPPLE_Y = 0.16;
const PALE = '#ffe9ac';
const GOLD = '#ffc53d';

/** 记忆重现光波：淡金色圆环从旅人脚下向外扩散并消散；考古捷报与竣工用加粗的金色 */
export const MemoryRipple = () => {
  const group = useRef<THREE.Group>(null);
  const { ring, bold, materials } = useMemo(() => ({
    ring: new THREE.RingGeometry(0.82, 1, 72).rotateX(-Math.PI / 2),
    bold: new THREE.RingGeometry(0.62, 1, 72).rotateX(-Math.PI / 2),
    materials: Array.from({ length: POOL }, () => new THREE.MeshBasicMaterial({
      color: PALE, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
    })),
  }), []);
  useEffect(() => () => {
    ring.dispose();
    bold.dispose();
    materials.forEach((m) => m.dispose());
  }, [ring, bold, materials]);

  useFrame(() => {
    const now = Date.now();
    group.current?.children.forEach((child, i) => {
      const mesh = child as THREE.Mesh;
      const ripple = ripples.list[i];
      const life = ripple ? (now - ripple.at) / RIPPLE_LIFETIME_MS : 1;
      mesh.visible = !!ripple && life < 1;
      if (!ripple || !mesh.visible) return;
      const radius = 1 + (1 - (1 - life) ** 2.4) * MAX_RADIUS;
      mesh.position.set(ripple.x, RIPPLE_Y + heightAt(ripple.x, ripple.z), ripple.z);
      mesh.scale.setScalar(radius);
      mesh.geometry = ripple.isGolden ? bold : ring;
      materials[i]!.color.set(ripple.isGolden ? GOLD : PALE);
      materials[i]!.opacity = (ripple.isGolden ? 0.95 : 0.75) * (1 - life);
    });
  });
  return (
    <group ref={group}>
      {materials.map((material, i) => <mesh key={i} geometry={ring} material={material} visible={false} renderOrder={2} />)}
    </group>
  );
};
