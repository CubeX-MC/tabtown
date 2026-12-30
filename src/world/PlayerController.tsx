import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { artifactTitle } from '../app/artifactCopy';
import { t } from '../i18n';
import { actors } from '../state/actors';
import { isMcCameraMode } from '../state/cameraMode';
import { useTownStore } from '../state/useTownStore';
import { CROP_CONFIGS, evaluateCropStage } from '../../packages/core/src/protocol/farming';
import { ANIMAL_SPECS, isFavoriteFood, yieldReady } from '../../packages/core/src/protocol/ecology';
import { heldItemIdOf } from '../../packages/core/src/protocol/items';
import { lang } from '../i18n';
import { clampPitch, createCameraRig, facingOf, THIRD_PERSON_DIST, type Rig, type SolidBox2D } from './controls/cameraRig';
import { attachFreePointer } from './controls/freePointer';
import { attachKeyboard } from './controls/keyboard';
import { attachLockedMouse } from './controls/lockedMouse';
import { createPicker, type Picker } from './controls/picker';
import { resolveCrosshairTarget, type CrosshairTarget } from './crosshairTarget';
import { pointer } from './pointer';
import { heightAt } from './relief';

const MARKER_MS = 500;
const ISO_DIST_MIN = 18;
const ISO_DIST_MAX = 48;
const OVERVIEW_Y_MIN = 12;
const OVERVIEW_Y_MAX = 82;

/** 重建画布（换画质）时保留视角 */
const rig: Rig = { yaw: Math.PI / 4, pitch: 0.6, dist: 31 };

const zoom = (factor: number) => {
  const { cameraMode } = useTownStore.getState();
  if (cameraMode === '2.5d') {
    rig.dist = THREE.MathUtils.clamp(rig.dist * factor, ISO_DIST_MIN, ISO_DIST_MAX);
    return;
  }
  if (cameraMode === 'overview') {
    rig.dist = THREE.MathUtils.clamp(rig.dist * factor, OVERVIEW_Y_MIN, OVERVIEW_Y_MAX);
  }
};

