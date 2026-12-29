import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { babyScaleAt, isAnimalAdult, yieldReady, type AnimalRecord } from '../../packages/core/src/protocol/ecology';
import { useTownStore } from '../state/useTownStore';
import { blob, box, cone, mergeParts } from './geometry';
import { heightAt } from './relief';
import { poseOf, stepPose, syncSeedPoses } from './ecologyRuntime';

const chickenBody = (baby: boolean) => mergeParts([
  blob(baby ? 0.16 : 0.22, '#f3ead2', { at: [0, 0.28, 0], scale: [1, 0.9, 1.15] }),
  blob(0.1, '#f7f1e4', { at: [0, 0.42, 0.16] }),
  cone(0.04, 0.1, 5, '#e8a03a', { at: [0, 0.4, 0.28], rot: [1.2, 0, 0] }),
  box(0.05, 0.08, 0.03, '#d4453a', { at: [0, 0.52, 0.14] }),
  box(0.03, 0.03, 0.03, '#2a2420', { at: [0.05, 0.44, 0.22] }),
]);
const sheepBody = (sheared: boolean, baby: boolean) => mergeParts([
  blob(baby ? 0.2 : 0.3, sheared ? '#e8d8c0' : '#f4f1ea', { at: [0, 0.38, 0], scale: sheared ? [1.05, 0.85, 1.2] : [1.2, 1.05, 1.35] }),
  blob(0.12, '#3a342e', { at: [0, 0.42, 0.28] }),
  box(0.05, 0.05, 0.04, '#2a2420', { at: [0.06, 0.44, 0.36] }),
]);
const rabbitBody = (baby: boolean) => mergeParts([
  blob(baby ? 0.14 : 0.18, '#c4a07a', { at: [0, 0.2, 0], scale: [1, 0.9, 1.2] }),
  blob(0.1, '#d2b08a', { at: [0, 0.3, 0.14] }),
  cone(0.035, 0.22, 5, '#c4a07a', { at: [-0.05, 0.48, 0.12], rot: [0.2, 0, -0.15] }),
  cone(0.035, 0.22, 5, '#c4a07a', { at: [0.05, 0.48, 0.12], rot: [0.2, 0, 0.15] }),
]);
const boarBody = (baby: boolean) => mergeParts([
  blob(baby ? 0.18 : 0.28, '#5a3a2a', { at: [0, 0.32, 0], scale: [1.05, 0.9, 1.35] }),
  blob(0.12, '#6a4a38', { at: [0, 0.34, 0.26] }),
  box(0.1, 0.07, 0.08, '#d8c8b0', { at: [0, 0.28, 0.38] }),
  cone(0.02, 0.08, 4, '#f4efe4', { at: [-0.05, 0.26, 0.42], rot: [1.2, 0, 0] }),
  cone(0.02, 0.08, 4, '#f4efe4', { at: [0.05, 0.26, 0.42], rot: [1.2, 0, 0] }),
]);

const bodyOf = (animal: AnimalRecord, now: number) => {
  const baby = !isAnimalAdult(animal, now);
  if (animal.species === 'chicken') return chickenBody(baby);
  if (animal.species === 'sheep') return sheepBody(animal.woolReady === false, baby);
  if (animal.species === 'rabbit') return rabbitBody(baby);
  return boarBody(baby);
};

const AnimalMesh = ({ animal }: { animal: AnimalRecord }) => {
  const root = useRef<THREE.Group>(null);
  const [now, setNow] = useState(() => Date.now());
  const isAdult = isAnimalAdult(animal, now);
  const geo = useMemo(() => bodyOf(animal, now), [animal.species, animal.woolReady, isAdult, animal.id]);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, []);
  const love = (animal.loveUntil ?? 0) > now;
  const ready = yieldReady(animal, now);
  useFrame(({ clock }, dt) => {
    const pose = stepPose(animal.id, Math.min(dt, 0.08), animal.species === 'rabbit' ? 1.8 : 1.25) ?? poseOf(animal);
    if (!root.current) return;
    const y = heightAt(pose.x, pose.z);
    const hop = animal.species === 'rabbit' ? Math.abs(Math.sin(clock.elapsedTime * 7 + animal.homeX)) * 0.12 : Math.sin(clock.elapsedTime * 6) * 0.02;
    const scale = babyScaleAt(animal, Date.now());
    root.current.position.set(pose.x, y + hop, pose.z);
    root.current.scale.setScalar(scale.body);
    const dx = pose.tx - pose.x;
    const dz = pose.tz - pose.z;
    if (Math.hypot(dx, dz) > 0.05) root.current.rotation.y = Math.atan2(dx, dz);
  });
  return (
    <group ref={root}>
      <mesh geometry={geo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} />
      </mesh>
      {love && [0, 1, 2].map((i) => (
        <mesh key={i} position={[(i - 1) * 0.08, 0.7 + i * 0.08, 0]}>
          <boxGeometry args={[0.07, 0.07, 0.07]} />
          <meshStandardMaterial color="#f08aaa" />
        </mesh>
      ))}
      {ready && animal.species === 'chicken' && (
        <mesh position={[0.22, 0.08, 0.1]}>
          <sphereGeometry args={[0.06, 8, 6]} />
          <meshStandardMaterial color="#f7f1e4" />
        </mesh>
      )}
      {ready && animal.species === 'sheep' && animal.woolReady !== false && (
        <mesh position={[0, 0.52, 0]}>
          <sphereGeometry args={[0.12, 8, 6]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
      )}
    </group>
  );
};

export const AnimalsLayer = () => {
  const animals = useTownStore((s) => s.animals).filter((a) => a.alive);
  syncSeedPoses(animals);
  return (
    <group>
      {animals.map((animal) => <AnimalMesh key={animal.id} animal={animal} />)}
    </group>
  );
};
