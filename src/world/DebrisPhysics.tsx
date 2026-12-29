import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { floorAt } from './blockWalls';

/**
 * Purely local client-side rigid-body debris physics (zero network bytes!).
 * Spawns tumbling colored geometric shards that bounce off the live voxel floor
 * whenever a player mines a block or an unsupported structure collapses.
 */

interface Shard {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  scale: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

const MAX_SHARDS = 96;
const GRAVITY = 20;
const shards: Shard[] = [];
const dummy = new THREE.Object3D();

export const spawnBlockDebris = (worldX: number, worldY: number, worldZ: number, colorHex: string, count = 6): void => {
  const baseColor = new THREE.Color(colorHex);
  for (let i = 0; i < count; i += 1) {
    if (shards.length >= MAX_SHARDS) shards.shift();
    const angle = Math.random() * Math.PI * 2;
    const speed = 1.2 + Math.random() * 2.6;
    shards.push({
      pos: new THREE.Vector3(
        worldX + (Math.random() - 0.5) * 0.5,
        worldY + (Math.random() - 0.5) * 0.4,
        worldZ + (Math.random() - 0.5) * 0.5,
      ),
      vel: new THREE.Vector3(Math.cos(angle) * speed, 2.2 + Math.random() * 3.0, Math.sin(angle) * speed),
      rot: new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3),
      spin: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9),
      scale: 0.14 + Math.random() * 0.1,
      life: 0,
      maxLife: 1.0 + Math.random() * 0.5,
      color: baseColor.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.08),
    });
  }
};

export const stepDebris = (dt: number): number => {
  for (let i = shards.length - 1; i >= 0; i -= 1) {
    const s = shards[i]!;
    s.life += dt;
    if (s.life >= s.maxLife) {
      shards.splice(i, 1);
      continue;
    }
    s.vel.y -= GRAVITY * dt;
    s.pos.addScaledVector(s.vel, dt);
    const groundY = floorAt(s.pos.x, s.pos.z, s.pos.y + 0.1) + s.scale * 0.5;
    if (s.pos.y < groundY) {
      s.pos.y = groundY;
      s.vel.y = Math.abs(s.vel.y) * 0.42;
      s.vel.x *= 0.72;
      s.vel.z *= 0.72;
      s.spin.multiplyScalar(0.75);
    }
    s.rot.x += s.spin.x * dt;
    s.rot.y += s.spin.y * dt;
    s.rot.z += s.spin.z * dt;
  }
  return shards.length;
};

export const DebrisPhysicsLayer = () => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  useEffect(() => () => geo.dispose(), [geo]);

  useFrame((_, rawDt) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const count = stepDebris(Math.min(rawDt, 0.05));
    mesh.count = count;
    for (let i = 0; i < count; i += 1) {
      const s = shards[i]!;
      const fade = 1 - Math.max(0, (s.life / s.maxLife - 0.65) / 0.35);
      dummy.position.copy(s.pos);
      dummy.rotation.copy(s.rot);
      dummy.scale.setScalar(s.scale * fade);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, s.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[geo, undefined, MAX_SHARDS]} frustumCulled={false} castShadow>
      <meshStandardMaterial roughness={0.85} metalness={0.05} />
    </instancedMesh>
  );
};
