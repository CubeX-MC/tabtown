import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { isAnimalAdult, yieldReady, type AnimalRecord } from '../../packages/core/src/protocol/ecology';
import { useTownStore } from '../state/useTownStore';
import { createAnimalModelLibrary, type AnimalModelLibrary } from './animalModels';
import { poseOf, stepPose, syncSeedPoses } from './ecologyRuntime';
import { heightAt } from './relief';

const SHARED_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
const ANIMAL_DETAIL_CULL_M = 45;

const AnimalMesh = memo(({ animal, lib }: { animal: AnimalRecord; lib: AnimalModelLibrary }) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const tailRef = useRef<THREE.Group>(null);
  const earLRef = useRef<THREE.Group>(null);
  const earRRef = useRef<THREE.Group>(null);
  const legRefs = useRef<(THREE.Group | null)[]>([]);
  const prevXRef = useRef<number | null>(null);
  const prevZRef = useRef<number | null>(null);
  const phaseRef = useRef(Math.abs(animal.homeX * 3.1 + animal.homeZ * 1.7));
  const lastCheckAtRef = useRef(0);

  const [flags, setFlags] = useState(() => {
    const now = Date.now();
    return {
      isAdult: isAnimalAdult(animal, now),
      love: (animal.loveUntil ?? 0) > now,
      ready: yieldReady(animal, now),
    };
  });

  const model = lib.get(animal.species, animal.woolReady !== false);
  const { anchors } = model;

  useFrame(({ clock, camera }, dt) => {
    const clampedDt = Math.min(dt, 0.08);
    const pose = stepPose(animal.id, clampedDt, animal.species === 'rabbit' ? 1.85 : 1.25) ?? poseOf(animal);
    const root = rootRef.current;
    if (!root) return;

    const nowMs = Date.now();
    if (nowMs - lastCheckAtRef.current >= 1_000) {
      lastCheckAtRef.current = nowMs;
      const nextAdult = isAnimalAdult(animal, nowMs);
      const nextLove = (animal.loveUntil ?? 0) > nowMs;
      const nextReady = yieldReady(animal, nowMs);
      if (nextAdult !== flags.isAdult || nextLove !== flags.love || nextReady !== flags.ready) {
        setFlags({ isAdult: nextAdult, love: nextLove, ready: nextReady });
      }
    }

    const prevX = prevXRef.current;
    const prevZ = prevZRef.current;
    const speed = prevX !== null && prevZ !== null ? Math.hypot(pose.x - prevX, pose.z - prevZ) / Math.max(0.008, clampedDt) : 0;
    prevXRef.current = pose.x;
    prevZRef.current = pose.z;

    if (Math.hypot(pose.x - camera.position.x, pose.z - camera.position.z) > ANIMAL_DETAIL_CULL_M) {
      root.position.set(pose.x, heightAt(pose.x, pose.z), pose.z);
      return;
    }

    const isMoving = speed > 0.06;
    const adult = flags.isAdult;
    const bScale = adult ? 1 : anchors.babyBodyScale;
    const hScale = adult ? 1 : anchors.babyHeadScale;
    const lScale = adult ? 1 : anchors.babyLegScale;
    const tScale = adult ? 1 : anchors.babyTailScale;
    const gaitMult = adult ? 1 : 1.45;
    const rate = animal.species === 'rabbit' ? 9.5 : animal.species === 'chicken' ? 11.5 : 8.2;
    if (isMoving) phaseRef.current += clampedDt * rate * gaitMult;
    const p = phaseRef.current;
    const t = clock.elapsedTime + Math.abs(animal.homeX * 1.3 + animal.homeZ * 0.7);

    const groundY = heightAt(pose.x, pose.z);
    let hopY = 0;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let headPitch = 0;
    let headYaw = 0;
    let tailWag = 0;

    if (animal.species === 'chicken') {
      if (isMoving) {
        hopY = Math.abs(Math.sin(p)) * 0.045 * bScale;
        bodyRoll = Math.sin(p) * 0.08;
        headPitch = Math.sin(p * 2) * 0.16;
      } else {
        // Charming double-peck idle burst
        const burst = Math.sin(t * 1.35);
        headPitch = burst > 0.45 ? Math.max(0, Math.sin(t * 9.5)) * 0.72 : Math.sin(t * 1.8) * 0.04;
        headYaw = Math.sin(t * 0.9) * 0.14;
      }
      tailWag = Math.sin(isMoving ? p * 1.5 : t * 2.2) * 0.12;
      legRefs.current.forEach((leg, i) => {
        if (!leg) return;
        leg.rotation.x = isMoving ? Math.sin(p + i * Math.PI) * 0.65 : 0;
      });
    } else if (animal.species === 'sheep') {
      if (isMoving) {
        hopY = Math.abs(Math.sin(p)) * 0.032 * bScale;
        bodyRoll = Math.sin(p) * 0.045;
        headPitch = Math.sin(p * 1.5) * 0.08;
      } else {
        // Calm grazing head-down sway
        const graze = Math.sin(t * 0.85) > 0.15;
        headPitch = graze ? 0.56 + Math.sin(t * 3.1) * 0.08 : Math.sin(t * 1.4) * 0.05;
        headYaw = graze ? Math.sin(t * 1.7) * 0.18 : 0;
      }
      tailWag = Math.sin(isMoving ? p * 2 : t * 2.8) * 0.18;
      legRefs.current.forEach((leg, i) => {
        if (!leg) return;
        const diag = i === 0 || i === 3 ? 0 : Math.PI;
        leg.rotation.x = isMoving ? Math.sin(p + diag) * 0.52 : 0;
      });
    } else if (animal.species === 'rabbit') {
      if (isMoving) {
        const hopPhase = Math.sin(p * 0.72);
        hopY = Math.max(0, hopPhase) * 0.17 * bScale;
        bodyPitch = -hopPhase * 0.28;
        headPitch = hopPhase * 0.14;
        legRefs.current.forEach((leg, i) => {
          if (!leg) return;
          leg.rotation.x = i < 2 ? -hopPhase * 0.65 : hopPhase * 0.72;
        });
      } else {
        bodyPitch = 0;
        headPitch = Math.sin(t * 1.6) * 0.06;
        legRefs.current.forEach((leg) => {
          if (leg) leg.rotation.x = 0;
        });
      }
      const twitchL = Math.sin(t * 4.2) > 0.82 ? Math.sin(t * 28) * 0.22 : 0;
      const twitchR = Math.sin(t * 3.4 + 1.5) > 0.85 ? Math.sin(t * 24) * 0.22 : 0;
      if (earLRef.current) earLRef.current.rotation.x = (isMoving ? -0.25 : 0) + twitchL;
      if (earRRef.current) earRRef.current.rotation.x = (isMoving ? -0.25 : 0) + twitchR;
    } else {
      // Boar: heavy energetic trot + territorial snout-snort bob
      if (isMoving) {
        hopY = Math.abs(Math.sin(p)) * 0.042 * bScale;
        bodyPitch = Math.sin(p * 2) * 0.04;
        bodyRoll = Math.sin(p) * 0.06;
        headPitch = Math.sin(p * 2) * 0.12;
      } else {
        const snort = Math.sin(t * 1.9) > 0.55;
        headPitch = snort ? -0.22 * Math.abs(Math.sin(t * 12)) + 0.15 : 0.12 + Math.sin(t * 2.1) * 0.05;
        headYaw = snort ? Math.sin(t * 6) * 0.08 : 0;
      }
      tailWag = Math.sin(isMoving ? p * 2.2 : t * 3.4) * 0.28;
      legRefs.current.forEach((leg, i) => {
        if (!leg) return;
        const diag = i === 0 || i === 3 ? 0 : Math.PI;
        leg.rotation.x = isMoving ? Math.sin(p + diag) * 0.62 : 0;
      });
    }

    const dx = pose.tx - pose.x;
    const dz = pose.tz - pose.z;
    if (Math.hypot(dx, dz) > 0.05) root.rotation.y = Math.atan2(dx, dz);
    // Keep baby feet firmly grounded by offsetting root Y slightly for shorter legs
    const legDrop = adult ? 0 : (1 - lScale) * anchors.legPositions[0]![1];
    root.position.set(pose.x, groundY + hopY - legDrop * 0.25, pose.z);

    if (bodyRef.current) {
      bodyRef.current.scale.setScalar(bScale);
      bodyRef.current.rotation.set(bodyPitch, 0, bodyRoll);
    }
    if (headRef.current) {
      headRef.current.scale.setScalar(hScale);
      headRef.current.position.set(
        anchors.headPos[0] * bScale,
        anchors.headPos[1] * bScale,
        anchors.headPos[2] * bScale,
      );
      headRef.current.rotation.set(headPitch, headYaw, 0);
    }
    if (tailRef.current) {
      tailRef.current.scale.setScalar(tScale);
      tailRef.current.position.set(
        anchors.tailPos[0] * bScale,
        anchors.tailPos[1] * bScale,
        anchors.tailPos[2] * bScale,
      );
      tailRef.current.rotation.set(0, tailWag, 0);
    }
    legRefs.current.forEach((leg, i) => {
      const lp = anchors.legPositions[i];
      if (!leg || !lp) return;
      leg.scale.setScalar(lScale);
      leg.position.set(lp[0] * bScale, lp[1] * bScale, lp[2] * bScale);
    });
  });

  const { isAdult, love, ready } = flags;
  const bodyScale = isAdult ? 1 : anchors.babyBodyScale;
  const headScale = isAdult ? 1 : anchors.babyHeadScale;
  const legScale = isAdult ? 1 : anchors.babyLegScale;
  const tailScale = isAdult ? 1 : anchors.babyTailScale;

  return (
    <group ref={rootRef} name={`animal:${animal.species}:${animal.id}`}>
      <group ref={bodyRef} scale={bodyScale}>
        <mesh geometry={model.body} material={SHARED_MAT} castShadow receiveShadow dispose={null} />
      </group>
      <group
        ref={headRef}
        scale={headScale}
        position={[anchors.headPos[0] * bodyScale, anchors.headPos[1] * bodyScale, anchors.headPos[2] * bodyScale]}
      >
        <mesh geometry={model.head} material={SHARED_MAT} castShadow receiveShadow dispose={null} />
        {anchors.hasEarPivots && model.earL && model.earR && anchors.earPositions && (
          <>
            <group ref={earLRef} position={[anchors.earPositions[0][0], anchors.earPositions[0][1], anchors.earPositions[0][2]]}>
              <mesh geometry={model.earL} material={SHARED_MAT} dispose={null} />
            </group>
            <group ref={earRRef} position={[anchors.earPositions[1][0], anchors.earPositions[1][1], anchors.earPositions[1][2]]}>
              <mesh geometry={model.earR} material={SHARED_MAT} dispose={null} />
            </group>
          </>
        )}
      </group>
      <group
        ref={tailRef}
        scale={tailScale}
        position={[anchors.tailPos[0] * bodyScale, anchors.tailPos[1] * bodyScale, anchors.tailPos[2] * bodyScale]}
      >
        <mesh geometry={model.tail} material={SHARED_MAT} dispose={null} />
      </group>
      {model.legs.map((legGeo, i) => {
        const lp = anchors.legPositions[i]!;
        return (
          <group
            key={i}
            ref={(g) => { legRefs.current[i] = g; }}
            scale={legScale}
            position={[lp[0] * bodyScale, lp[1] * bodyScale, lp[2] * bodyScale]}
          >
            <mesh geometry={legGeo} material={SHARED_MAT} castShadow receiveShadow dispose={null} />
          </group>
        );
      })}
      {love && [0, 1, 2].map((i) => (
        <mesh key={i} position={[(i - 1) * 0.08, 0.72 * bodyScale + i * 0.08, 0]}>
          <octahedronGeometry args={[0.048, 0]} />
          <meshStandardMaterial color="#f08aaa" emissive="#f08aaa" emissiveIntensity={0.25} roughness={0.6} />
        </mesh>
      ))}
      {ready && animal.species === 'chicken' && (
        <mesh position={anchors.readyPos}>
          <sphereGeometry args={[0.06, 8, 6]} />
          <meshStandardMaterial color="#f7f1e4" roughness={0.65} />
        </mesh>
      )}
      {ready && animal.species === 'sheep' && animal.woolReady !== false && (
        <mesh position={[anchors.readyPos[0], anchors.readyPos[1] * bodyScale, anchors.readyPos[2]]}>
          <icosahedronGeometry args={[0.095, 0]} />
          <meshStandardMaterial color="#ffffff" roughness={0.9} />
        </mesh>
      )}
    </group>
  );
});
AnimalMesh.displayName = 'AnimalMesh';

export const AnimalsLayer = () => {
  const animals = useTownStore((s) => s.animals).filter((a) => a.alive);
  const lib = useMemo(() => createAnimalModelLibrary(), []);
  useEffect(() => () => lib.dispose(), [lib]);
  syncSeedPoses(animals);
  return (
    <group name="animals-layer">
      {animals.map((animal) => <AnimalMesh key={animal.id} animal={animal} lib={lib} />)}
    </group>
  );
};
