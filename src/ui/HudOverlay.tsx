import { useEffect } from 'react';
import { useTown } from '../app/context';
import { interact } from '../app/interact';
import { useTownStore } from '../state/useTownStore';
import { ActorCard } from './ActorCard';
import { BellModal } from './BellModal';
import { BuildToolbar } from './BuildToolbar';
import { BulletinModal } from './BulletinModal';
import { ChatPanel } from './ChatPanel';
import { ClaimsModal } from './ClaimsModal';
import { DebugPanel } from './DebugPanel';
import { Joystick } from './Joystick';
import { LandmarkModal } from './LandmarkModal';
import { LibraryModal } from './LibraryModal';
import { NoteBoxModal } from './NoteBoxModal';
import { Onboarding } from './Onboarding';
import { PixelBoardModal } from './PixelBoardModal';
import { Crosshair, Hearts, Hotbar, NearbyPrompt, RegionTitle, TouchActions } from './PlayOverlay';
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
      <Hearts />
      <Hotbar />
      <Crosshair />
      <RegionTitle />
      {isBuilding && !isLocked && <BuildToolbar />}
      <RitualHud />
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
