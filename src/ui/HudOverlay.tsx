import { useEffect, useState } from 'react';
import { useTown } from '../app/context';
import type { TownClient } from '../app/townClient';
import type { Trouble } from '../net/reach';
import { patchTown, useTownStore, type Panel } from '../state/useTownStore';
import { PREFABS } from '../types/world';
import { STAGE_LABEL, stageOf } from '../state/decay';
import { clockLabel, WEATHER_LABEL } from '../world/dayCycle';
import { ActorCard } from './ActorCard';
import { BellModal } from './BellModal';
import { BuildToolbar } from './BuildToolbar';
import { BulletinModal } from './BulletinModal';
import { ChatPanel } from './ChatPanel';
import { ClaimsModal } from './ClaimsModal';
import { DebugPanel } from './DebugPanel';
import { Joystick } from './Joystick';
import { LandmarkModal } from './LandmarkModal';
import { NoteBoxModal } from './NoteBoxModal';
import { LibraryModal } from './LibraryModal';
import { PixelBoardModal } from './PixelBoardModal';
import { PortalModal } from './PortalModal';
import { PostcardModal } from './PostcardModal';
import { Banner, RitualHud } from './RitualHud';
import { SettingsModal } from './SettingsModal';
import { TuringStallModal } from './TuringStallModal';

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

const StatusCard = () => {
  const network = useTownStore((s) => s.network);
  const chunk = useTownStore((s) => s.chunk);
  const tier = useTownStore((s) => s.engine.tier);
  const isArbiter = useTownStore((s) => s.isArbiter);
  const time = useTownStore((s) => s.worldTime);
  const weather = useTownStore((s) => s.weather);
  const town = useTown();
  const ownDevices = useTownStore((s) => s.ownDevices);
  const isAfk = useTownStore((s) => s.isAfk);
  const alive = network.relays.filter((r) => r.alive).length;
  return (
    <section className="card status" aria-label="连接状态">
      <header>
        <strong>TabTown</strong>
        <span>{clockLabel(time)} {WEATHER_LABEL[weather]}</span>
      </header>
      <dl>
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
      {alive === 0 && <p className="warn">正在寻找公开信令源…</p>}
      <NetworkNotice trouble={network.trouble} />
    </section>
  );
};

const NEARBY_LABEL = { bulletin: '看公告板', library: '进图书馆', portal: '用传送门', gate: '穿过传送门', landmark: '看看里面', bell: '敲响钟楼', ruin: '铭记', turing: '玩图灵摊位', notebox: '玩音符盒' } as const;

const interact = (town: TownClient) => {
  const { nearby } = useTownStore.getState();
  if (nearby === 'gate') town.transit();
  else if (nearby === 'ruin') town.remember();
  else if (nearby) patchTown({ panel: nearby });
};
const togglePanel = (panel: Panel) => patchTown((s) => ({ panel: s.panel === panel ? 'none' : panel }));
const toggleMesh = () => patchTown((s) => ({ isMeshVisible: !s.isMeshVisible }));
const toggleBuild = () => patchTown((s) => ({ isBuilding: !s.isBuilding }));

const useHotkeys = () => {
  const town = useTown();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { panel, nearby, isBuilding } = useTownStore.getState();
      const isTyping = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
      if (isTyping || (panel !== 'none' && panel !== 'debug') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyE' && nearby) interact(town);
      else if (e.code === 'KeyB') toggleBuild();
      else if (e.code === 'KeyG') town.beckon();
      else if (e.code === 'Tab') toggleMesh();
      else if (e.code === 'Escape' && isBuilding) toggleBuild();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [town]);
};

const Toolbar = () => {
  const town = useTown();
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isAfk = useTownStore((s) => s.isAfk);
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const pending = useTownStore((s) => s.exchange.requests.length);
  const isDebugging = useTownStore((s) => s.panel === 'debug');
  return (
    <nav className="toolbar" aria-label="工具">
      <button type="button" aria-pressed={isAfk} title="离开时让分身替你逛小镇" onClick={() => town.setAfk(!isAfk)}>
        {isAfk ? '收回控制' : '托管给分身'}
      </button>
      <button type="button" aria-pressed={isBuilding} title="快捷键 B" onClick={toggleBuild}>建造</button>
      <button type="button" aria-pressed={isMeshVisible} title="快捷键 Tab：显示节点之间的真实连接" onClick={toggleMesh}>连接透视</button>
      <button type="button" title="快捷键 G：招呼附近的人过来" onClick={town.beckon}>招手</button>
      <button type="button" title="签发、兑付与转让承诺" onClick={() => togglePanel('claims')}>承诺函{pending > 0 && `（${pending}）`}</button>
      <button type="button" onClick={() => togglePanel('settings')}>设置</button>
      <button type="button" aria-pressed={isDebugging} title="身份标识与时间快进" onClick={() => togglePanel('debug')}>调试</button>
    </nav>
  );
};

const NearbyPrompt = () => {
  const town = useTown();
  const nearby = useTownStore((s) => s.nearby);
  const ruin = useTownStore((s) => (s.nearby === 'ruin' ? s.props.find((p) => p.id === s.nearbyId) : undefined));
  if (!nearby) return null;
  if (ruin) {
    const stage = stageOf(ruin);
    return (
      <button type="button" className="nearby primary" onClick={() => interact(town)}>
        <kbd>E</kbd> {stage === 'forgotten' ? '考古复原' : '铭记'}：{ruin.label || PREFABS[ruin.prefabId].name}{stage === 'phantom' ? '，正在从集体记忆中淡出' : `（${STAGE_LABEL[stage]}）`}
      </button>
    );
  }
  return (
    <button type="button" className="nearby primary" onClick={() => interact(town)}>
      <kbd>E</kbd> {NEARBY_LABEL[nearby]}
    </button>
  );
};

const ONBOARD_KEY = 'tabtown-onboarded-v1';
const Onboarding = () => {
  const identity = useTownStore((s) => s.identity);
  const [isOpen, setOpen] = useState(() => { try { return !localStorage.getItem(ONBOARD_KEY); } catch { return true; } });
  if (!isOpen) return null;
  const close = () => { try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 隐私模式下不强求 */ } setOpen(false); };
  return (
    <section className="card onboarding" aria-label="新手引导">
      <header><strong>欢迎来到 TabTown{identity ? `，${identity.displayName}` : ''}</strong>
      <button type="button" className="link" onClick={close}>知道了</button></header>
      <p>脚下有橙色光圈的就是你。没有后端：小镇由在场访客的浏览器共同运行。</p>
      <ul>
        <li><kbd>W A S D</kbd> 按住移动，或点击地面走过去；拖动旋转视角</li>
        <li><kbd>E</kbd> 使用附近设施，<kbd>B</kbd> 建造，<kbd>G</kbd> 招手，回车聊天</li>
        <li>点击别人看名片；触屏用右下角摇杆</li>
      </ul>
    </section>
  );
};

const Toast = () => {
  const toast = useTownStore((s) => s.toast);
  return <div className="toast-area" role="status">{toast && <p className="toast">{toast}</p>}</div>;
};

export const HudOverlay = () => {
  const panel = useTownStore((s) => s.panel);
  const isBuilding = useTownStore((s) => s.isBuilding);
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
      {isBuilding && <BuildToolbar />}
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
      {postcard && <PostcardModal key={postcard.postcard.id} delivery={postcard} />}
    </div>
  );
};
