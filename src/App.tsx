import { useEffect, useState } from 'react';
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
import { loadOrCreateIdentity, saveIdentity, type Identity } from './crypto/identity';
import { loadSovereignIdentity } from './crypto/sovereign';
import { loadRelayConfig } from './net/relays';
import { resolveTurn } from './net/turn';
import { patchTown, showToast, useTownStore } from './state/useTownStore';
import { AmbientSound } from './ui/AmbientSound';
import { CradleInviteCard } from './ui/CradleInviteCard';
import { HudOverlay } from './ui/HudOverlay';
import { PixelTownCanvas } from './world/PixelTownCanvas';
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
  const status = useTownStore((s) => s.status);
  const error = useTownStore((s) => s.error);
  const renderMode = useTownStore((s) => s.renderMode);

  useEffect(() => {
    let client: TownClient | null = null;
    let isDisposed = false;
    const start = async () => {
      const stored = await loadOrCreateIdentity();
      const identity = await adoptDeviceCode(stored).catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : t('没能读取身份密钥串'));
        return stored;
      });
      const [relays, mutes, reputation, isSeeding, delegation, devices, materials, claims, sovereign] = await Promise.all([
        loadRelayConfig(), loadMutes(), loadReputation(), kvGet<boolean>(SEEDING_KEY), loadDelegation(), loadOwnDevices(), loadMaterials(), loadExchange(), loadSovereignIdentity(),
      ]);
      const turn = await resolveTurn(relays);
      if (isDisposed) return;
      const rawRoom = new URLSearchParams(window.location.search).get('room')?.trim();
      const roomId = rawRoom && /^[a-zA-Z0-9_-]{1,64}$/.test(rawRoom) ? rawRoom : undefined;
      client = createTownClient(identity, relays, { mutes, reputation, isSeeding: isSeeding === true, delegation, devices, device: sessionDeviceId(), turn, materials, claims, sovereign, ...(roomId && { roomId }) });
      window.__town = client;
      setTown(client);
    };
    start().catch((err: unknown) => {
      console.error('[town] 启动失败', err);
      patchTown({ status: 'error', error: describeStartupError(err) });
    });
    return () => {
      isDisposed = true;
      void client?.close();
    };
  }, []);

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
      {renderMode === 'pixel2d' ? <PixelTownCanvas /> : <TownCanvas />}
      <HudOverlay />
      <CradleInviteCard />
      <AmbientSound />
    </TownContext.Provider>
  );
};
