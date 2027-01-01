import { getSmallvilleTemplate } from '../../../packages/core/src/protocol/smallvilleCatalog';
import * as THREE from 'three';
import { interact } from '../../app/interact';
import { playEffect } from '../../app/sounds';
import type { TownClient } from '../../app/townClient';
import { isMcCameraMode, isTouchDevice, usesPointerLock } from '../../state/cameraMode';
import { checkCatalogPlacement, cycleHotbarSlot, rotateMicroSpecY, sampleVoxelMaterial } from '../../state/ux';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import type { ChunkKey } from '../../types/protocol';
import { chunkAt, chunkCenter } from '../../types/world';
import { layoutOf } from '../layout';
import { rayInPlot } from '../plotPick';
import { pointer } from '../pointer';
import { heightAt } from '../relief';
import { VOXEL_PALETTE } from '../voxel';
import { isCustomInspectableArtifact, isPortalArtifact } from '../directActions';
import { clampPitch, type Rig } from './cameraRig';
import { executeMcLmb, executeMcRmb, type LockedMouse } from './lockedMouse';
import { beginReply } from '../../app/reply';
import { claimWorldClick, releaseWorldClick } from '../clickGuard';
import { isCatalogPlacing, isMasonry, type Picker } from './picker';
import { createWheelHotbarController, isScrollableOrModalTarget } from './wheelHotbar';
import { t } from '../../i18n';

const DRAG_THRESHOLD_PX = 6;
const HOLD_DELAY_MS = 420;
const HOLD_REPEAT_MS = 160;
const MINE_HOLD_MS = 300;
/** P1-17: touch press-and-hold duration that maps to right-click in 3D/1P. */
export const TOUCH_LONG_PRESS_MS = 450;

interface FreePointerDeps {
  canvas: HTMLCanvasElement;
  town: TownClient;
  rig: Rig;
  picker: Picker;
  mouse: LockedMouse;
  zoom: (factor: number) => void;
  onWalk: (ground: THREE.Vector3) => void;
  onOverviewPan?: (dx: number, dz: number) => void;
}

const isAnyModalOpen = (): boolean => {
  const s = useTownStore.getState();
  return (s.panel !== 'none' && s.panel !== 'debug')
    || s.isArchiveMintOpen
    || s.isChronicleOpen
    || !!s.inspectedRelicId
    || !!s.mediaStationId
    || !!s.stationModalId
    || !!s.containerModalId
    || !!s.inspectedArtifactId
    || s.isChatSheetOpen
    || s.isPoseMenuOpen
    || s.isCraftOpen
    || !!s.postcard;
};

/** Place the currently armed Smallville catalog item or custom MicroSculpt ghost at (x, z). */
export const placeCatalogAt = (town: TownClient, x: number, z: number): boolean => {
  const s = useTownStore.getState();
  const tpl = s.buildCatalogId ? getSmallvilleTemplate(s.buildCatalogId) : undefined;
  const rawSpec = s.buildMicroSpec ?? tpl?.microGeo;
  if (!rawSpec) return false;
  const chunk = chunkAt({ x, z });
  const check = checkCatalogPlacement(x, z, s.props, s.artifacts, layoutOf(chunk).footprints, chunkCenter(chunk));
  if (!check.valid) {
    showToast(t('这里被建筑、喷泉或其他物件占用了'));
    return true;
  }
  const rotated = rotateMicroSpecY(rawSpec, s.buildRotY);
  const err = town.createArtifact({
    name: (s.buildMicroName || tpl?.nameEn || t('微雕物件')).trim(),
    stateText: tpl?.defaultState ?? '',
    accessRule: 'public',
    portable: s.buildMicroPortable || Boolean(tpl?.portable),
    ...(tpl ? { catalogId: tpl.id, arena: tpl.arena } : {}),
    microGeo: rotated,
    pos: { x, y: heightAt(x, z), z },
  });
  if (err) showToast(err);
  else showToast(t('已放置 {0}', s.buildMicroName || tpl?.nameEn || t('微雕物件')));
  return true;
};

/**
 * 触屏、2.5D、俯瞰及未锁定状态下的指针交互：
 * - 3D/1P 桌面端单击画布锁定准星（绝不在触屏上调用 requestPointerLock）
 * - 滚轮在全部视角专用于切换快捷栏 1-8（含防抖与弹窗滚动隔离）
 * - Alt+滚轮仅在 2.5D / 俯瞰微调镜头距离
 * - 俯瞰模式下右键拖动平移镜头
 */
