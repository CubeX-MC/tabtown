import { interact, interactWithGramophone, repairArtifactWithFeedback } from '../../app/interact';
import { artifactTitle, mutateHint } from '../../app/artifactCopy';
import { playEffect, } from '../../app/sounds';
import { playWarmChord } from '../../audio/foley';
import type { TownClient } from '../../app/townClient';
import { t } from '../../i18n';
import { isMcCameraMode, isTouchDevice, usesPointerLock } from '../../state/cameraMode';
import { cycleHotbarSlot, sampleVoxelMaterial } from '../../state/ux';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { clampOverviewPitch } from '../directActions';
import { pointer } from '../pointer';
import { VOXEL_PALETTE } from '../voxel';
import { clampPitch, type Rig } from './cameraRig';
import { beginReply } from '../../app/reply';
import { placeCatalogAt } from './freePointer';
import { decideMcLmbAction, decideMcRmbAction } from './mouseControls';
import { isCatalogPlacing, isMasonry, type Picker } from './picker';
import { createPointerLockRestorer, isPointerLockBlocked } from './pointerLockPolicy';
import { createWheelHotbarController } from './wheelHotbar';

const TURN = 0.0024;
const TILT = 0.0021;
const REPEAT_DELAY_MS = 380;
const REPEAT_MS = 190;
const MINE_HOLD_MS = 300;
/** 锁定瞬间个别浏览器会报一个巨大的位移，忽略它 */
const MAX_JERK_PX = 400;
const MATERIALS = VOXEL_PALETTE.length - 1;

/** Execute Minecraft-style Left-Click (Attack / Strike / Gather). Haul-safe! */
export const executeMcLmb = (town: TownClient): void => {
  pointer.handSwingAt = performance.now();
  town.self.lastSwingAt = Date.now();
  const leading = useTownStore.getState().activeHauls.find((h) => h.leaderId === town.peerId);
  const action = decideMcLmbAction({
    leadingHaulId: leading?.artifactId ?? null,
    target: pointer.crosshair,
  });
  switch (action.type) {
    case 'noop_hauling':
      return;
    case 'damage_artifact': {
      const err = town.damageArtifact(action.artifactId);
      // P1-8：连击冷却只让准星画冷却圈，不弹 toast 刷屏。
      if (err && pointer.cooldownUntil <= Date.now()) showToast(err);
      return;
    }
    case 'gather_node': {
      const err = town.gatherNode(action.nodeId);
      if (err) showToast(err);
      return;
    }
    case 'hunt_animal': {
      const err = town.huntAnimal(action.animalId);
      if (err) showToast(err);
      return;
    }
    case 'damage_container': {
      const err = town.damageContainer(action.containerId);
      if (err) showToast(err);
      return;
    }
    case 'strike_actor': {
      const err = town.strikeActor(action.actorId);
      if (err) showToast(err);
      return;
    }
    case 'pickup_ground': {
      const err = town.pickupGroundItem(action.groundItemId);
      if (err) showToast(err);
      return;
    }
    case 'swing_air':
      return;
  }
};

