import { getSmallvilleTemplate } from '../../../packages/core/src/protocol/smallvilleCatalog';
import * as THREE from 'three';
import { interact } from '../../app/interact';
import type { TownClient } from '../../app/townClient';
import { checkCatalogPlacement, cycleHotbarSlot, rotateMicroSpecY, sampleVoxelMaterial } from '../../state/ux';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import type { ChunkKey } from '../../types/protocol';
import { chunkAt, chunkCenter } from '../../types/world';
import { layoutOf } from '../layout';
import { rayInPlot } from '../plotPick';
import { pointer } from '../pointer';
import { heightAt } from '../relief';
import { VOXEL_PALETTE } from '../voxel';
import { clampPitch, type Rig } from './cameraRig';
import type { LockedMouse } from './lockedMouse';
import { beginReply } from '../../app/reply';
import { isCatalogPlacing, isMasonry, type Picker } from './picker';
import { t } from '../../i18n';

const DRAG_THRESHOLD_PX = 6;
/** 按住方块不动多久后开始连续搭建，以及之后的间隔 */
const HOLD_DELAY_MS = 420;
const HOLD_REPEAT_MS = 160;
const MINE_HOLD_MS = 300;

interface FreePointerDeps {
  canvas: HTMLCanvasElement;
  town: TownClient;
  rig: Rig;
  picker: Picker;
  mouse: LockedMouse;
  zoom: (factor: number) => void;
  onWalk: (ground: THREE.Vector3) => void;
}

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

/** 触屏与“拖动视角”模式：拖动转视角、双指缩放、点地面走过去、按在地块上搭方块，支持吸管与长按采集 */
export const attachFreePointer = ({ canvas, town, rig, picker, mouse, zoom, onWalk }: FreePointerDeps) => {
  const active = new Map<number, { x: number; y: number }>();
  let dragged = 0;
  let pinch = 0;
  /** 正在搭方块的那根手指；此时拖动不转视角 */
  let mason: number | null = null;
  let masonChunk: ChunkKey | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let mineRaf = 0;
  let mineStart = 0;

  const wantsLock = (e: PointerEvent) => {
    const { controls, viewMode, isFirstPerson } = useTownStore.getState();
    return e.pointerType === 'mouse' && viewMode === 'visitor' && (isFirstPerson || controls === 'mc');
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
  /** 按在地块上就开始搭；按在别处仍是转视角 */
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

  const onDown = (e: PointerEvent) => {
    if (mouse.isLocked()) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Middle-click or Alt+Click eyedropper in plot-build mode
    if (isMasonry() && (e.button === 1 || (e.button === 0 && e.altKey))) {
      e.preventDefault();
      pickEyedropper(e);
      return;
    }
    // Right-click in unlocked mode: place block/object in build mode or interact with target
    if (e.button === 2) {
      e.preventDefault();
      const ground = picker.aimAt(e);
      const { isBuilding } = useTownStore.getState();
      if (isMasonry() && pointer.plot) return void town.mason.begin(pointer.plot.chunk, pointer.plot.hit);
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, useTownStore.getState().buildRotY);
      const hitObj = picker.interactable();
      if (hitObj?.kind === 'artifact') return patchTown({ inspectedArtifactId: hitObj.id, inspectedId: null });
      const picked = picker.actor();
      if (picked) return patchTown({ inspectedId: picked, inspectedArtifactId: null });
      return interact(town);
    }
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
      stopMine();
      town.mason.drag(...rayInPlot(masonChunk, picker.ray));
    } else if (dragged > DRAG_THRESHOLD_PX) {
      rig.yaw -= dx * 0.006;
      rig.pitch = clampPitch(rig.pitch + dy * 0.004, useTownStore.getState());
    }
  };
  const tap = (e: PointerEvent) => {
    const ground = picker.aimAt(e);
    const { isBuilding, buildRotY } = useTownStore.getState();
    if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
    const speaking = isBuilding ? null : picker.bubble();
    if (speaking) return beginReply(speaking);
    const picked = isBuilding ? null : picker.actor();
    if (picked) return patchTown({ inspectedId: picked, inspectedArtifactId: null });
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
    if (wasMasonry) stopMasonry();
    if (!active.delete(e.pointerId) || !wasSingle || dragged > DRAG_THRESHOLD_PX || e.type === 'pointercancel') return;
    if (wasMasonry || e.button !== 0) return;
    if (!wantsLock(e)) return tap(e);
    patchTown({ inspectedId: null, isPoseMenuOpen: false });
    mouse.lock();
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (mouse.isLocked()) return;
    const { isFirstPerson, inventory } = useTownStore.getState();
    // In First-Person, wheel switches hotbar slots 1–8; keep scroll for zoom in 2.5D/3rd-person.
    if (isFirstPerson && !isMasonry()) {
      const next = cycleHotbarSlot(inventory.heldSlot, e.deltaY, inventory.capacity);
      town.equipSlot(next);
      return;
    }
    zoom(Math.exp(e.deltaY * 0.001));
  };
  const onContext = (e: Event) => e.preventDefault();
  const onAux = (e: MouseEvent) => {
    if (e.button === 1 && isMasonry()) e.preventDefault();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  canvas.addEventListener('auxclick', onAux);
  return () => {
    stopMasonry();
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContext);
    canvas.removeEventListener('auxclick', onAux);
  };
};