export const attachFreePointer = ({ canvas, town, rig, picker, mouse, zoom, onWalk, onOverviewPan }: FreePointerDeps) => {
  const active = new Map<number, { x: number; y: number; button: number }>();
  let dragged = 0;
  let pinch = 0;
  let mason: number | null = null;
  let masonChunk: ChunkKey | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let mineRaf = 0;
  let mineStart = 0;
  let touchLongTimer: ReturnType<typeof setTimeout> | undefined;
  let touchLongFiredId: number | null = null;

  const wantsLock = (e: PointerEvent) => {
    const { cameraMode, controls } = useTownStore.getState();
    return e.pointerType === 'mouse'
      && !isTouchDevice()
      && usesPointerLock(cameraMode)
      && controls === 'mc'
      && !isAnyModalOpen();
  };
  const stopMine = () => {
    cancelAnimationFrame(mineRaf);
    mineStart = 0;
    pointer.mineProgress = 0;
  };
  const stopMasonry = () => {
    clearTimeout(holdTimer);
    stopMine();
    mason = null;
    town.mason.end();
  };
  const repeatHold = () => {
    town.mason.hold();
    holdTimer = setTimeout(repeatHold, HOLD_REPEAT_MS);
  };
  const pickEyedropper = (e: PointerEvent): boolean => {
    picker.aimAt(e);
    const solid = pointer.plot?.hit.solid;
    if (!pointer.plot || !solid) return false;
    const mat = sampleVoxelMaterial(town.mason.plotAt(pointer.plot.chunk).cells, solid.x, solid.y, solid.z);
    if (!mat) return false;
    patchTown({ buildMaterial: mat, buildBrush: 'single' });
    showToast(t('已吸取材质：{0}', VOXEL_PALETTE[mat]?.name ?? `#${mat}`));
    return true;
  };
  const startMasonry = (e: PointerEvent) => {
    picker.aimAt(e);
    if (!pointer.plot) return;
    mason = e.pointerId;
    masonChunk = pointer.plot.chunk;
    if (useTownStore.getState().buildMaterial === 0 && useTownStore.getState().buildBrush !== 'tag') {
      mineStart = performance.now();
      Object.assign(pointer, { mineScreenX: e.clientX, mineScreenY: e.clientY });
      const step = () => {
        if (!mineStart || mason !== e.pointerId) return;
        const p = Math.min(1, (performance.now() - mineStart) / MINE_HOLD_MS);
        pointer.mineProgress = p;
        if (p >= 1) {
          stopMine();
          if (pointer.plot) town.mason.begin(pointer.plot.chunk, pointer.plot.hit, 0);
          holdTimer = setTimeout(repeatHold, HOLD_REPEAT_MS);
          return;
        }
        mineRaf = requestAnimationFrame(step);
      };
      mineRaf = requestAnimationFrame(step);
      return;
    }
    town.mason.begin(pointer.plot.chunk, pointer.plot.hit);
    holdTimer = setTimeout(repeatHold, HOLD_DELAY_MS);
  };
  const pinchDistance = () => {
    const [a, b] = [...active.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const wheelCtrl = createWheelHotbarController({
    onStep: (step) => {
      const { inventory } = useTownStore.getState();
      town.equipSlot(cycleHotbarSlot(inventory.heldSlot, step, inventory.capacity));
      playEffect('tap');
    },
  });

  const onDown = (e: PointerEvent) => {
    releaseWorldClick();
    if (mouse.isLocked()) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (isMasonry() && (e.button === 1 || (e.button === 0 && e.altKey))) {
      e.preventDefault();
      pickEyedropper(e);
      return;
    }
    const { cameraMode } = useTownStore.getState();
    if (e.button === 2) {
      e.preventDefault();
      if (cameraMode === 'overview') return;
      const ground = picker.aimAt(e);
      const { isBuilding } = useTownStore.getState();
      if (isMasonry() && pointer.plot) return void town.mason.begin(pointer.plot.chunk, pointer.plot.hit);
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, useTownStore.getState().buildRotY);
      if (isMcCameraMode(cameraMode) && !isAnyModalOpen()) {
        executeMcRmb(town, mouse.release, ground);
        return;
      }
      if (cameraMode === '2.5d') {
        const hitObj = picker.interactable();
        if (hitObj?.kind === 'artifact') {
          const art = useTownStore.getState().artifacts.find((a) => a.artifactId === hitObj.id);
          if (art && isPortalArtifact(art)) {
            return patchTown({ panel: 'portal', inspectedArtifactId: null, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
          }
          if (art && !isCustomInspectableArtifact(art)) {
            patchTown({ nearby: 'artifact', nearbyId: art.artifactId });
            return interact(town);
          }
          return patchTown({ inspectedArtifactId: hitObj.id, inspectedId: null });
        }
        const picked = picker.actor();
        if (picked) return patchTown({ inspectedId: picked, inspectedArtifactId: null });
      }
      return interact(town);
    }
    canvas.setPointerCapture(e.pointerId);
    active.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    if (active.size === 1) dragged = 0;
    pinch = pinchDistance();
    if (active.size > 1) stopMasonry();
    else if (e.button === 0 && isMasonry() && !wantsLock(e)) startMasonry(e);
    // P1-17: 3D/1P touch — a short tap is left-click, a 450ms hold is right-click (cancelled by dragging).
    if (e.pointerType === 'touch' && isMcCameraMode(useTownStore.getState().cameraMode)) {
      if (touchLongTimer !== undefined) clearTimeout(touchLongTimer);
      if (active.size > 1) {
        touchLongTimer = undefined;
        return;
      }
      touchLongFiredId = null;
      const pointerId = e.pointerId;
      touchLongTimer = setTimeout(() => {
        touchLongTimer = undefined;
        const st = useTownStore.getState();
        if (!isMcCameraMode(st.cameraMode) || st.isBuilding || isAnyModalOpen()) return;
        if (!active.has(pointerId) || dragged > DRAG_THRESHOLD_PX) return;
        touchLongFiredId = pointerId;
        executeMcRmb(town, () => {}, null);
      }, TOUCH_LONG_PRESS_MS);
    }
  };
  const onMove = (e: PointerEvent) => {
    if (mouse.isLocked()) return;
    picker.aimAt(e);
    const prev = active.get(e.pointerId);
    if (!prev) return;
    const [dx, dy] = [e.clientX - prev.x, e.clientY - prev.y];
    active.set(e.pointerId, { x: e.clientX, y: e.clientY, button: prev.button });
    dragged += Math.hypot(dx, dy);
    if (dragged > DRAG_THRESHOLD_PX && touchLongTimer !== undefined) {
      clearTimeout(touchLongTimer);
      touchLongTimer = undefined;
    }
    const { cameraMode } = useTownStore.getState();
    if (active.size > 1) {
      const next = pinchDistance();
      if (pinch && next && (cameraMode === '2.5d' || cameraMode === 'overview')) zoom(pinch / next);
      pinch = next;
    } else if (mason === e.pointerId) {
      if (dragged <= DRAG_THRESHOLD_PX || !masonChunk) return;
      clearTimeout(holdTimer);
      stopMine();
      town.mason.drag(...rayInPlot(masonChunk, picker.ray));
    } else if (prev.button === 2 && cameraMode === 'overview' && onOverviewPan) {
      const panScale = 0.045;
      onOverviewPan(dx * panScale, dy * panScale);
    } else if (dragged > DRAG_THRESHOLD_PX) {
      rig.yaw -= dx * 0.006;
      rig.pitch = clampPitch(rig.pitch + dy * 0.004, useTownStore.getState());
    }
  };
  const tap = (e: PointerEvent) => {
    const ground = picker.aimAt(e);
    const { isBuilding, buildRotY, cameraMode } = useTownStore.getState();
    if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
    if (cameraMode !== '2.5d') return;
    const speaking = isBuilding ? null : picker.bubble();
    if (speaking) {
      claimWorldClick();
      return beginReply(speaking);
    }
    const picked = isBuilding ? null : picker.actor();
    if (picked) {
      claimWorldClick();
      return patchTown({ inspectedId: picked, inspectedArtifactId: null });
    }
    if (!ground) return;
    patchTown({ inspectedId: null });
    if (isMasonry()) return showToast(t('方块只能搭在木框围出的地块里'));
    if (isBuilding) return town.buildAt(ground.x, ground.z, buildRotY);
    town.moveTo({ x: ground.x, z: ground.z });
    onWalk(ground);
  };
  const onUp = (e: PointerEvent) => {
    const wasSingle = active.size === 1;
    const wasMasonry = mason === e.pointerId;
    const longFired = touchLongFiredId === e.pointerId;
    if (touchLongTimer !== undefined) {
      clearTimeout(touchLongTimer);
      touchLongTimer = undefined;
    }
    if (touchLongFiredId === e.pointerId) touchLongFiredId = null;
    if (wasMasonry) stopMasonry();
    if (!active.delete(e.pointerId) || !wasSingle || dragged > DRAG_THRESHOLD_PX || e.type === 'pointercancel') return;
    if (wasMasonry || e.button !== 0) return;
    const touchState = useTownStore.getState();
    if (e.pointerType === 'touch' && isMcCameraMode(touchState.cameraMode)) {
      if (!longFired && !touchState.isBuilding && !isAnyModalOpen()) executeMcLmb(town);
      return;
    }
    if (!wantsLock(e)) return tap(e);
    patchTown({ inspectedId: null, isPoseMenuOpen: false });
    mouse.lock();
  };
  const onWheel = (e: WheelEvent) => {
    if (mouse.isLocked()) return;
    if (isScrollableOrModalTarget(e.target)) return;
    const result = wheelCtrl.handle(e);
    if (result === 'alt_zoom') {
      const { cameraMode } = useTownStore.getState();
      if (cameraMode === '2.5d' || cameraMode === 'overview') {
        e.preventDefault();
        zoom(Math.exp(e.deltaY * 0.001));
      }
      return;
    }
    if (result === 'hotbar') e.preventDefault();
  };
  const onContext = (e: Event) => e.preventDefault();
  const onAux = (e: MouseEvent) => {
    if (e.button === 1 && isMasonry()) e.preventDefault();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  window.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  canvas.addEventListener('auxclick', onAux);
  return () => {
    stopMasonry();
    if (touchLongTimer !== undefined) clearTimeout(touchLongTimer);
    touchLongTimer = undefined;
    touchLongFiredId = null;
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    window.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContext);
    canvas.removeEventListener('auxclick', onAux);
  };
};
