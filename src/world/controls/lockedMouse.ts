import { interact } from '../../app/interact';
import type { TownClient } from '../../app/townClient';
import { t } from '../../i18n';
import { cycleHotbarSlot, sampleVoxelMaterial } from '../../state/ux';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { pointer } from '../pointer';
import { VOXEL_PALETTE } from '../voxel';
import { clampPitch, type Rig } from './cameraRig';
import { beginReply } from '../../app/reply';
import { placeCatalogAt } from './freePointer';
import { isCatalogPlacing, isMasonry, type Picker } from './picker';

const TURN = 0.0024;
const TILT = 0.0021;
const REPEAT_DELAY_MS = 380;
const REPEAT_MS = 190;
const MINE_HOLD_MS = 300;
/** 锁定瞬间个别浏览器会报一个巨大的位移，忽略它 */
const MAX_JERK_PX = 400;
const MATERIALS = VOXEL_PALETTE.length - 1;

interface LockedMouseDeps {
  canvas: HTMLCanvasElement;
  town: TownClient;
  rig: Rig;
  picker: Picker;
  zoom: (factor: number) => void;
}

/** 点一下画面锁定鼠标：移动即转视角，左键长按开采/拆，右键使用/搭，中键/Alt+左键吸管，滚轮切换快捷栏或材质。Esc 松开 */
export const attachLockedMouse = ({ canvas, town, rig, picker, zoom }: LockedMouseDeps) => {
  let repeat: ReturnType<typeof setTimeout> | undefined;
  let mineRaf = 0;
  let mineStart = 0;
  const isLocked = () => document.pointerLockElement === canvas;

  const lock = () => {
    // Esc 之后约一秒内浏览器会拒绝再次锁定，再点一次即可，不用打扰玩家
    const asked: Promise<void> | void = canvas.requestPointerLock();
    asked?.catch((err: unknown) => console.info('[controls] 暂时没能锁定鼠标', err));
  };
  const release = () => {
    if (isLocked()) document.exitPointerLock();
  };
  const stopMine = () => {
    cancelAnimationFrame(mineRaf);
    mineStart = 0;
    pointer.mineProgress = 0;
  };
  const stopRepeat = () => {
    clearTimeout(repeat);
    stopMine();
    town.mason.end();
  };

  const mason = (button: number): boolean => {
    picker.aimCenter();
    if (!pointer.plot) return false;
    town.mason.begin(pointer.plot.chunk, pointer.plot.hit, button === 0 && useTownStore.getState().buildBrush !== 'tag' ? 0 : undefined);
    return true;
  };
  const eyedrop = () => {
    picker.aimCenter();
    const solid = pointer.plot?.hit.solid;
    if (!pointer.plot || !solid) return;
    const mat = sampleVoxelMaterial(town.mason.plotAt(pointer.plot.chunk).cells, solid.x, solid.y, solid.z);
    if (!mat) return;
    patchTown({ buildMaterial: mat, buildBrush: 'single' });
    showToast(t('已吸取材质：{0}', VOXEL_PALETTE[mat]?.name ?? `#${mat}`));
  };
  /** 按住不放就持续搭或拆（左键挖方块带环形进度） */
  const startMasonry = (button: number) => {
    picker.aimCenter();
    if (!pointer.plot) return;
    const isBreaking = button === 0 && useTownStore.getState().buildBrush !== 'tag';
    if (isBreaking) {
      mineStart = performance.now();
      const step = () => {
        if (!mineStart || !isLocked()) return;
        const p = Math.min(1, (performance.now() - mineStart) / MINE_HOLD_MS);
        pointer.mineProgress = p;
        if (p >= 1) {
          stopMine();
          if (mason(0)) {
            const again = () => {
              mason(0);
              repeat = setTimeout(again, REPEAT_MS);
            };
            repeat = setTimeout(again, REPEAT_DELAY_MS);
          }
          return;
        }
        mineRaf = requestAnimationFrame(step);
      };
      mineRaf = requestAnimationFrame(step);
      return;
    }
    if (!mason(button) || useTownStore.getState().buildBrush !== 'single') return;
    const again = () => {
      mason(button);
      repeat = setTimeout(again, REPEAT_MS);
    };
    repeat = setTimeout(again, REPEAT_DELAY_MS);
  };

  /** Hold-to-mine/harvest outside plot-build mode (gather/damage/strike with circular ring). */
  const startWorldMine = () => {
    mineStart = performance.now();
    const step = () => {
      if (!mineStart || !isLocked()) return;
      const p = Math.min(1, (performance.now() - mineStart) / MINE_HOLD_MS);
      pointer.mineProgress = p;
      if (p >= 1) {
        stopMine();
        const err = town.gatherNearest();
        if (err) {
          const hunt = town.huntNearestAnimal();
          if (hunt) {
            const hitDmg = town.damageNearest();
            if (hitDmg) town.strikeNearest();
          }
        }
        return;
      }
      mineRaf = requestAnimationFrame(step);
    };
    mineRaf = requestAnimationFrame(step);
  };

  const use = (button: number, altKey = false) => {
    const { isBuilding, buildRotY } = useTownStore.getState();
    if (isMasonry() && (button === 1 || (button === 0 && altKey))) return eyedrop();
    if (isMasonry()) return startMasonry(button);
    const ground = picker.aimCenter();
    const speaking = !isBuilding ? picker.bubble() : null;
    if (speaking && (button === 0 || button === 2)) {
      release();
      return beginReply(speaking);
    }
    if (button === 2) {
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, buildRotY);
      const hitObj = picker.interactable();
      if (hitObj?.kind === 'artifact') {
        release();
        return patchTown({ inspectedArtifactId: hitObj.id, inspectedId: null });
      }
      const picked = picker.actor();
      if (picked) {
        release();
        return patchTown({ inspectedId: picked, inspectedArtifactId: null });
      }
      return interact(town);
    }
    if (button === 0) {
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, buildRotY);
      startWorldMine();
    }
  };

  const onDown = (e: PointerEvent) => {
    if (isLocked() && (e.button === 0 || e.button === 1 || e.button === 2)) {
      e.preventDefault();
      use(e.button, e.altKey);
    }
  };
  const onMove = (e: MouseEvent) => {
    if (!isLocked() || Math.abs(e.movementX) + Math.abs(e.movementY) > MAX_JERK_PX) return;
    rig.yaw -= e.movementX * TURN;
    rig.pitch = clampPitch(rig.pitch + e.movementY * TILT, useTownStore.getState());
  };
  const onWheel = (e: WheelEvent) => {
    if (!isLocked()) return;
    if (isMasonry()) {
      const step = Math.sign(e.deltaY);
      patchTown((s) => ({ buildMaterial: ((Math.max(1, s.buildMaterial) - 1 + step + MATERIALS) % MATERIALS) + 1, buildBrush: 'single' }));
      return;
    }
    const { isFirstPerson, inventory } = useTownStore.getState();
    if (isFirstPerson) {
      town.equipSlot(cycleHotbarSlot(inventory.heldSlot, e.deltaY, inventory.capacity));
      return;
    }
    zoom(Math.exp(e.deltaY * 0.001));
  };
  const onKey = (e: KeyboardEvent) => {
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (digit && isLocked() && isMasonry() && Number(digit) <= MATERIALS) patchTown({ buildMaterial: Number(digit), buildBrush: 'single' });
  };
  const onChange = () => {
    if (!isLocked()) stopRepeat();
    rig.pitch = clampPitch(rig.pitch, { ...useTownStore.getState(), isLocked: isLocked() });
    patchTown({ isLocked: isLocked() });
  };
  // 打开面板、聊天弹层、动作菜单或名片时把鼠标还给玩家（不突变相机）
  const unsubscribe = useTownStore.subscribe((s, before) => {
    const isBusy =
      (s.panel !== 'none' && s.panel !== before.panel) ||
      (s.isPoseMenuOpen && !before.isPoseMenuOpen) ||
      (s.isChatSheetOpen && !before.isChatSheetOpen) ||
      (!!s.postcard && !before.postcard) ||
      (!s.isFirstPerson && before.isFirstPerson && s.controls !== 'mc');
    if (isBusy || s.controls !== before.controls) release();
  });
  // 回车聊天时输入框获得焦点，鼠标也一并放开
  const onFocus = (e: FocusEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) release();
  };

  canvas.addEventListener('pointerdown', onDown);
  document.addEventListener('pointerup', stopRepeat);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('pointerlockchange', onChange);
  document.addEventListener('focusin', onFocus);
  canvas.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('keydown', onKey);
  return {
    lock,
    isLocked,
    detach: () => {
      stopRepeat();
      release();
      unsubscribe();
      canvas.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', stopRepeat);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('pointerlockchange', onChange);
      document.removeEventListener('focusin', onFocus);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    },
  };
};
export type LockedMouse = ReturnType<typeof attachLockedMouse>;