const formatCrosshairHint = (target: CrosshairTarget | null): string => {
  if (!target) return '';
  const st = useTownStore.getState();
  const inv = st.inventory;
  const held = inv.slots[inv.heldSlot];
  const heldId = heldItemIdOf(inv);
  switch (target.kind) {
    case 'artifact': {
      const a = target.artifact;
      if (a.station?.kind === 'gramophone' || a.catalogId === 'gramophone') {
        const loaded = a.station?.kind === 'gramophone' ? a.station.gramophone.disc : null;
        const heldDisc = held?.kind === 'item' && held.itemId === 'disc_relic' && held.relic?.kind === 'midi' ? held.relic : null;
        if (!loaded && heldDisc) return t('右键 放上唱片「{0}」 · 左键 敲击', heldDisc.title);
        if (loaded && heldDisc && heldDisc.id !== loaded.id) return t('右键 换上唱片「{0}」 · 左键 敲击', heldDisc.title);
        if (loaded) return t('右键 弹出唱片「{0}」 · 左键 敲击', loaded.title);
        return t('留声机 · 左键 敲击');
      }
      if (a.station?.kind === 'archive_desk' || a.catalogId === 'archive_desk') return t('右键 打开档案桌');
      if (a.station?.kind === 'lectern' || a.catalogId === 'lectern') return t('右键 打开讲台 · 左键 敲击');
      if (a.station?.kind === 'bookshelf' || a.catalogId === 'bookshelf') return t('右键 打开书架 · 左键 敲击');
      if (a.station?.kind === 'smelter' || a.catalogId === 'cooking_stove') return t('右键 打开炉灶 · 左键 敲击');
      if (a.station?.kind === 'workbench' || a.catalogId === 'craft_workbench') return t('右键 打开工作台 · 左键 敲击');
      if (a.relic) return t('右键 拾取「{0}」', a.relic.title);
      if (a.propKind === 'lamp' || a.catalogId === 'street_lamp') return t('右键 开关路灯 · 左键 敲击');
      if (a.propKind === 'fountain' || a.catalogId === 'fountain') return t('右键 向喷泉许愿');
      if (a.catalogId === 'upright_piano' || a.catalogId === 'piano') return t('右键 弹奏钢琴 · 左键 敲击');
      if (a.propKind === 'bench' || a.propKind === 'chair' || a.catalogId === 'bench' || a.catalogId === 'chair' || a.catalogId === 'stool') {
        return t('右键 坐下 · 左键 敲击');
      }
      return t('右键 查看「{0}」 · 左键 敲击', artifactTitle(a));
    }
    case 'crop': {
      const name = lang === 'en' ? CROP_CONFIGS[target.crop.cropType].labelEn : CROP_CONFIGS[target.crop.cropType].labelZh;
      return evaluateCropStage(target.crop, Date.now()).isRipe ? t('右键 收获{0}', name) : t('右键 浇水{0}', name);
    }
    case 'animal': {
      const name = lang === 'en' ? ANIMAL_SPECS[target.animal.species].labelEn : ANIMAL_SPECS[target.animal.species].labelZh;
      if (heldId && isFavoriteFood(target.animal.species, heldId)) return t('右键 喂食{0} · 左键 打猎', name);
      if (yieldReady(target.animal, Date.now())) return t('右键 收取 · 左键 打猎');
      return t('左键 打猎 {0}', name);
    }
    case 'actor':
      return target.isDowned ? t('右键 救助 {0}', target.actor.name) : t('右键 查看名片 · 左键 击打');
    case 'container':
      return t('右键 打开容器 · 左键 敲击');
    case 'ground_item':
      return t('右键 拾取');
    case 'node':
      return t('左键 采集');
  }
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
  const observerPos = useRef(new THREE.Vector3(town.self.pos.x, 28, town.self.pos.z + 28));
  const wasOverview = useRef(false);
  const isoGoal = useRef(new THREE.Vector3());
  const cachedBoxes = useRef<{ at: number; boxes: SolidBox2D[] }>({ at: 0, boxes: [] });
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const centerNdc = useMemo(() => new THREE.Vector2(0, 0), []);

  useEffect(() => {
    const keys = attachKeyboard(town, zoom);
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
    const onOverviewPan = (dx: number, dz: number) => {
      const { yaw } = rig;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      observerPos.current.x -= (rightX * dx + fwdX * -dz);
      observerPos.current.z -= (rightZ * dx + fwdZ * -dz);
    };
    const detach = attachFreePointer({ canvas, town, rig, picker: pick, mouse, zoom, onWalk, onOverviewPan });
    const unsubscribe = useTownStore.subscribe((s, before) => {
      if (s.cameraMode !== before.cameraMode) {
        if (s.cameraMode === '3d') {
          rig.dist = THIRD_PERSON_DIST;
          rig.pitch = clampPitch(0.24, { isFirstPerson: false, isLocked: s.isLocked });
        } else if (s.cameraMode === '1p') {
          rig.pitch = clampPitch(0.0, { isFirstPerson: true, isLocked: s.isLocked });
        } else if (s.cameraMode === '2.5d') {
          rig.dist = 31;
          rig.pitch = 0.6;
        } else if (s.cameraMode === 'overview') {
          rig.dist = 32;
          rig.pitch = 0.72;
        }
      }
    });
    return () => {
      detach();
      mouse.detach();
      unsubscribe();
    };
  }, [camera, canvas, town]);

  useFrame((_, dt) => {
    const { isLocked, isBuilding, cameraMode } = useTownStore.getState();
    const isFp = cameraMode === '1p';
    const isMc = isMcCameraMode(cameraMode);
    const { body, self } = town;
    const { yaw } = rig;
    const { right = 0, forward = 0, isRunning = false } = keyboard.current?.read() ?? {};

    if (cameraMode === 'overview') {
      if (!wasOverview.current) {
        wasOverview.current = true;
        observerPos.current.set(
          self.pos.x + Math.sin(yaw) * 28,
          Math.max(24, rig.dist * 0.85),
          self.pos.z + Math.cos(yaw) * 28,
        );
      }
      const speed = (isRunning ? 36 : 18) * Math.min(dt, 0.1);
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      observerPos.current.x += (fwdX * forward + rightX * right) * speed;
      observerPos.current.z += (fwdZ * forward + rightZ * right) * speed;
      const targetY = THREE.MathUtils.clamp(rig.dist * 0.85, OVERVIEW_Y_MIN, OVERVIEW_Y_MAX);
      observerPos.current.y += (targetY + (body.controls.isGliding ? 1 : body.controls.isCrouching ? -1 : 0) * speed - observerPos.current.y) * Math.min(1, dt * 8);
      town.input.x = 0;
      town.input.z = 0;
      town.tick(dt);
      const flat = Math.cos(rig.pitch);
      const rise = Math.sin(rig.pitch);
      camera.position.copy(observerPos.current);
      if (Math.abs(camera.fov - 50) > 0.05) {
        camera.fov += (50 - camera.fov) * (1 - Math.exp(-Math.min(dt, 0.1) * 8));
        camera.updateProjectionMatrix();
      }
      camera.lookAt(
        observerPos.current.x + fwdX * flat * 22,
        observerPos.current.y - Math.max(0.32, Math.abs(rise)) * 22,
        observerPos.current.z + fwdZ * flat * 22,
      );
      pointer.crosshair = null;
      pointer.crosshairHint = '';
      pointer.isInteractable = false;
      if (marker.current) marker.current.visible = false;
      return;
    }

    wasOverview.current = false;

    if (cameraMode === '2.5d') {
      const isoYaw = rig.yaw;
      const isoPitch = THREE.MathUtils.clamp(rig.pitch, 0.48, 0.88);
      const isoDist = THREE.MathUtils.clamp(rig.dist, ISO_DIST_MIN, ISO_DIST_MAX);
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
      const ease = 1 - Math.exp(-Math.min(dt, 0.1) * 7.5);
      camera.position.lerp(isoGoal.current.set(targetX + sin * flat * isoDist, targetY + rise * isoDist, targetZ + cos * flat * isoDist), ease);
      if (Math.abs(camera.fov - 24) > 0.05) {
        camera.fov += (24 - camera.fov) * ease;
        camera.updateProjectionMatrix();
      }
      camera.lookAt(targetX, targetY, targetZ);
      pointer.crosshair = null;
      pointer.crosshairHint = '';
      if (marker.current) marker.current.visible = performance.now() < markerUntil.current;
      return;
    }

    // MC Third-Person (`3d`) or First-Person (`1p`): WASD strictly relative to look yaw
    town.input.x = right * Math.cos(yaw) - forward * Math.sin(yaw);
    town.input.z = -right * Math.sin(yaw) - forward * Math.cos(yaw);
    body.controls.isRunning = isRunning;
    body.controls.facing = isFp || (isLocked && isBuilding) ? facingOf(yaw) : null;
    town.tick(dt);
    if (wasAirborne.current !== body.isAirborne()) {
      wasAirborne.current = !wasAirborne.current;
      playEffect(wasAirborne.current ? 'jump' : 'land');
      if (!wasAirborne.current) jolt.land(body.landingSpeed());
    }

    // Cache solid building OBBs briefly for smooth 3D camera wall-collision pull-in
    let obstacles: SolidBox2D[] = [];
    if (cameraMode === '3d') {
      rig.dist = THIRD_PERSON_DIST;
      const nowMs = performance.now();
      if (nowMs - cachedBoxes.current.at > 150) {
        const list: SolidBox2D[] = [];
        const artMap = new Map(useTownStore.getState().artifacts.map((a) => [a.artifactId, a]));
        for (const item of town.getColliders().items) {
          const art = artMap.get(item.artifactId);
          if (!art?.buildingKind) continue;
          if (item.collider.solid && item.collider.shape === 'obb') {
            list.push({
              x: item.x,
              z: item.z,
              hx: item.collider.halfW,
              hz: item.collider.halfD,
              rot: item.collider.rot,
              height: item.collider.height,
            });
          }
        }
        cachedBoxes.current = { at: nowMs, boxes: list };
      }
      obstacles = cachedBoxes.current.boxes;
    }

    moveCamera(camera, rig, { isFirstPerson: isFp, isLocked }, dt, !wasAirborne.current, obstacles);

    if (isMc) {
      picker.current?.aimCenter();
      raycaster.setFromCamera(centerNdc, camera);
      const st = useTownStore.getState();
      const target = resolveCrosshairTarget({
        ray: {
          origin: { x: raycaster.ray.origin.x, y: raycaster.ray.origin.y, z: raycaster.ray.origin.z },
          direction: { x: raycaster.ray.direction.x, y: raycaster.ray.direction.y, z: raycaster.ray.direction.z },
        },
        playerPos: self.pos,
        artifacts: st.artifacts,
        actors: [...actors.values()].map((a) => ({
          id: a.id,
          name: a.name,
          pos: a.pos,
          vitalState: a.vitalState,
          hp: a.hp,
          kind: a.kind,
        })),
        crops: st.crops,
        animals: st.animals,
        containers: st.containers,
        groundItems: st.groundItems,
        nodes: resourceNodesForChunk(st.chunk),
        heightOf: heightAt,
        selfActorId: self.id,
      });
      pointer.crosshair = target;
      pointer.crosshairHint = formatCrosshairHint(target);
      pointer.isInteractable = !!target || !!pointer.plot?.hit.solid;
    }
    if (marker.current) marker.current.visible = false;
  });

  return (
    <mesh ref={marker} rotation-x={-Math.PI / 2} visible={false}>
      <ringGeometry args={[0.3, 0.42, 20]} />
      <meshBasicMaterial color="#fffaf0" transparent opacity={0.85} toneMapped={false} />
    </mesh>
  );
};
