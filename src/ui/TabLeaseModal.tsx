import { patchTown, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

export interface TabLeaseModalProps {
  onTakeOver: () => void;
  onWatchObserver: () => void;
  onJoinGuest: () => void;
}

/** Calm non-blocking prompt shown when a second browser tab opens the same `masterId`. */
export const TabLeaseModal = ({ onTakeOver, onWatchObserver, onJoinGuest }: TabLeaseModalProps) => {
  const leaseMode = useTownStore((s) => s.tabLeaseMode);
  if (leaseMode !== 'conflict') return null;

  return (
    <div className="lease-backdrop" role="dialog" aria-modal="true" aria-label={t('多标签页提示')}>
      <section className="card lease-card">
        <h2>{t('你已在另一个标签页打开 TabTown')}</h2>
        <p className="hint">{t('为避免同一身份分身冲突或瞬移，请选择此标签页的进入方式：')}</p>
        <div className="stack lease-actions">
          <button
            type="button"
            className="primary"
            onClick={() => {
              onTakeOver();
              patchTown({ tabLeaseMode: 'active' });
            }}
          >
            {t('在此标签页接管角色')}
          </button>
          <button
            type="button"
            onClick={() => {
              onWatchObserver();
              patchTown({ tabLeaseMode: 'observer', cameraMode: 'overview', viewMode: 'observer', isFirstPerson: false });
            }}
          >
            {t('以只读观察者模式观看')}
          </button>
          <button type="button" onClick={onJoinGuest}>
            {t('以临时访客身份加入')}
          </button>
        </div>
      </section>
    </div>
  );
};
