import { patchTown, useTownStore } from '../state/useTownStore';
import { Modal } from './Modal';
import { AiSettings } from './settings/AiSettings';
import { IdentitySettings } from './settings/IdentitySettings';
import { NetworkSettings } from './settings/NetworkSettings';
import { PeerSettings } from './settings/PeerSettings';
import { PolicySettings } from './settings/PolicySettings';
import { ViewSettings } from './settings/ViewSettings';

const TABS = [
  { id: 'view', label: '画面与操作', Panel: ViewSettings },
  { id: 'identity', label: '身份', Panel: IdentitySettings },
  { id: 'peers', label: '居民', Panel: PeerSettings },
  { id: 'policy', label: '信任与调度', Panel: PolicySettings },
  { id: 'ai', label: '智能体', Panel: AiSettings },
  { id: 'network', label: '网络与数据', Panel: NetworkSettings },
] as const;

export const SettingsModal = () => {
  const active = useTownStore((s) => s.settingsTab);
  const { Panel } = TABS.find((t) => t.id === active)!;
  return (
    <Modal title="设置">
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-pressed={t.id === active} onClick={() => patchTown({ settingsTab: t.id })}>{t.label}</button>
        ))}
      </nav>
      <Panel />
    </Modal>
  );
};
