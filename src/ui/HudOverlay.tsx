import { useEffect } from 'react';
import { t } from '../i18n';
import { useTown } from '../app/context';
import { interact } from '../app/interact';
import { patchTown, useTownStore, type MeshLayers } from '../state/useTownStore';
import { ActorCard } from './ActorCard';
import { BellModal } from './BellModal';
import { BuildToolbar } from './BuildToolbar';
import { BulletinModal } from './BulletinModal';
import { ChatPanel } from './ChatPanel';
import { ClaimsModal } from './ClaimsModal';
import { DebugPanel } from './DebugPanel';
import { InventoryHotbar } from './InventoryHotbar';
import { Joystick } from './Joystick';
import { LandmarkModal } from './LandmarkModal';
import { LibraryModal } from './LibraryModal';
import { NoteBoxModal } from './NoteBoxModal';
import { Onboarding } from './Onboarding';
import { PixelBoardModal } from './PixelBoardModal';
import { Crosshair, Hotbar, NearbyPrompt, RegionTitle, TouchActions } from './PlayOverlay';
import { PortalModal } from './PortalModal';
import { PoseMenu } from './PoseMenu';
import { PostcardModal } from './PostcardModal';
import { Banner, RitualHud } from './RitualHud';
import { SettingsModal } from './SettingsModal';
import { SignModal } from './SignModal';
import { StatusCard } from './StatusCard';
import { toggleBuild, toggleMesh, Toolbar, togglePoseMenu } from './Toolbar';
import { TuringStallModal } from './TuringStallModal';

const useHotkeys = () => {
  const town = useTown();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { panel, nearby, isBuilding, isPoseMenuOpen } = useTownStore.getState();
      const isTyping = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
      if (isTyping || (panel !== 'none' && panel !== 'debug') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyE' && nearby) interact(town);
      else if (e.code === 'KeyB') toggleBuild();
      else if (e.code === 'KeyG') town.beckon();
      else if (e.code === 'Tab') toggleMesh();
      else if (e.code === 'BracketLeft') patchTown((s) => ({ voxelElevation: Math.max(0, s.voxelElevation - 1) }));
      else if (e.code === 'BracketRight') patchTown((s) => ({ voxelElevation: Math.min(15, s.voxelElevation + 1) }));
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
      <Joystick />
      <TouchActions />
      <PoseMenu />
      <Hotbar />
      <InventoryHotbar />
      <Crosshair />
      <RegionTitle />
      {isBuilding && !isLocked && <BuildToolbar />}
      <RitualHud />
      <LayerBar />
      <ActorCard />
      <Banner />
      <Toast />
      {panel === 'bulletin' && <BulletinModal />}
      {panel === 'library' && <LibraryModal />}
      {panel === 'portal' && <PortalModal />}
      {panel === 'landmark' && <LandmarkModal />}
      {panel === 'settings' && <SettingsModal />}
      {panel === 'bell' && <BellModal />}
      {panel === 'claims' && <ClaimsModal />}
      {panel === 'debug' && <DebugPanel />}
      {panel === 'pixel' && <PixelBoardModal />}
      {panel === 'turing' && <TuringStallModal />}
      {panel === 'notebox' && <NoteBoxModal />}
      {panel === 'sign' && <SignModal />}
      {postcard && <PostcardModal key={postcard.postcard.id} delivery={postcard} />}
    </div>
  );
};
