import { useState } from 'react';
import { useTown } from '../app/context';
import type { Trouble } from '../net/reach';
import { patchTown, useTownStore } from '../state/useTownStore';
import { regionName } from '../world/biomes';
import { clockLabel, WEATHER_LABEL } from '../world/dayCycle';
import { Icon } from './Icon';

const TIER_LABEL = ['未接模型', 'Tier 1 轻量', 'Tier 2 主力', 'Tier 3 旗舰'] as const;
const openNetworkHelp = () => patchTown({ panel: 'settings', settingsTab: 'network' });

/** 先说清楚问题在哪一边，再给办法：对方受限时，换自己的网络没有用 */
const NetworkNotice = ({ trouble }: { trouble: Trouble }) => {
  if (trouble === 'none') return null;
  if (trouble === 'peer') {
    return <p className="hint" role="status">附近有人，但暂时连不上。多半是对方开了 IP 防泄露，或对方的网络不允许直连；你这边没有发现问题。</p>;
  }
  return (
    <p className="warn" role="status">
      {trouble === 'hidden'
        ? '你的浏览器或扩展开着严格的 WebRTC 防泄露，没法和别人直连，现在只能一个人逛。'
        : '网络受限：你的网络拦截了直连所需的 UDP，常见于公司、校园网或 VPN。'}
      <button type="button" className="link" onClick={openNetworkHelp}>怎么解决</button>
    </p>
  );
};

/** 平时只露一行：在哪、几点、身边连着几个人；其余点开再看 */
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
  return (
    <section className="card status" aria-label="连接状态">
      <button type="button" className="status-head" aria-expanded={isOpen} title="连接与运行详情" onClick={() => setOpen(!isOpen)}>
        <i className={`dot ${alive ? 'up' : ''}`} />
        <strong>TabTown</strong>
        <span>{clockLabel(time)} {WEATHER_LABEL[weather]}</span>
        <Icon name="chevron" />
      </button>
      <p className="status-line">
        <span>{regionName(chunk)}</span>
        <span>{network.directPeers ? `身边连着 ${network.directPeers} 人` : alive ? '附近暂时没有别人' : '正在联络小镇…'}</span>
      </p>
      <dl hidden={!isOpen}>
        <dt>直连居民</dt><dd data-testid="direct-peers">{network.directPeers}</dd>
        <dt>信令源</dt><dd data-testid="relays">{alive}/{network.relays.length}</dd>
        <dt>区块</dt><dd data-testid="chunk">{chunk.replace('_', ', ')}{isArbiter && <em title="你正在为本区块报时">报时人</em>}</dd>
        <dt>算力</dt><dd>{TIER_LABEL[tier]}</dd>
      </dl>
      {ownDevices > 0 && !isAfk && (
        <p className="hint" data-testid="own-device-notice">
          你的另一台设备也在小镇里。<button type="button" className="link" onClick={() => town.setAfk(true)}>把这边交给分身</button>
        </p>
      )}
      <NetworkNotice trouble={network.trouble} />
    </section>
  );
};
