import { useEffect, useRef, useState } from 'react';
import { TownContext } from './app/context';
import { loadReputation } from './app/mutualAid';
import { createTownClient, SEEDING_KEY, type TownClient } from './app/townClient';
import { kvGet } from './crypto/idb';
import { loadDelegation } from './app/delegation';
import { enableSelfSync, loadOwnDevices } from './app/ownDevices';
import { loadExchange } from './app/exchange';
import { loadMaterials } from './app/materials';
import { loadMutes } from './app/social';
import { sessionDeviceId } from './crypto/device';
import { decodeDeviceCode, takeDeviceCode } from './crypto/deviceCode';
import { loadOrCreateGuestIdentity, loadOrCreateMasterIdentity, saveIdentity, type Identity } from './crypto/identity';
import { loadSovereignIdentity, readStoredSovereignPeerId } from './crypto/sovereign';
import { acquireTabLease, isGuestUrlParam, type TabLeaseHandle } from './crypto/tabLease';
import { loadRelayConfig } from './net/relays';
import { loadCustomIceJson, parseCustomIceJson, resolveTurn } from './net/turn';
import { loadPlayerState } from './state/playerPersistence';
import { cleanupLegacyV1Storage } from './state/legacyCleanup';
import { DEFAULT_ROOM_ID, MAX_PER_KIND, MAX_TURN_SERVERS, normalizeRoomId } from '../packages/core/src/net/relays';
import { patchTown, showToast, useTownStore } from './state/useTownStore';
import { AmbientSound } from './ui/AmbientSound';
import { CradleInviteCard } from './ui/CradleInviteCard';
import { ErrorBoundary, WebGLUnavailable, probeWebGL } from './ui/ErrorBoundary';
import { HudOverlay } from './ui/HudOverlay';
import { PerfHud, perfEnabled } from './ui/PerfHud';
import { TabLeaseModal } from './ui/TabLeaseModal';
import { TownCanvas } from './world/TownCanvas';
import { t } from './i18n';

declare global {
  interface Window {
    /** 控制台调试入口：客户端代码本就公开，安全性由接收端校验保证而非隐藏接口 */
    __town?: TownClient;
  }
}

const describeStartupError = (err: unknown): string => {
  if (!window.isSecureContext) return t('当前页面不是安全上下文，请通过 HTTPS 或 localhost 打开。');
  if (typeof RTCPeerConnection === 'undefined') return t('这个浏览器不支持 WebRTC，无法加入小镇。');
  return err instanceof Error ? err.message : t('启动失败，请刷新重试。');
};

/**
 * 从另一台设备的二维码进来：先问清楚再换身份。
 * 别人也能发来这样的链接，骗人改用一个对方同样掌握私钥的身份，所以必须说明来源要求。
 */
const adoptDeviceCode = async (current: Identity): Promise<Identity> => {
  const code = takeDeviceCode();
  if (!code) return current;
  const next = decodeDeviceCode(code);
  if (next.peerId === current.peerId) return current;
  if (current.ephemeral) throw new Error('请先关闭其他小镇标签页，再重新扫码');
  const isConfirmed = window.confirm(
    t('让这台设备改用“{0}”的身份？\n\n只有当这个二维码是你自己刚在另一台设备上打开的，才点确定。如果是别人发来的，请取消，否则对方也能操作这个身份。\n\n这台设备原来的身份“{1}”会被替换，没有导出过就找不回来。', next.displayName, current.displayName),
  );
  if (!isConfirmed) return current;
  await saveIdentity(next);
  await enableSelfSync();
  return next;
};

