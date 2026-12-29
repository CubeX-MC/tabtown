/**
 * Clean Multi-Tab Presence Lease using BroadcastChannel (with localStorage heartbeat fallback).
 * Prevents silent duplicate identities or teleport collisions when opening TabTown in 2+ tabs.
 */
import type { PeerId } from '../types/protocol';

export type TabLeaseMode = 'active' | 'conflict' | 'observer' | 'guest';

interface LeaseMsg {
  type: 'ping' | 'alive' | 'takeover' | 'release';
  masterId: PeerId;
  tabId: string;
  ts: number;
}

const CHANNEL_PREFIX = 'tabtown-lease-v1:';
const STORAGE_PREFIX = 'tabtown-lease-hb-v1:';
const HEARTBEAT_MS = 2_000;
const STALE_MS = 6_000;

export interface TabLeaseHandle {
  tabId: string;
  readonly isHolder: boolean;
  takeOver: () => void;
  release: () => void;
  close: () => void;
}

export interface TabLeaseOptions {
  masterId: PeerId;
  onConflict?: (holderTabId: string) => void;
  onTakenOver?: (newHolderTabId: string) => void;
  probeMs?: number;
}

const makeTabId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 12)
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const readHeartbeat = (key: string): { tabId: string; ts: number } | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tabId?: unknown; ts?: unknown };
    if (typeof parsed.tabId === 'string' && typeof parsed.ts === 'number') {
      return { tabId: parsed.tabId, ts: parsed.ts };
    }
  } catch { /* ignore storage errors */ }
  return null;
};

const writeHeartbeat = (key: string, tabId: string, ts = Date.now()) => {
  try {
    localStorage.setItem(key, JSON.stringify({ tabId, ts }));
  } catch { /* ignore storage errors */ }
};

const clearHeartbeat = (key: string, tabId: string) => {
  try {
    const cur = readHeartbeat(key);
    if (!cur || cur.tabId === tabId) localStorage.removeItem(key);
  } catch { /* ignore */ }
};

/**
 * Probe whether another browser tab currently holds the active body lease for `masterId`.
 * Returns `{ conflict, handle }` so the UI can calmly prompt: Take Over / Observer / Guest.
 */
export const acquireTabLease = async (
  opts: TabLeaseOptions,
): Promise<{ conflict: boolean; holderTabId: string | null; handle: TabLeaseHandle }> => {
  const { masterId, onConflict, onTakenOver, probeMs = 180 } = opts;
  const tabId = makeTabId();
  const hbKey = `${STORAGE_PREFIX}${masterId.slice(0, 24)}`;
  const hasBc = typeof BroadcastChannel !== 'undefined';
  const channel = hasBc ? new BroadcastChannel(`${CHANNEL_PREFIX}${masterId.slice(0, 24)}`) : null;
  let isHolder = false;
  let holderTabId: string | null = null;
  let hbTimer: ReturnType<typeof setInterval> | undefined;

  const post = (msg: Omit<LeaseMsg, 'masterId' | 'tabId' | 'ts'>) => {
    const full: LeaseMsg = { ...msg, masterId, tabId, ts: Date.now() };
    channel?.postMessage(full);
  };

  const startHeartbeat = () => {
    clearInterval(hbTimer);
    writeHeartbeat(hbKey, tabId);
    hbTimer = setInterval(() => {
      if (isHolder) writeHeartbeat(hbKey, tabId);
    }, HEARTBEAT_MS);
  };

  const stopHeartbeat = () => {
    clearInterval(hbTimer);
    hbTimer = undefined;
    clearHeartbeat(hbKey, tabId);
  };

  const onMessage = (ev: MessageEvent<LeaseMsg>) => {
    const msg = ev.data;
    if (!msg || msg.masterId !== masterId || msg.tabId === tabId) return;
    if (msg.type === 'ping' && isHolder) {
      post({ type: 'alive' });
    } else if (msg.type === 'alive' && !isHolder) {
      holderTabId = msg.tabId;
      onConflict?.(msg.tabId);
    } else if (msg.type === 'takeover' && isHolder) {
      isHolder = false;
      stopHeartbeat();
      onTakenOver?.(msg.tabId);
    } else if (msg.type === 'release' && holderTabId === msg.tabId) {
      holderTabId = null;
    }
  };

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== hbKey || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as { tabId?: string; ts?: number };
      if (parsed.tabId && parsed.tabId !== tabId && isHolder && typeof parsed.ts === 'number' && parsed.ts > Date.now() - STALE_MS) {
        // Another tab actively wrote heartbeat after claiming takeover
        // Only yield via explicit takeover message when BroadcastChannel exists.
        if (!channel) {
          isHolder = false;
          clearInterval(hbTimer);
          onTakenOver?.(parsed.tabId);
        }
      }
    } catch { /* ignore */ }
  };

  channel?.addEventListener('message', onMessage);
  globalThis.addEventListener?.('storage', onStorage);

  // Check localStorage heartbeat first for instant detection even before BroadcastChannel round-trip.
  const existing = readHeartbeat(hbKey);
  if (existing && existing.tabId !== tabId && Date.now() - existing.ts < STALE_MS) {
    holderTabId = existing.tabId;
  }

  // Ping active tabs via BroadcastChannel.
  if (channel) {
    post({ type: 'ping' });
    await new Promise((r) => setTimeout(r, probeMs));
  }

  const conflict = Boolean(holderTabId && holderTabId !== tabId);
  if (!conflict) {
    isHolder = true;
    holderTabId = tabId;
    startHeartbeat();
  }

  const takeOver = () => {
    isHolder = true;
    holderTabId = tabId;
    post({ type: 'takeover' });
    startHeartbeat();
  };

  const release = () => {
    if (isHolder) {
      isHolder = false;
      post({ type: 'release' });
      stopHeartbeat();
    }
  };

  const onUnload = () => release();
  globalThis.addEventListener?.('beforeunload', onUnload);

  return {
    conflict,
    holderTabId,
    handle: {
      tabId,
      get isHolder() { return isHolder; },
      takeOver,
      release,
      close: () => {
        release();
        channel?.removeEventListener('message', onMessage);
        channel?.close();
        globalThis.removeEventListener?.('storage', onStorage);
        globalThis.removeEventListener?.('beforeunload', onUnload);
      },
    },
  };
};

/** Helper to check whether URL requests a clean isolated guest tab (`?guest=1`). */
export const isGuestUrlParam = (search = typeof window !== 'undefined' ? window.location.search : ''): boolean => {
  try {
    return new URLSearchParams(search).get('guest') === '1';
  } catch {
    return false;
  }
};
