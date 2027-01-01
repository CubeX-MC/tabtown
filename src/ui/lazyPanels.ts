import { isolatedLazy as lazy } from './isolatedLazy';

/**
 * P3-6: low-frequency panels live behind React.lazy so the first-paint bundle only
 * carries the always-visible HUD + 3D scene. Each component is still a named export
 * in its own module; `prefetchPanel` warms the chunk from button hover/focus.
 */
export const SettingsModal = lazy(() => import('./SettingsModal').then((m) => ({ default: m.SettingsModal })));
export const ChronicleDrawer = lazy(() => import('./ChronicleDrawer').then((m) => ({ default: m.ChronicleDrawer })));
export const TownMapModal = lazy(() => import('./TownMapModal').then((m) => ({ default: m.TownMapModal })));
export const ClaimsModal = lazy(() => import('./ClaimsModal').then((m) => ({ default: m.ClaimsModal })));
export const Onboarding = lazy(() => import('./Onboarding').then((m) => ({ default: m.Onboarding })));
export const DebugPanel = lazy(() => import('./DebugPanel').then((m) => ({ default: m.DebugPanel })));
export const BulletinModal = lazy(() => import('./BulletinModal').then((m) => ({ default: m.BulletinModal })));
export const LibraryModal = lazy(() => import('./LibraryModal').then((m) => ({ default: m.LibraryModal })));
export const PortalModal = lazy(() => import('./PortalModal').then((m) => ({ default: m.PortalModal })));
export const LandmarkModal = lazy(() => import('./LandmarkModal').then((m) => ({ default: m.LandmarkModal })));
export const BellModal = lazy(() => import('./BellModal').then((m) => ({ default: m.BellModal })));
export const PixelBoardModal = lazy(() => import('./PixelBoardModal').then((m) => ({ default: m.PixelBoardModal })));
export const TuringStallModal = lazy(() => import('./TuringStallModal').then((m) => ({ default: m.TuringStallModal })));
export const NoteBoxModal = lazy(() => import('./NoteBoxModal').then((m) => ({ default: m.NoteBoxModal })));
export const SignModal = lazy(() => import('./SignModal').then((m) => ({ default: m.SignModal })));
export const RelicModal = lazy(() => import('./RelicModal').then((m) => ({ default: m.RelicModal })));
export const ArchiveMintModal = lazy(() => import('./ArchiveMintModal').then((m) => ({ default: m.ArchiveMintModal })));
export const MediaStationModal = lazy(() => import('./MediaStationModal').then((m) => ({ default: m.MediaStationModal })));
export const ContainerModal = lazy(() => import('./ContainerModal').then((m) => ({ default: m.ContainerModal })));
export const PostcardModal = lazy(() => import('./PostcardModal').then((m) => ({ default: m.PostcardModal })));
export const ActorCard = lazy(() => import('./ActorCard').then((m) => ({ default: m.ActorCard })));
export const BuildToolbar = lazy(() => import('./BuildToolbar').then((m) => ({ default: m.BuildToolbar })));
export const HaulHud = lazy(() => import('./HaulHud').then((m) => ({ default: m.HaulHud })));
export const StationHost = lazy(() => import('./HaulHud').then((m) => ({ default: m.StationHost })));

const PREFETCH: Readonly<Record<string, () => Promise<unknown>>> = {
  settings: () => import('./SettingsModal'),
  chronicle: () => import('./ChronicleDrawer'),
  map: () => import('./TownMapModal'),
  claims: () => import('./ClaimsModal'),
  onboarding: () => import('./Onboarding'),
  debug: () => import('./DebugPanel'),
  bulletin: () => import('./BulletinModal'),
  library: () => import('./LibraryModal'),
  portal: () => import('./PortalModal'),
  landmark: () => import('./LandmarkModal'),
  bell: () => import('./BellModal'),
  pixel: () => import('./PixelBoardModal'),
  turing: () => import('./TuringStallModal'),
  notebox: () => import('./NoteBoxModal'),
  sign: () => import('./SignModal'),
  relic: () => import('./RelicModal'),
  archive: () => import('./ArchiveMintModal'),
  media: () => import('./MediaStationModal'),
  container: () => import('./ContainerModal'),
  postcard: () => import('./PostcardModal'),
  actor: () => import('./ActorCard'),
  build: () => import('./BuildToolbar'),
  haul: () => import('./HaulHud'),
  station: () => import('./HaulHud'),
};

/** Warm a lazy chunk ahead of opening (hover/focus on the triggering button). */
export const prefetchPanel = (key: string): void => {
  const load = PREFETCH[key];
  if (!load) return;
  void load().catch(() => { /* opening the panel shows its own failure card */ });
};

