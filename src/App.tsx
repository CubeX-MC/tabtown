import { useEffect, useState } from 'react';
import { TownContext } from './app/context';
import { loadReputation } from './app/mutualAid';
import { createTownClient, SEEDING_KEY, type TownClient } from './app/townClient';
import { kvGet } from './crypto/idb';
import { loadMutes } from './app/social';
import { loadOrCreateIdentity } from './crypto/identity';
import { loadRelayConfig } from './net/relays';
import { patchTown, useTownStore } from './state/useTownStore';
import { HudOverlay } from './ui/HudOverlay';
import { TownCanvas } from './world/TownCanvas';

declare global {
  interface Window {
    /** 控制台调试入口：客户端代码本就公开，安全性由接收端校验保证而非隐藏接口 */
    __town?: TownClient;
  }
}

const describeStartupError = (err: unknown): string => {
  if (!window.isSecureContext) return '当前页面不是安全上下文，请通过 HTTPS 或 localhost 打开。';
  if (typeof RTCPeerConnection === 'undefined') return '这个浏览器不支持 WebRTC，无法加入小镇。';
  return err instanceof Error ? err.message : '启动失败，请刷新重试。';
};

export const App = () => {
  const [town, setTown] = useState<TownClient | null>(null);
  const status = useTownStore((s) => s.status);
  const error = useTownStore((s) => s.error);

  useEffect(() => {
    let client: TownClient | null = null;
    let isDisposed = false;
    const start = async () => {
      const [identity, relays, mutes, reputation, isSeeding] = await Promise.all([
        loadOrCreateIdentity(), loadRelayConfig(), loadMutes(), loadReputation(), kvGet<boolean>(SEEDING_KEY),
      ]);
      if (isDisposed) return;
      client = createTownClient(identity, relays, { mutes, reputation, isSeeding: isSeeding === true });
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
        <h1>进不了小镇</h1>
        <p>{error}</p>
        <button type="button" onClick={() => window.location.reload()}>重新加载</button>
      </main>
    );
  }
  if (!town) return <main className="splash"><h1>TabTown</h1><p>正在点亮路灯…</p></main>;
  return (
    <TownContext.Provider value={town}>
      <TownCanvas />
      <HudOverlay />
    </TownContext.Provider>
  );
};
