import { useEffect, useRef, useState } from 'react';
import { useTown } from '../app/context';
import type { Trouble } from '../net/reach';
import { connectionNotice } from '../../packages/core/src/net/reach';
import { patchTown, useTownStore } from '../state/useTownStore';
import { regionName } from '../world/biomes';
import { clockLabel, WEATHER_LABEL } from '../world/dayCycle';
import { Icon } from './Icon';
import { t } from '../i18n';

const TIER_LABEL = [t('未接模型'), t('Tier 1 轻量'), t('Tier 2 主力'), t('Tier 3 旗舰')] as const;
const openNetworkHelp = () => patchTown({ panel: 'settings', settingsTab: 'network' });

/** 先说清楚问题在哪一边，再给办法：对方受限时，换自己的网络没有用 */
const NetworkNotice = ({ trouble }: { trouble: Trouble }) => {
  if (trouble === 'none') return null;
  if (trouble === 'peer') {
    return <p className="hint" role="status">{t('附近有人，但暂时连不上。多半是对方开了 IP 防泄露，或对方的网络不允许直连；你这边没有发现问题。')}</p>;
  }
  return (
    <p className="warn" role="status">
      {trouble === 'hidden'
        ? t('你的浏览器或扩展开着严格的 WebRTC 防泄露，没法和别人直连，现在只能一个人逛。')
        : t('网络受限：你的网络拦截了直连所需的 UDP，常见于公司、校园网或 VPN。')}
      <button type="button" className="link" onClick={openNetworkHelp}>{t('怎么解决')}</button>
    </p>
  );
};

/** 平时只露一行：在哪、几点、身边连着几个人；其余点开再看（P1-14：手机端同样保留关键状态）。 */
export const StatusCard = () => {
  const town = useTown();
  const [isOpen, setOpen] = useState(false);
  const network = useTownStore((s) => s.network);
  const chunk = useTownStore((s) => s.chunk);
  const tier = useTownStore((s) => s.engine.tier);
  const isArbiter = useTownStore((s) => s.isArbiter);
  const time = useTownStore((s) => s.worldTime);
  const weather = useTownStore((s) => s.weather);
  const ownDevices = useTownStore((s) => s.ownDevices);
  const isAfk = useTownStore((s) => s.isAfk);
  const alive = network.relays.filter((r) => r.alive).length;
  const hasSignal = alive > 0 || network.directPeers > 0;
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [now, setNow] = useState(() => Date.now());
  const sinceRef = useRef(Date.now());

  // P1-14：监听 online/offline，断网立刻说明，恢复后重新计时并自动等重连。
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const goOnline = () => {
      setOnline(true);
      sinceRef.current = Date.now();
      setNow(Date.now());
    };
    const goOffline = () => {
      setOnline(false);
      setNow(Date.now());
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // 连接成功后重置 8 秒计时；等连接时每秒刷新一次。
  useEffect(() => {
    if (hasSignal) {
      sinceRef.current = Date.now();
      return undefined;
    }
    sinceRef.current = Date.now();
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [hasSignal, online, network.directPeers, alive]);

  const notice = connectionNotice({
    hasSignal,
    waitedMs: Math.max(0, now - sinceRef.current),
    online,
  });

  return (
    <section className={`card status${notice === 'timeout' || notice === 'offline' ? ' status-degraded' : ''}`} aria-label={t('连接状态')}>
      <button type="button" className="status-head" aria-expanded={isOpen} title={t('连接与运行详情')} onClick={() => setOpen(!isOpen)}>
        <i className={`dot ${notice === 'connected' ? 'up' : ''}`} />
        <strong>TabTown</strong>
        <span>{clockLabel(time)} {WEATHER_LABEL[weather]}</span>
        <Icon name="chevron" />
      </button>
      <p className="status-line">
        <span>{regionName(chunk)}</span>
        <span data-connection-notice={notice}>
          {notice === 'offline'
            ? t('网络已断开，正在单机游玩')
            : notice === 'timeout'
              ? t('暂时连不上，正在单机游玩，重试中')
              : network.directPeers
                ? t('身边连着 {0} 人', network.directPeers)
                : alive
                  ? t('附近暂时没有别人')
                  : t('正在联络小镇…')}
        </span>
      </p>
      {notice === 'timeout' && (
        <div className="row wrap status-actions">
          <button type="button" className="link" onClick={() => window.location.reload()}>{t('重试')}</button>
          <button type="button" className="link" onClick={openNetworkHelp}>{t('中继设置')}</button>
        </div>
      )}
      {notice === 'offline' && (
        <p className="hint status-actions">{t('网络恢复后会自动重新连接；也可以先去中继设置看看。')}<button type="button" className="link" onClick={openNetworkHelp}>{t('中继设置')}</button></p>
      )}
      <dl hidden={!isOpen}>
        <dt>{t('直连居民')}</dt><dd data-testid="direct-peers">{network.directPeers}</dd>
        <dt>{t('信令源')}</dt><dd data-testid="relays">{alive}/{network.relays.length}</dd>
        <dt>{t('区块')}</dt><dd data-testid="chunk">{chunk.replace('_', ', ')}{isArbiter && <em title={t('你正在为本区块报时')}>{t('报时人')}</em>}</dd>
        <dt>{t('算力')}</dt><dd>{TIER_LABEL[tier]}</dd>
      </dl>
      {isOpen && <button type="button" className="link" onClick={() => patchTown((s) => ({ panel: s.panel === 'debug' ? 'none' : 'debug' }))}>{t('调试')}</button>}
      {ownDevices > 0 && !isAfk && (
        <p className="hint" data-testid="own-device-notice">
          {t('你的另一台设备也在小镇里。')}<button type="button" className="link" onClick={() => town.setAfk(true)}>{t('把这边交给分身')}</button>
        </p>
      )}
      <NetworkNotice trouble={network.trouble} />
    </section>
  );
};
