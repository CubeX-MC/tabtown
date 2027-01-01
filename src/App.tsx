import { useEffect, useRef, useState } from 'react';
import { TownContext } from './app/context';
import { loadReputation } from './app/mutualAid';
import { createTownClient, SEEDING_KEY, type TownClient } from './app/townClient';
import { notifyStartupDegraded, runStartupLoad, type StartupFailureSummary } from './app/startupLoad';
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

/** 降级提示比普通 toast 长一些，确保玩家有足够时间读到未保存说明。 */
const DEGRADED_STARTUP_TOAST_MS = 6_000;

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
  const [startupNotice, setStartupNotice] = useState<StartupFailureSummary | null>(null);
  const leaseRef = useRef<TabLeaseHandle | null>(null);
  const clientRef = useRef<TownClient | null>(null);
  const announcedStartupNotice = useRef<StartupFailureSummary | null>(null);
  const status = useTownStore((s) => s.status);
  const error = useTownStore((s) => s.error);

  // town 提交后 HUD 才挂载；在这里提示，避免 showToast 在加载界面期间就开始倒计时。
  useEffect(() => {
    if (!town || !startupNotice || announcedStartupNotice.current === startupNotice) return;
    announcedStartupNotice.current = startupNotice;
    notifyStartupDegraded(
      startupNotice,
      (message) => showToast(message, { durationMs: DEGRADED_STARTUP_TOAST_MS }),
      t('部分本地数据读取失败，已使用默认值；这些数据本次不会保存，刷新页面可以重试。'),
    );
  }, [town, startupNotice]);

  useEffect(() => {
    if (!webglOk) return;
    let client: TownClient | null = null;
    let isDisposed = false;
    const start = async () => {
      // P3-10：身份创建/接管与标签页租约仍是关键步骤，失败会中止启动；只有其后的本地读取容错降级。
      const startup = await runStartupLoad(
        async () => {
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
          return { identity, roomId };
        },
        ({ identity, roomId }) => ({
          relays: loadRelayConfig,
          mutes: loadMutes,
          reputation: () => loadReputation(roomId),
          isSeeding: () => kvGet<boolean>(SEEDING_KEY),
          delegation: loadDelegation,
          devices: loadOwnDevices,
          materials: () => loadMaterials(roomId),
          claims: () => loadExchange(roomId),
          sovereign: loadSovereignIdentity,
          sovereignKeyPeerId: readStoredSovereignPeerId,
          playerState: () => loadPlayerState(roomId, identity.peerId),
        }),
      );
      const { identity, roomId } = startup.critical;
      const { relays, mutes, reputation, isSeeding, delegation, devices, materials, claims, sovereign, sovereignKeyPeerId, playerState } = startup.data;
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
      if (startup.degraded) {
        console.warn('[startup] 部分本地数据读取失败，已使用默认值', startup.failures);
      }
      setStartupNotice(startup.degraded ? { degraded: true, failures: startup.failures } : null);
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
