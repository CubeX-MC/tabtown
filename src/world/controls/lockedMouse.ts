import { interact } from '../../app/interact';
import type { TownClient } from '../../app/townClient';
import { patchTown, useTownStore } from '../../state/useTownStore';
import { pointer } from '../pointer';
import { VOXEL_PALETTE } from '../voxel';
import { clampPitch, type Rig } from './cameraRig';
import { isMasonry, type Picker } from './picker';

const TURN = 0.0024;
const TILT = 0.0021;
const REPEAT_DELAY_MS = 380;
const REPEAT_MS = 190;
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

/** 点一下画面锁定鼠标：移动即转视角，左键攻击或拆，右键使用或搭，滚轮换材质。Esc 松开 */
export const attachLockedMouse = ({ canvas, town, rig, picker, zoom }: LockedMouseDeps) => {
  let repeat: ReturnType<typeof setTimeout> | undefined;
  const isLocked = () => document.pointerLockElement === canvas;

  const lock = () => {
    // Esc 之后约一秒内浏览器会拒绝再次锁定，再点一次即可，不用打扰玩家
    const asked: Promise<void> | void = canvas.requestPointerLock();
    asked?.catch((err: unknown) => console.info('[controls] 暂时没能锁定鼠标', err));
  };
  const release = () => {
    if (isLocked()) document.exitPointerLock();
  };
  const stopRepeat = () => {
    clearTimeout(repeat);
    town.mason.end();
  };

  const mason = (button: number): boolean => {
    picker.aimCenter();
    if (!pointer.plot) return false;
    town.mason.begin(pointer.plot.chunk, pointer.plot.hit, button === 0 && useTownStore.getState().buildBrush !== 'tag' ? 0 : undefined);
    return true;
  };
  /** 按住不放就持续搭或拆，准星移到哪里搭到哪里 */
  const startMasonry = (button: number) => {
    if (!mason(button) || useTownStore.getState().buildBrush !== 'single') return;
    const again = () => {
      mason(button);
      repeat = setTimeout(again, REPEAT_MS);
    };
    repeat = setTimeout(again, REPEAT_DELAY_MS);
  };
  const use = (button: number) => {
    const { isBuilding } = useTownStore.getState();
    if (isMasonry()) return startMasonry(button);
    const ground = picker.aimCenter();
    if (isBuilding) return void (ground && town.buildAt(ground.x, ground.z, rig.yaw));
    if (button === 0 && town.spar.isOn()) return void town.spar.swing();
    const picked = picker.actor();
    if (picked) {
      release();
      return patchTown({ inspectedId: picked });
    }
    if (button === 2) interact(town);
  };

  const onDown = (e: PointerEvent) => {
    if (isLocked() && (e.button === 0 || e.button === 2)) use(e.button);
  };
  const onMove = (e: MouseEvent) => {
    if (!isLocked() || Math.abs(e.movementX) + Math.abs(e.movementY) > MAX_JERK_PX) return;
    rig.yaw -= e.movementX * TURN;
    rig.pitch = clampPitch(rig.pitch + e.movementY * TILT, useTownStore.getState());
  };
  const onWheel = (e: WheelEvent) => {
    if (!isLocked()) return;
    if (!isMasonry()) return zoom(Math.exp(e.deltaY * 0.001));
    const step = Math.sign(e.deltaY);
    patchTown((s) => ({ buildMaterial: ((Math.max(1, s.buildMaterial) - 1 + step + MATERIALS) % MATERIALS) + 1, buildBrush: 'single' }));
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
  // 打开面板、动作菜单或名片时把鼠标还给玩家
  const unsubscribe = useTownStore.subscribe((s, before) => {
    const isBusy = (s.panel !== 'none' && s.panel !== before.panel) || (s.isPoseMenuOpen && !before.isPoseMenuOpen) || (!!s.postcard && !before.postcard);
    if (isBusy || s.controls !== before.controls) release();
  });
  // 回车聊天时输入框获得焦点，鼠标也一并放开
  const onFocus = (e: FocusEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) release();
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
