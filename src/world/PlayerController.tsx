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
import { heightAt } from './relief';

const MARKER_MS = 500;
/** 重建画布（换画质）时保留视角 */
const rig: Rig = { yaw: Math.PI / 4, pitch: 0.60, dist: 31 };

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
  const observerPos = useRef(new THREE.Vector3(town.self.pos.x, 22, town.self.pos.z + 24));
  const wasObserver = useRef(false);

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
    const { isFirstPerson, isLocked, isBuilding, viewMode } = useTownStore.getState();
    const { body, self } = town;
    const { yaw } = rig;
    const { right = 0, forward = 0, isRunning = false } = keyboard.current?.read() ?? {};
    if (viewMode === 'observer') {
      if (!wasObserver.current) {
        wasObserver.current = true;
        // 沿当前视线后退抬高，保证切入上帝观测时广场仍居于画面中央
        observerPos.current.set(
          self.pos.x + Math.sin(yaw) * 26,
          Math.max(20, camera.position.y + 8),
          self.pos.z + Math.cos(yaw) * 26,
        );
      }
      const speed = (isRunning ? 36 : 18) * Math.min(dt, 0.1);
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      observerPos.current.x += (fwdX * forward + rightX * right) * speed;
      observerPos.current.z += (fwdZ * forward + rightZ * right) * speed;
      observerPos.current.y = THREE.MathUtils.clamp(
        observerPos.current.y + (body.controls.isGliding ? 1 : body.controls.isCrouching ? -1 : 0) * speed,
        6,
        90,
      );
      town.input.x = 0;
      town.input.z = 0;
      town.tick(dt);
      const flat = Math.cos(rig.pitch);
      const rise = Math.sin(rig.pitch);
      camera.position.copy(observerPos.current);
      camera.lookAt(
        observerPos.current.x + fwdX * flat * 20,
        observerPos.current.y - Math.max(0.25, Math.abs(rise)) * 20,
        observerPos.current.z + fwdZ * flat * 20,
      );
      if (isLocked) picker.current?.aimCenter();
      if (marker.current) marker.current.visible = false;
      return;
    }
    if (viewMode === 'iso25d') {
      // 2.5D 等距箱庭视角：窄 FOV 消除透视畸变，柔和跟拍角色，支持滚轮缩放与拖动微调角度
      const isoYaw = rig.yaw;
      const isoPitch = THREE.MathUtils.clamp(rig.pitch, 0.48, 0.88);
      const isoDist = THREE.MathUtils.clamp(rig.dist, 16, 52);
      rig.pitch = isoPitch;
      rig.dist = isoDist;
      town.input.x = right * Math.cos(isoYaw) - forward * Math.sin(isoYaw);
      town.input.z = -right * Math.sin(isoYaw) - forward * Math.cos(isoYaw);
      body.controls.isRunning = isRunning;
      body.controls.facing = null;
      town.tick(dt);
      const targetX = self.pos.x;
      const targetY = self.pos.y + heightAt(self.pos.x, self.pos.z) + 1.1;
      const targetZ = self.pos.z;
      const [sin, cos] = [Math.sin(isoYaw), Math.cos(isoYaw)];
      const [flat, rise] = [Math.cos(isoPitch), Math.sin(isoPitch)];
      const wantX = targetX + sin * flat * isoDist;
      const wantY = targetY + rise * isoDist;
      const wantZ = targetZ + cos * flat * isoDist;
      const ease = 1 - Math.exp(-Math.min(dt, 0.1) * 7.5);
      camera.position.lerp(observerPos.current.set(wantX, wantY, wantZ), ease);
      if (Math.abs(camera.fov - 24) > 0.05) {
        camera.fov += (24 - camera.fov) * ease;
        camera.updateProjectionMatrix();
      }
      camera.lookAt(targetX, targetY, targetZ);
      if (marker.current) marker.current.visible = performance.now() < markerUntil.current;
      wasObserver.current = false;
      return;
    }
    wasObserver.current = false;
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
