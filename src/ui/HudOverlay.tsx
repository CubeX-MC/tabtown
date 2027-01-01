import { useEffect } from 'react';
import { t } from '../i18n';
import { useTown } from '../app/context';
import { cancelReviveHold, executeDirectDismantle, executeDirectHaul, executeDirectInspect, executeDropHeld, interact, noteDismantleKeyRelease, undoPendingDismantle } from '../app/interact';
import { decideGlobalKeyEAction, decideGlobalKeyFAction } from '../world/directActions';
import { pointer } from '../world/pointer';
import { isActionKey, isBrowserShortcut } from '../state/keymap';
import { isMcCameraMode } from '../state/cameraMode';
import { isInputFocused, stepBuildRotation } from '../state/ux';
import { executeMcRmb } from '../world/controls/lockedMouse';
import { patchTown, showToast, useTownStore, type MeshLayers } from '../state/useTownStore';
import { ActorCard } from './ActorCard';
import { BellModal } from './BellModal';
import { BuildToolbar } from './BuildToolbar';
import { BulletinModal } from './BulletinModal';
import { ChatPanel } from './ChatPanel';
import { ChronicleDrawer } from './ChronicleDrawer';
import { ClaimsModal } from './ClaimsModal';
import { DebugPanel } from './DebugPanel';
import { InventoryHotbar } from './InventoryHotbar';
import { VitalsHud } from './VitalsHud';
import { LandmarkModal } from './LandmarkModal';
import { TownMapModal } from './TownMapModal';
import { LibraryModal } from './LibraryModal';
import { MobileControls } from './MobileControls';
import { NoteBoxModal } from './NoteBoxModal';
import { Onboarding } from './Onboarding';
import { PixelBoardModal } from './PixelBoardModal';
import { Crosshair, Hotbar, NearbyPrompt, RegionTitle } from './PlayOverlay';
import { PortalModal } from './PortalModal';
import { PoseMenu } from './PoseMenu';
import { PostcardModal } from './PostcardModal';
import { Banner, RitualHud } from './RitualHud';
import { SettingsModal } from './SettingsModal';
import { SignModal } from './SignModal';
import { StatusCard } from './StatusCard';
import { Toolbar, toggleBuild, toggleMesh, togglePoseMenu } from './Toolbar';
import { TuringStallModal } from './TuringStallModal';
import { RelicModal } from './RelicModal';
import { ArchiveMintModal } from './ArchiveMintModal';
import { MediaStationModal } from './MediaStationModal';
import { ContainerModal } from './ContainerModal';
import { HaulHud, StationHost } from './HaulHud';

const useHotkeys = () => {
  const town = useTown();
  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (isActionKey('dismantle', e)) noteDismantleKeyRelease();
      if (isActionKey('interact', e)) cancelReviveHold();
    };
    const onKey = (e: KeyboardEvent) => {
      // P1-4：系统自动重复的按键不是新的按键动作（长按 Delete/F/Q 不再连环触发）。
      if (e.repeat) return;
      // P1-13：带 Ctrl / Meta / Alt 的组合键一律交还浏览器（Ctrl+F/C/V/+/-/W 等）。
      if (isBrowserShortcut(e)) return;
      const {
        panel,
        nearby,
        isBuilding,
        isPoseMenuOpen,
        isChatSheetOpen,
        isCraftOpen,
        inspectedRelicId,
        inspectedArtifactId,
        mediaStationId,
        stationModalId,
        containerModalId,
        isChronicleOpen,
        isArchiveMintOpen,
        activeHauls,
      } = useTownStore.getState();
      if (
        isInputFocused(e.target, document.activeElement, panel)
        || inspectedRelicId
        || inspectedArtifactId
        || mediaStationId
        || stationModalId
        || containerModalId
        || isChronicleOpen
        || isArchiveMintOpen
      ) return;
      const isLeadingHaul = activeHauls.some((h) => h.leaderId === town.peerId);
      const myHaul = activeHauls.find((h) => h.leaderId === town.peerId || h.helperIds.includes(town.peerId));
      const isSeated = town.body.isSeated();
      const hasCrosshairArt = pointer.crosshair?.kind === 'artifact';
      if (isActionKey('distress', e) && useTownStore.getState().vitalState === 'downed') { const err = town.distressCall(); if (err) showToast(err); }
      else if (isActionKey('interact', e) && !isLeadingHaul) {
        const { cameraMode } = useTownStore.getState();
        const action = decideGlobalKeyFAction({
          isLeadingHaul,
          hasInteractTarget: Boolean(nearby || isSeated || hasCrosshairArt || (isMcCameraMode(cameraMode) && pointer.crosshair)),
        });
        if (action === 'interact') {
          if (isMcCameraMode(cameraMode) && pointer.crosshair) {
            // P1-7：有准星时 F 与右键复用同一套目标判定与动作分发。
            executeMcRmb(town, () => {
              if (typeof document !== 'undefined' && document.pointerLockElement) {
                try { document.exitPointerLock(); } catch { /* ignore */ }
              }
            }, null);
          } else {
            interact(town, { shiftKey: e.shiftKey });
          }
        }
        else if (action === 'consume_held') { const err = town.consumeHeld(); if (err) showToast(err); }
      }
      else if (isActionKey('inventory', e)) {
        const action = decideGlobalKeyEAction({ isCraftOpen, isLeadingHaul });
        if (action === 'close_craft') patchTown({ isCraftOpen: false });
        else if (action === 'finish_haul') interact(town, { shiftKey: e.shiftKey });
        else patchTown({ isCraftOpen: true });
      }
      else if (isActionKey('drop', e) && !isLeadingHaul) {
        if (!executeDropHeld(town, { wholeStack: e.shiftKey })) return;
      }
      else if (isActionKey('haul', e)) executeDirectHaul(town);
      else if (isActionKey('inspect', e)) executeDirectInspect(town);
      else if (isActionKey('dismantle', e)) executeDirectDismantle(town);
      else if (isActionKey('build', e)) toggleBuild();
      else if (isActionKey('rotateBuild', e) && isBuilding && !isLeadingHaul) patchTown((s) => ({ buildRotY: stepBuildRotation(s.buildRotY, 45) }));
      else if (isActionKey('meshOverlay', e)) toggleMesh();
      else if (isActionKey('switchTarget', e)) {
        // P1-7：Tab 只在 2.5D 用来切换附近目标；其它视角/建造模式不抢占浏览器焦点导航。
        if (useTownStore.getState().cameraMode === '2.5d' && !isBuilding) town.cycleNearbyTarget();
        else return;
      }
      else if (isActionKey('cancel', e) && isCraftOpen) patchTown({ isCraftOpen: false });
      else if (isActionKey('cancel', e) && isChatSheetOpen) patchTown({ isChatSheetOpen: false });
      else if (isActionKey('cancel', e) && isPoseMenuOpen) togglePoseMenu();
      else if (isActionKey('cancel', e) && isBuilding) toggleBuild();
      else if (isActionKey('cancel', e) && myHaul) {
        // P1-22：Esc 取消搬运，物件放回起点；帮手按 Esc 退出合搬。
        const err = town.cancelHaul(myHaul.artifactId);
        if (err) showToast(err);
      }
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [town]);
};