export const App = () => {
  const [town, setTown] = useState<TownClient | null>(null);
  const [webglOk, setWebglOk] = useState(() => probeWebGL());
  const leaseRef = useRef<TabLeaseHandle | null>(null);
  const clientRef = useRef<TownClient | null>(null);
  const status = useTownStore((s) => s.status);
  const error = useTownStore((s) => s.error);

  useEffect(() => {
    if (!webglOk) return;
    let client: TownClient | null = null;
    let isDisposed = false;
    const start = async () => {
      await cleanupLegacyV1Storage();
      const isGuest = isGuestUrlParam();
      const stored = isGuest ? loadOrCreateGuestIdentity() : await loadOrCreateMasterIdentity();
      const identity = isGuest ? stored : await adoptDeviceCode(stored).catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : t('没能读取身份密钥串'));
        return stored;
      });
      if (!isGuest) {
        const lease = await acquireTabLease({
          masterId: identity.peerId,
          onTakenOver: () => {
            patchTown({ tabLeaseMode: 'observer', cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });
            showToast(t('另一个标签页已接管角色，当前窗口已切为观察者'));
          },
        });
        leaseRef.current = lease.handle;
        patchTown({ tabLeaseMode: lease.conflict ? 'conflict' : 'active' });
      } else {
        patchTown({ tabLeaseMode: 'guest' });
      }
      const normRoom = normalizeRoomId(new URLSearchParams(window.location.search).get('room') ?? undefined);
      const roomId = normRoom === DEFAULT_ROOM_ID ? undefined : normRoom;
      const [relays, mutes, reputation, isSeeding, delegation, devices, materials, claims, sovereign, sovereignKeyPeerId, playerState] = await Promise.all([
        loadRelayConfig(), loadMutes(), loadReputation(roomId), kvGet<boolean>(SEEDING_KEY), loadDelegation(), loadOwnDevices(), loadMaterials(roomId), loadExchange(roomId), loadSovereignIdentity(), readStoredSovereignPeerId(), loadPlayerState(roomId, identity.peerId),
      ]);
      let customIce: ReturnType<typeof parseCustomIceJson> = { stun: [], turn: [] };
      try {
        customIce = parseCustomIceJson(loadCustomIceJson());
      } catch (err) {
        console.warn('[turn] 忽略无效的本地自定义 ICE 配置', err);
      }
      const mergedRelays = customIce.stun.length
        ? { ...relays, stun: [...new Set([...customIce.stun, ...relays.stun])].slice(0, MAX_PER_KIND) }
        : relays;
      const resolvedTurn = await resolveTurn(mergedRelays);
      const dedupedTurn = new Map<string, (typeof resolvedTurn)[number]>();
      for (const s of [...resolvedTurn, ...customIce.turn]) {
        const key = `${s.urls}|${s.username}`;
        if (!dedupedTurn.has(key) && dedupedTurn.size < MAX_TURN_SERVERS) dedupedTurn.set(key, s);
      }
      const turn = [...dedupedTurn.values()];
      if (isDisposed) return;
      client = createTownClient(identity, mergedRelays, { mutes, reputation, isSeeding: isSeeding === true, delegation, devices, device: sessionDeviceId(), turn, materials, claims, sovereign, sovereignKeyPeerId, playerState, ...(roomId && { roomId }) });
      clientRef.current = client;
      window.__town = client;
      setTown(client);
    };
    start().catch((err: unknown) => {
      console.error('[town] 启动失败', err);
      patchTown({ status: 'error', error: describeStartupError(err) });
    });
    return () => {
      isDisposed = true;
      leaseRef.current?.close();
      leaseRef.current = null;
      clientRef.current = null;
      void client?.close();
    };
  }, [webglOk]);

  if (!webglOk) return <WebGLUnavailable onRetry={() => setWebglOk(probeWebGL())} />;
  if (status === 'error') {
    return (
      <main className="splash" role="alert">
        <h1>{t('进不了小镇')}</h1>
        <p>{error}</p>
        <button type="button" onClick={() => window.location.reload()}>{t('重新加载')}</button>
      </main>
    );
  }
  if (!town) return <main className="splash"><h1>TabTown</h1><p>{t('正在点亮路灯…')}</p></main>;
  return (
    <TownContext.Provider value={town}>
      <ErrorBoundary scope="canvas">
        <TownCanvas />
      </ErrorBoundary>
      <HudOverlay />
      {perfEnabled() && <PerfHud />}
      <TabLeaseModal
        onTakeOver={() => {
          void (async () => {
            await clientRef.current?.prepareLeaseReacquire?.();
            leaseRef.current?.takeOver();
            patchTown({ tabLeaseMode: 'active' });
          })();
        }}
        onWatchObserver={() => {
          leaseRef.current?.release();
          patchTown({ tabLeaseMode: 'observer', cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });
        }}
        onJoinGuest={() => {
          const url = new URL(window.location.href);
          url.searchParams.set('guest', '1');
          window.location.href = url.toString();
        }}
      />
      <CradleInviteCard />
      <AmbientSound />
    </TownContext.Provider>
  );
};
