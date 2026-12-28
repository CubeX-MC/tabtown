import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { patchTown, useTownStore } from '../state/useTownStore';
import { clampPitch, createCameraRig, DIST_MAX, DIST_MIN, facingOf, type Rig } from './controls/cameraRig';
import { attachFreePointer } from './controls/freePointer';
import { attachKeyboard } from './controls/keyboard';
import { attachLockedMouse } from './controls/lockedMouse';
import { createPicker, type Picker } from './controls/picker';

const MARKER_MS = 500;
/** 重建画布（换画质）时保留视角 */
const rig: Rig = { yaw: 0, pitch: 0.34, dist: 11 };

/** 滚轮拉到最近就进入第一人称，往外一滚又回到第三人称 */
const zoom = (factor: number) => {
  const { isFirstPerson } = useTownStore.getState();
  if (isFirstPerson) {
    if (factor > 1) patchTown({ isFirstPerson: false });
    return;
  }
  const next = rig.dist * factor;
  if (next < DIST_MIN && factor < 1) patchTown({ isFirstPerson: true });
  rig.dist = THREE.MathUtils.clamp(next, DIST_MIN, DIST_MAX);
};

export const PlayerController = () => {
  const town = useTown();
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const canvas = useThree((s) => s.gl.domElement);
  const { update: moveCamera, jolt } = useMemo(() => createCameraRig(town.self), [town]);
  const keyboard = useRef<ReturnType<typeof attachKeyboard> | null>(null);
  const picker = useRef<Picker | null>(null);
  const marker = useRef<THREE.Mesh>(null);
  const markerUntil = useRef(0);
  const wasAirborne = useRef(false);
  const hearts = useRef(town.self.hearts);

  useEffect(() => {
    const keys = attachKeyboard(town);
    keyboard.current = keys;
    return keys.detach;
  }, [town]);

  useEffect(() => {
    const pick = createPicker(canvas, camera, town);
    const mouse = attachLockedMouse({ canvas, town, rig, picker: pick, zoom });
    picker.current = pick;
    const onWalk = (ground: THREE.Vector3) => {
      marker.current?.position.set(ground.x, ground.y + 0.12, ground.z);
      markerUntil.current = performance.now() + MARKER_MS;
    };
    const detach = attachFreePointer({ canvas, town, rig, picker: pick, mouse, zoom, onWalk });
    // 切回第三人称时，俯仰角收回到它允许的范围
    const unsubscribe = useTownStore.subscribe((s, before) => {
      if (s.isFirstPerson !== before.isFirstPerson) rig.pitch = clampPitch(rig.pitch, s);
    });
    return () => {
      detach();
      mouse.detach();
      unsubscribe();
    };
  }, [camera, canvas, town]);

  useFrame((_, dt) => {
    const { isFirstPerson, isLocked, isBuilding } = useTownStore.getState();
    const { body, self } = town;
    const { yaw } = rig;
    const { right = 0, forward = 0, isRunning = false } = keyboard.current?.read() ?? {};
    town.input.x = right * Math.cos(yaw) - forward * Math.sin(yaw);
    town.input.z = -right * Math.sin(yaw) - forward * Math.cos(yaw);
    body.controls.isRunning = isRunning;
    body.controls.facing = isFirstPerson || (isLocked && (isBuilding || self.hearts !== null)) ? facingOf(yaw) : null;
    town.tick(dt);
    if (wasAirborne.current !== body.isAirborne()) {
      wasAirborne.current = !wasAirborne.current;
      playEffect(wasAirborne.current ? 'jump' : 'land');
      if (!wasAirborne.current) jolt.land(body.landingSpeed());
    }
    if ((self.hearts ?? 0) < (hearts.current ?? 0) && self.hearts !== null) jolt.hit(self.hearts === 0 ? 1 : 0.6);
    hearts.current = self.hearts;
    moveCamera(camera, rig, { isFirstPerson, isLocked }, dt, !wasAirborne.current);
    if (isLocked) picker.current?.aimCenter();
    if (marker.current) marker.current.visible = performance.now() < markerUntil.current;
  });

  return (
    <mesh ref={marker} rotation-x={-Math.PI / 2} visible={false}>
      <ringGeometry args={[0.3, 0.42, 20]} />
      <meshBasicMaterial color="#fffaf0" transparent opacity={0.85} toneMapped={false} />
    </mesh>
  );
};
