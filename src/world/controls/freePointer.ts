import * as THREE from 'three';
import type { TownClient } from '../../app/townClient';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import type { ChunkKey } from '../../types/protocol';
import { rayInPlot } from '../plotPick';
import { pointer } from '../pointer';
import { clampPitch, type Rig } from './cameraRig';
import type { LockedMouse } from './lockedMouse';
import { isMasonry, type Picker } from './picker';
import { t } from '../../i18n';

const DRAG_THRESHOLD_PX = 6;
/** 按住方块不动多久后开始连续搭建，以及之后的间隔 */
const HOLD_DELAY_MS = 420;
const HOLD_REPEAT_MS = 160;

interface FreePointerDeps {
  canvas: HTMLCanvasElement;
  town: TownClient;
  rig: Rig;
  picker: Picker;
  mouse: LockedMouse;
  zoom: (factor: number) => void;
  onWalk: (ground: THREE.Vector3) => void;
}

/** 触屏与“拖动视角”模式：拖动转视角、双指缩放、点地面走过去、按在地块上搭方块 */
export const attachFreePointer = ({ canvas, town, rig, picker, mouse, zoom, onWalk }: FreePointerDeps) => {
  const active = new Map<number, { x: number; y: number }>();
  let dragged = 0;
  let pinch = 0;
  /** 正在搭方块的那根手指；此时拖动不转视角 */
  let mason: number | null = null;
  let masonChunk: ChunkKey | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;

  const wantsLock = (e: PointerEvent) => {
    const { controls, viewMode } = useTownStore.getState();
    return e.pointerType === 'mouse' && controls === 'mc' && viewMode === 'visitor';
  };
  const stopMasonry = () => {
    clearTimeout(holdTimer);
    mason = null;
    town.mason.end();
  };
  const repeatHold = () => {
    town.mason.hold();
    holdTimer = setTimeout(repeatHold, HOLD_REPEAT_MS);
  };
  /** 按在地块上就开始搭；按在别处仍是转视角 */
  const startMasonry = (e: PointerEvent) => {
    picker.aimAt(e);
    if (!pointer.plot) return;
    mason = e.pointerId;
    masonChunk = pointer.plot.chunk;
    town.mason.begin(pointer.plot.chunk, pointer.plot.hit);
    holdTimer = setTimeout(repeatHold, HOLD_DELAY_MS);
  };
  const pinchDistance = () => {
    const [a, b] = [...active.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const onDown = (e: PointerEvent) => {
    if (mouse.isLocked()) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId);
    active.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (active.size === 1) dragged = 0;
    pinch = pinchDistance();
    if (active.size > 1) stopMasonry();
    else if (e.button === 0 && isMasonry() && !wantsLock(e)) startMasonry(e);
  };
  const onMove = (e: PointerEvent) => {
    if (mouse.isLocked()) return;
    picker.aimAt(e);
    const prev = active.get(e.pointerId);
    if (!prev) return;
    const [dx, dy] = [e.clientX - prev.x, e.clientY - prev.y];
    active.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged += Math.hypot(dx, dy);
    if (active.size > 1) {
      const next = pinchDistance();
      if (pinch && next) zoom(pinch / next);
      pinch = next;
    } else if (mason === e.pointerId) {
      if (dragged <= DRAG_THRESHOLD_PX || !masonChunk) return;
      clearTimeout(holdTimer);
      town.mason.drag(...rayInPlot(masonChunk, picker.ray));
    } else if (dragged > DRAG_THRESHOLD_PX) {
      rig.yaw -= dx * 0.006;
      rig.pitch = clampPitch(rig.pitch + dy * 0.004, useTownStore.getState());
    }
  };
  const tap = (e: PointerEvent) => {
    const ground = picker.aimAt(e);
    const { isBuilding } = useTownStore.getState();
    if (!isBuilding && town.spar.isOn() && town.spar.swing()) return;
    const picked = isBuilding ? null : picker.actor();
    if (picked) return patchTown({ inspectedId: picked });
    if (!ground) return;
    patchTown({ inspectedId: null });
    if (isMasonry()) return showToast(t('方块只能搭在木框围出的地块里'));
    if (isBuilding) return town.buildAt(ground.x, ground.z, rig.yaw);
    town.moveTo({ x: ground.x, z: ground.z });
    onWalk(ground);
  };
  const onUp = (e: PointerEvent) => {
    const wasSingle = active.size === 1;
    const wasMasonry = mason === e.pointerId;
    if (wasMasonry) stopMasonry();
    if (!active.delete(e.pointerId) || !wasSingle || dragged > DRAG_THRESHOLD_PX || e.type === 'pointercancel') return;
    if (wasMasonry || e.button !== 0) return;
    if (!wantsLock(e)) return tap(e);
    patchTown({ inspectedId: null, isPoseMenuOpen: false });
    mouse.lock();
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!mouse.isLocked()) zoom(Math.exp(e.deltaY * 0.001));
  };
  const onContext = (e: Event) => e.preventDefault();

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  return () => {
    stopMasonry();
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContext);
  };
};