const Toast = () => {
  const toast = useTownStore((s) => s.toast);
  const action = useTownStore((s) => s.toastAction);
  const town = useTown();
  return (
    <div className="toast-area" role="status">
      {toast && (
        <p className="toast">
          {toast}
          {action?.kind === 'undo_dismantle' && (
            <button type="button" className="toast-action" onClick={() => { undoPendingDismantle(town, action.artifactId); }}>
              {action.label}
            </button>
          )}
        </p>
      )}
    </div>
  );
};

/** P1-15：降帧时明确告诉玩家原因（仅编译模型与推理期间出现，下载模型时不降帧）。 */
const InferringNotice = () => {
  const isInferring = useTownStore((s) => s.isInferring);
  if (!isInferring) return null;
  return <p className="inferring-notice" role="status">{t('小镇居民在思考，画面暂时降到 30 帧')}</p>;
};

const LayerBar = () => {
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const layers = useTownStore((s) => s.meshLayers);
  if (!isMeshVisible) return null;
  const toggle = (key: keyof MeshLayers) => patchTown((s) => ({ meshLayers: { ...s.meshLayers, [key]: !s.meshLayers[key] } }));
  const items: [keyof MeshLayers, string][] = [
    ['network', t('算力网络')],
    ['economy', t('承诺函经济')],
    ['trust', t('信用派系')],
    ['entropy', t('存在熵增')],
  ];
  return (
    <div className="card layer-bar" role="group" aria-label={t('态势图层')}>
      {items.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={layers[key]} onClick={() => toggle(key)}>{label}</button>
      ))}
    </div>
  );
};

export const HudOverlay = () => {
  const panel = useTownStore((s) => s.panel);
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isLocked = useTownStore((s) => s.isLocked);
  const postcard = useTownStore((s) => s.postcard);
  useHotkeys();
  return (
    <div className="hud">
      <StatusCard />
      <Onboarding />
      <Toolbar />
      <NearbyPrompt />
      <ChatPanel />
      <MobileControls />
      <PoseMenu />
      <Hotbar />
      <VitalsHud />
      <InventoryHotbar />
      <Crosshair />
      <RegionTitle />
      {isBuilding && !isLocked && <BuildToolbar />}
      <RitualHud />
      <LayerBar />
      <ActorCard />
      <ChronicleDrawer />
      <Banner />
      <InferringNotice />
      <Toast />
      {panel === 'bulletin' && <BulletinModal />}
      {panel === 'library' && <LibraryModal />}
      {panel === 'portal' && <PortalModal />}
      {panel === 'landmark' && <LandmarkModal />}
      {panel === 'map' && <TownMapModal />}
      {panel === 'settings' && <SettingsModal />}
      {panel === 'bell' && <BellModal />}
      {panel === 'claims' && <ClaimsModal />}
      {panel === 'debug' && <DebugPanel />}
      {panel === 'pixel' && <PixelBoardModal />}
      {panel === 'turing' && <TuringStallModal />}
      <RelicModal />
      <ArchiveMintModal />
      <MediaStationModal />
      <ContainerModal />
      <StationHost />
      <HaulHud />
      {panel === 'notebox' && <NoteBoxModal />}
      {panel === 'sign' && <SignModal />}
      {postcard && <PostcardModal key={postcard.postcard.id} delivery={postcard} />}
    </div>
  );
};
