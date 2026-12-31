import { useEffect } from 'react';
import { t } from '../i18n';
import { useTown } from '../app/context';
import { executeDirectDismantle, executeDirectHaul, executeDirectInspect, executeDropHeld, interact } from '../app/interact';
import { decideGlobalKeyEAction, decideGlobalKeyFAction } from '../world/directActions';
import { pointer } from '../world/pointer';
import { isInputFocused, stepBuildRotation } from '../state/ux';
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
import { HaulHud, StationHost } from './HaulHud';

const useHotkeys = () => {
  const town = useTown();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
        || isChronicleOpen
        || isArchiveMintOpen
        || e.metaKey
        || e.altKey
      ) return;
      const isLeadingHaul = activeHauls.some((h) => h.leaderId === town.peerId);
      const isSeated = town.body.isSeated();
      const hasCrosshairArt = pointer.crosshair?.kind === 'artifact';
      if (e.code === 'KeyH' && useTownStore.getState().vitalState === 'downed') { const err = town.distressCall(); if (err) showToast(err); }
      else if (e.code === 'KeyF' && !isLeadingHaul) {
        const action = decideGlobalKeyFAction({
          isLeadingHaul,
          hasInteractTarget: Boolean(nearby || isSeated || hasCrosshairArt),
        });
        if (action === 'interact') interact(town, { shiftKey: e.shiftKey });
        else if (action === 'consume_held') { const err = town.consumeHeld(); if (err) showToast(err); }
      }
      else if (e.ctrlKey) return;
      else if (e.code === 'KeyE') {
        const action = decideGlobalKeyEAction({ isCraftOpen, isLeadingHaul });
        if (action === 'close_craft') patchTown({ isCraftOpen: false });
        else if (action === 'finish_haul') interact(town, { shiftKey: e.shiftKey });
        else patchTown({ isCraftOpen: true });
      }
      else if (e.code === 'KeyQ' && !isLeadingHaul) {
        if (!executeDropHeld(town, { wholeStack: e.shiftKey })) return;
      }
      else if (e.code === 'KeyG') executeDirectHaul(town);
      else if (e.code === 'KeyI') executeDirectInspect(town);
      else if (e.code === 'Delete' || e.code === 'Backspace') executeDirectDismantle(town);
      else if (e.code === 'KeyB') toggleBuild();
      else if (e.code === 'KeyR' && isBuilding && !isLeadingHaul) patchTown((s) => ({ buildRotY: stepBuildRotation(s.buildRotY, 45) }));
      else if (e.code === 'Tab') toggleMesh();
      else if (e.code === 'Escape' && isCraftOpen) patchTown({ isCraftOpen: false });
      else if (e.code === 'Escape' && isChatSheetOpen) patchTown({ isChatSheetOpen: false });
      else if (e.code === 'Escape' && isPoseMenuOpen) togglePoseMenu();
      else if (e.code === 'Escape' && isBuilding) toggleBuild();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [town]);
};

const Toast = () => {
  const toast = useTownStore((s) => s.toast);
  return <div className="toast-area" role="status">{toast && <p className="toast">{toast}</p>}</div>;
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
      <StationHost />
      <HaulHud />
      {panel === 'notebox' && <NoteBoxModal />}
      {panel === 'sign' && <SignModal />}
      {postcard && <PostcardModal key={postcard.postcard.id} delivery={postcard} />}
    </div>
  );
};
