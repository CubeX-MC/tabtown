/**
 * Unified 4-preset camera mode model (`2.5d` | `3d` | `1p` | `overview`).
 * Keeps legacy `viewMode` and `isFirstPerson` synchronized with `cameraMode`.
 */
export type CameraMode = '2.5d' | '3d' | '1p' | 'overview';
export type LegacyViewMode = 'visitor' | 'iso25d' | 'observer';

export const CAMERA_MODE_ORDER: readonly CameraMode[] = ['2.5d', '3d', '1p', 'overview'];
export const CAMERA_MODE_KEY = 'tabtown-camera-mode';

export const isCameraMode = (v: unknown): v is CameraMode =>
  v === '2.5d' || v === '3d' || v === '1p' || v === 'overview';

export const isMcCameraMode = (mode: CameraMode): boolean =>
  mode === '3d' || mode === '1p';

/** True for cursor-free Pointer Lock camera modes (`3d`, `1p`, and spectator `overview`). */
export const usesPointerLock = (mode: CameraMode): boolean =>
  mode === '3d' || mode === '1p' || mode === 'overview';

export const nextCameraMode = (current: CameraMode): CameraMode => {
  const idx = CAMERA_MODE_ORDER.indexOf(current);
  return CAMERA_MODE_ORDER[(idx + 1 + CAMERA_MODE_ORDER.length) % CAMERA_MODE_ORDER.length]!;
};

export const viewPatchForCameraMode = (mode: CameraMode): {
  cameraMode: CameraMode;
  viewMode: LegacyViewMode;
  isFirstPerson: boolean;
} => {
  switch (mode) {
    case '2.5d':
      return { cameraMode: '2.5d', viewMode: 'iso25d', isFirstPerson: false };
    case '3d':
      return { cameraMode: '3d', viewMode: 'visitor', isFirstPerson: false };
    case '1p':
      return { cameraMode: '1p', viewMode: 'visitor', isFirstPerson: true };
    case 'overview':
      return { cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false };
  }
};

export const loadCameraMode = (): CameraMode => {
  try {
    const saved = globalThis.localStorage?.getItem(CAMERA_MODE_KEY);
    return isCameraMode(saved) ? saved : '2.5d';
  } catch {
    return '2.5d';
  }
};

export const saveCameraMode = (mode: CameraMode): void => {
  try {
    globalThis.localStorage?.setItem(CAMERA_MODE_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
};

export interface PointerLockGuardState {
  cameraMode: CameraMode;
  panel: string;
  isPoseMenuOpen: boolean;
  isChatSheetOpen: boolean;
  isCraftOpen: boolean;
  isBuilding: boolean;
  isChronicleOpen: boolean;
  isArchiveMintOpen: boolean;
  inspectedArtifactId: string | null;
  inspectedRelicId: string | null;
  inspectedId: string | null;
  mediaStationId: string | null;
  stationModalId: string | null;
  containerModalId?: string | null;
  postcard: unknown;
}

/** True when any UI overlay, drawer, modal, build bar, or `2.5d` cursor mode requires releasing pointer lock. */
export const shouldReleasePointerLock = (
  s: PointerLockGuardState,
  before: PointerLockGuardState,
): boolean => {
  if (!usesPointerLock(s.cameraMode)) return true;
  if (s.panel !== 'none' && s.panel !== 'debug') return true;
  if (s.isPoseMenuOpen && !before.isPoseMenuOpen) return true;
  if (s.isChatSheetOpen && !before.isChatSheetOpen) return true;
  if (s.isCraftOpen && !before.isCraftOpen) return true;
  // P1-12：3D/1P 建造时保留鼠标锁定，由材质栏接管滚轮与数字键；按住 Alt 才临时释放。
  if (s.isChronicleOpen && !before.isChronicleOpen) return true;
  if (s.isArchiveMintOpen && !before.isArchiveMintOpen) return true;
  if (s.inspectedArtifactId && s.inspectedArtifactId !== before.inspectedArtifactId) return true;
  if (s.inspectedRelicId && s.inspectedRelicId !== before.inspectedRelicId) return true;
  if (s.inspectedId && s.inspectedId !== before.inspectedId) return true;
  if (s.mediaStationId && s.mediaStationId !== before.mediaStationId) return true;
  if (s.stationModalId && s.stationModalId !== before.stationModalId) return true;
  if (s.containerModalId && s.containerModalId !== before.containerModalId) return true;
  if (!!s.postcard && !before.postcard) return true;
  return false;
};

/** True on coarse-pointer or mobile-width devices where Pointer Lock must never be requested. */
export const isTouchDevice = (): boolean => {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return coarse || window.innerWidth <= 768;
};
