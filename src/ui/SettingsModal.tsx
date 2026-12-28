import { patchTown, useTownStore } from '../state/useTownStore';
import { Modal } from './Modal';
import { AiSettings } from './settings/AiSettings';
import { IdentitySettings } from './settings/IdentitySettings';
import { NetworkSettings } from './settings/NetworkSettings';
import { PeerSettings } from './settings/PeerSettings';
import { PolicySettings } from './settings/PolicySettings';
import { RentalSettings } from './settings/RentalSettings';
import { ViewSettings } from './settings/ViewSettings';
import { t } from '../i18n';

const TABS = [
  { id: 'view', label: t('画面与操作'), Panel: ViewSettings },
  { id: 'identity', label: t('身份'), Panel: IdentitySettings },
  { id: 'peers', label: t('居民'), Panel: PeerSettings },
  { id: 'policy', label: t('信任与调度'), Panel: PolicySettings },
  { id: 'ai', label: t('智能体'), Panel: AiSettings },
  { id: 'rental', label: t('算力出租'), Panel: RentalSettings },
  { id: 'network', label: t('网络与数据'), Panel: NetworkSettings },
] as const;

export const SettingsModal = () => {
  const active = useTownStore((s) => s.settingsTab);
  const { Panel } = TABS.find((t) => t.id === active)!;
  return (
    <Modal title={t('设置')}>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-pressed={t.id === active} onClick={() => patchTown({ settingsTab: t.id })}>{t.label}</button>
        ))}
      </nav>
      <Panel />
    </Modal>
  );
};
