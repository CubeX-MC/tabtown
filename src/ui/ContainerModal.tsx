import { useEffect } from 'react';
import type { ItemSlot } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { keyLabel } from '../state/keymap';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { ITEM_VISUALS } from '../world/itemCatalog';
import { isArtifactStageInputElement } from '../world/directActions';

const slotLabel = (slot: ItemSlot | null): string => {
  if (!slot) return '';
  if (slot.kind === 'artifact') return slot.name;
  return slot.relic?.title ?? slot.label ?? ITEM_VISUALS[slot.itemId]?.label ?? t('物品');
};

const slotQty = (slot: ItemSlot | null): number =>
  slot?.kind === 'item' ? slot.qty : 1;

/** Dual-pane backpack <-> container transfer modal (deposit and withdraw use shared-container writes). */
export const ContainerModal = () => {
  const town = useTown();
  const containerId = useTownStore((s) => s.containerModalId);
  const container = useTownStore((s) => (s.containerModalId ? s.containers.find((c) => c.id === s.containerModalId) : undefined));
  const inventory = useTownStore((s) => s.inventory);

  useEffect(() => {
    if (!containerId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code !== 'Escape') return;
      if (isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      patchTown({ containerModalId: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [containerId]);

  if (!containerId || !container) return null;
  const close = () => patchTown({ containerModalId: null });
  const name = container.kind === 'lockbox' ? t('铁锁箱') : t('木箱');
  const act = (err: string | null) => { if (err) showToast(err); };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('容器')}
      data-testid="container-modal"
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="relic-modal container-modal">
        <div className="relic-header">
          <div className="relic-title-row">
            <span className="relic-icon" aria-hidden="true">📦</span>
            <div>
              <div className="inspector-title">
                <h2>{name}</h2>
                <em className="mini-pill">{container.slots.filter(Boolean).length}/{container.capacity}</em>
              </div>
              <div className="relic-sub">{t('从背包点击物品存入，点击箱内物品取回')}</div>
            </div>
          </div>
          <button type="button" className="panel-close-btn relic-close" onClick={close} aria-label={t('关闭')}>
            <span className="close-x" aria-hidden="true">×</span>
            <kbd>{keyLabel('cancel')}</kbd>
          </button>
        </div>

        <div className="container-panes">
          <section className="container-pane" aria-label={t('背包物品')}>
            <h3>{t('背包')}</h3>
            <div className="container-grid" data-testid="container-backpack-grid">
              {inventory.slots.map((slot, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`container-slot ${slot ? 'filled' : 'empty'}`}
                  disabled={!slot}
                  data-testid={`container-backpack-slot-${idx}`}
                  title={slot ? slotLabel(slot) : t('空槽位')}
                  onClick={() => act(town.containerDeposit(container.id, idx))}
                >
                  <span className="slot-idx">{idx + 1}</span>
                  {slot ? (
                    <>
                      <span className="slot-relic-title">{slotLabel(slot)}</span>
                      {slotQty(slot) > 1 && <small className="container-qty">×{slotQty(slot)}</small>}
                    </>
                  ) : <span className="slot-empty">{t('空槽位')}</span>}
                </button>
              ))}
            </div>
          </section>

          <section className="container-pane" aria-label={t('容器物品')}>
            <h3>{t('容器物品')}</h3>
            <div className="container-grid" data-testid="container-storage-grid">
              {container.slots.map((slot, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`container-slot ${slot ? 'filled' : 'empty'}`}
                  disabled={!slot}
                  data-testid={`container-storage-slot-${idx}`}
                  title={slot ? slotLabel(slot) : t('空槽位')}
                  onClick={() => act(town.containerWithdraw(container.id, idx))}
                >
                  <span className="slot-idx">{idx + 1}</span>
                  {slot ? (
                    <>
                      <span className="slot-relic-title">{slotLabel(slot)}</span>
                      {slotQty(slot) > 1 && <small className="container-qty">×{slotQty(slot)}</small>}
                    </>
                  ) : <span className="slot-empty">{t('空槽位')}</span>}
                </button>
              ))}
            </div>
          </section>
        </div>

        <p className="panel-key-hints">
          <kbd>{keyLabel('cancel')}</kbd>{t('关闭')}
        </p>
      </div>
    </div>
  );
};