/** Execute Minecraft-style Right-Click (Interact / Use / Eat / Direct Gramophone / Drop Haul). */
export const executeMcRmb = (
  town: TownClient,
  release: () => void,
  groundHit?: { x: number; z: number } | null,
): void => {
  pointer.handUseAt = performance.now();
  const s = useTownStore.getState();
  const leading = s.activeHauls.find((h) => h.leaderId === town.peerId);
  const action = decideMcRmbAction({
    leadingHaulId: leading?.artifactId ?? null,
    isSeated: town.body.isSeated(),
    target: pointer.crosshair,
    inventory: s.inventory,
    hp: s.hp,
    hunger: s.hunger,
    canPlant: s.nearby === 'plant',
    groundHit,
    playerPos: town.self.pos,
    activeHauls: s.activeHauls,
    peerId: town.peerId,
  });
  switch (action.type) {
    case 'finish_haul': {
      const err = town.finishHaul(action.artifactId);
      if (err) showToast(err);
      return;
    }
    case 'rise_seat':
      town.body.rise();
      return;
    case 'assist_haul': {
      const err = town.assistHaul(action.artifactId);
      if (err) showToast(err);
      else {
        const art = s.artifacts.find((a) => a.artifactId === action.artifactId);
        if (art) showToast(t('已加入合搬「{0}」', artifactTitle(art)));
      }
      return;
    }
    case 'repair_artifact': {
      const art = s.artifacts.find((a) => a.artifactId === action.artifactId);
      if (art) repairArtifactWithFeedback(town, art, action.itemId);
      return;
    }
    case 'gramophone': {
      const art = s.artifacts.find((a) => a.artifactId === action.artifactId);
      if (art) interactWithGramophone(town, art, false);
      return;
    }
    case 'sit': {
      town.sit(action.at);
      return;
    }
    case 'gather_node': {
      const err = town.gatherNode(action.nodeId);
      if (err) showToast(err);
      return;
    }
    case 'use_nearby':
      // 面板类目标需要光标；与脚边高亮无关，以准星选中的这一个为准。
      release();
      patchTown({ nearby: action.key, nearbyId: action.id });
      interact(town);
      return;
    case 'toggle_lamp': {
      const err = town.toggleLamp(action.artifactId);
      if (err) showToast(mutateHint(err));
      return;
    }
    case 'wish_fountain': {
      const err = town.wishAtFountain(action.artifactId);
      if (err) showToast(mutateHint(err));
      return;
    }
    case 'play_piano': {
      const err = town.playPiano(action.artifactId);
      if (err) showToast(mutateHint(err));
      else playWarmChord();
      return;
    }
    case 'open_archive_desk':
      release();
      patchTown({ isArchiveMintOpen: true, inspectedArtifactId: null, mediaStationId: null, stationModalId: null });
      return;
    case 'open_portal':
      release();
      patchTown({ panel: 'portal', inspectedArtifactId: null, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
      return;
    case 'open_media_station':
      release();
      patchTown({ mediaStationId: action.artifactId, inspectedArtifactId: null, stationModalId: null });
      return;
    case 'open_station':
      release();
      patchTown({ stationModalId: action.artifactId, inspectedArtifactId: null, mediaStationId: null });
      return;
    case 'inspect_artifact':
      release();
      patchTown({ inspectedArtifactId: action.artifactId, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
      return;
    case 'pickup_relic': {
      const err = town.pickupRelicArtifact(action.artifactId);
      if (err) showToast(err);
      else showToast(t('已拾取到背包'));
      return;
    }
    case 'harvest_crop': {
      const err = town.harvestCrop(action.plotId);
      if (err) showToast(err);
      return;
    }
    case 'water_crop': {
      const err = town.waterCrop(action.plotId);
      if (err) showToast(err);
      return;
    }
    case 'feed_animal': {
      const err = town.feedAnimal(action.animalId, action.itemId);
      if (err) showToast(err);
      return;
    }
    case 'collect_animal': {
      const err = town.collectAnimal(action.animalId);
      if (err) showToast(err);
      return;
    }
    case 'revive_actor': {
      const err = town.reviveNearest(action.actorId);
      if (err) showToast(err);
      return;
    }
    case 'inspect_actor':
      release();
      patchTown({ inspectedId: action.actorId, inspectedArtifactId: null });
      return;
    case 'open_container': {
      release();
      patchTown({ containerModalId: action.containerId, inspectedArtifactId: null, mediaStationId: null, stationModalId: null, inspectedId: null, inspectedRelicId: null });
      return;
    }
    case 'pickup_ground': {
      const err = action.groundItemId ? town.pickupGroundItem(action.groundItemId) : town.pickupNearest();
      if (err) showToast(err);
      return;
    }
    case 'consume_held': {
      const err = town.consumeHeld();
      if (err) showToast(err);
      return;
    }
    case 'open_held_relic':
      release();
      patchTown({ inspectedRelicId: action.relicId, inspectedArtifactId: null });
      return;
    case 'place_held_relic': {
      const err = town.placeRelicArtifact(action.slotIndex, action.x, action.z);
      if (err) showToast(err);
      return;
    }
    case 'place_held_artifact': {
      const err = town.placeCarriedArtifact(action.slotIndex, { x: action.x, z: action.z });
      if (err) showToast(err);
      return;
    }
    case 'fallback_interact':
      interact(town);
      return;
    case 'noop':
      return;
  }
};

interface LockedMouseDeps {
  canvas: HTMLCanvasElement;
  town: TownClient;
  rig: Rig;
  picker: Picker;
  zoom: (factor: number) => void;
}

/** 点一下画面锁定鼠标：移动即转视角，左键攻击/采集/敲击，右键互动/使用/吃食物/放唱片/放下搬运，Esc 松开 */
export const attachLockedMouse = ({ canvas, town, rig, picker }: LockedMouseDeps) => {
  let repeat: ReturnType<typeof setTimeout> | undefined;
  let mineRaf = 0;
  let mineStart = 0;
  const isLocked = () => document.pointerLockElement === canvas;
  /** P3-9：面板自动释放鼠标时记住这份锁定，面板关闭后在同一手势里恢复。 */
  const restorer = createPointerLockRestorer();

  const lock = () => {
    if (isTouchDevice()) return;
    const { cameraMode, controls } = useTownStore.getState();
    // 只有 3D/1P/俯瞰 且 mc 操作方式才自动锁鼠标；drag 永远保留光标。
    if (controls !== 'mc' || !usesPointerLock(cameraMode)) return;
    try {
      const asked: Promise<void> | void = canvas.requestPointerLock?.();
      asked?.catch(() => { /* Esc cooldown or browser security rejection — stay quiet */ });
    } catch {
      /* ignore pointer lock rejections cleanly */
    }
  };
  const release = () => {
    if (isLocked()) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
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

  const use = (button: number, altKey = false) => {
    const { isBuilding, buildRotY, cameraMode } = useTownStore.getState();
    // Spectator overview is pure cursor-free flight: never click, attack, or open objects
    if (cameraMode === 'overview') return;
    if (isMasonry() && (button === 1 || (button === 0 && altKey))) return eyedrop();
    if (isMasonry()) return startMasonry(button);
    const ground = picker.aimCenter();
    const speaking = !isBuilding ? picker.bubble() : null;
    if (speaking && !pointer.crosshair && (button === 0 || button === 2)) {
      release();
      return beginReply(speaking);
    }
    if (button === 2) {
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, buildRotY);
      if (isMcCameraMode(cameraMode)) {
        executeMcRmb(town, release, ground);
        return;
      }
      interact(town);
      return;
    }
    if (button === 0) {
      if (isCatalogPlacing() && ground) return void placeCatalogAt(town, ground.x, ground.z);
      if (isBuilding && ground) return void town.buildAt(ground.x, ground.z, buildRotY);
      executeMcLmb(town);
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
    const st = useTownStore.getState();
    rig.pitch = st.cameraMode === 'overview'
      ? clampOverviewPitch(rig.pitch + e.movementY * TILT)
      : clampPitch(rig.pitch + e.movementY * TILT, st);
  };
  const wheelCtrl = createWheelHotbarController({
    onStep: (step) => {
      if (isMasonry()) {
        patchTown((s) => ({ buildMaterial: ((Math.max(1, s.buildMaterial) - 1 + step + MATERIALS) % MATERIALS) + 1, buildBrush: 'single' }));
        return;
      }
      const { inventory } = useTownStore.getState();
      town.equipSlot(cycleHotbarSlot(inventory.heldSlot, step, inventory.capacity));
      playEffect('tap');
    },
  });
  const onWheel = (e: WheelEvent) => {
    if (!isLocked()) return;
    wheelCtrl.handle(e);
  };
  const onKey = (e: KeyboardEvent) => {
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (digit && isLocked() && isMasonry() && Number(digit) <= MATERIALS) patchTown({ buildMaterial: Number(digit), buildBrush: 'single' });
  };
  // P1-12：3D 建造时按住 Alt 临时放出鼠标（材质栏暂停接管），松开 Alt 自动重新锁定。
  const onAlt = (e: KeyboardEvent) => {
    if (e.key !== 'Alt') return;
    const st = useTownStore.getState();
    if (e.type === 'keydown') {
      if (e.repeat) return;
      if (st.isBuilding && isLocked()) {
        e.preventDefault();
        release();
      }
      return;
    }
    if (st.isBuilding && usesPointerLock(st.cameraMode) && !isTouchDevice() && !isPointerLockBlocked(st) && !isLocked()) lock();
  };
  const onChange = () => {
    const locked = isLocked();
    if (!locked) stopRepeat();
    const st = useTownStore.getState();
    // P3-9：无面板时主动松开（Esc / Alt 临时释放）属于玩家意愿，撤销待恢复标记，之后关面板不再自动重锁。
    if (!locked && !isPointerLockBlocked(st)) restorer.onPointerLockLost();
    rig.pitch = st.cameraMode === 'overview'
      ? clampOverviewPitch(rig.pitch)
      : clampPitch(rig.pitch, { ...st, isLocked: locked });
    patchTown({ isLocked: locked });
  };
  // 打开任何面板、抽屉、弹窗、聊天或切回 2.5D 时立即释放鼠标；
  // P3-9：3D/1P 锁鼠标模式下关闭面板（按键或点击）时，在同一个手势里自动重新请求锁定。
  const unsubscribe = useTownStore.subscribe((s, before) => {
    const action = restorer.onStoreChange(s, before, { isLocked: isLocked(), isTouch: isTouchDevice() });
    if (action === 'release') release();
    else if (action === 'relock' && !isLocked()) lock();
  });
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
  window.addEventListener('keydown', onAlt);
  window.addEventListener('keyup', onAlt);
  return {
    lock,
    release,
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
      window.removeEventListener('keydown', onAlt);
      window.removeEventListener('keyup', onAlt);
    },
  };
};
export type LockedMouse = ReturnType<typeof attachLockedMouse>;
