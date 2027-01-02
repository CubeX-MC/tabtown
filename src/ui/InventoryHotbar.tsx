import { useEffect, useRef, useState } from 'react';
import { heldItemOf } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { itemName } from '../app/itemCopy';
import { t } from '../i18n';
import { keyCombo, keyLabel } from '../state/keymap';
import { isInputFocused } from '../state/ux';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { ITEM_VISUALS } from '../world/itemCatalog';
import { ItemSvgIcon } from './ItemGlyph';
import { RecipeBook } from './RecipeBook';

/**
 * Decluttered 8-slot frosted hotbar with inline SVG icons, micro-sculpture badge,
 * tucked 4px stamina/poise micro-bars, auto-fading item name pill, right-click to eat, and a craft button.
 */
export const InventoryHotbar = () => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const stamina = useTownStore((s) => s.stamina);
  const poise = useTownStore((s) => s.poise);
  const staggeredUntil = useTownStore((s) => s.staggeredUntil);
  const craftOpen = useTownStore((s) => s.isCraftOpen);
  const [pillText, setPillText] = useState('');
  const [pillSeq, setPillSeq] = useState(0);
  const pillTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const prevSlot = useRef(inv.heldSlot);
  const held = heldItemOf(inv);
  const isStaggered = Date.now() < staggeredUntil;
  const vitalsFull = !isStaggered && stamina >= 98 && poise >= 98;

  const flashPill = (slotIdx: number) => {
    const slot = inv.slots[slotIdx];
    const name = slot
      ? (slot.kind === 'item' ? (slot.relic?.title ?? slot.label ?? itemName(slot.itemId)) : slot.name)
      : '';
    if (!name) return;
    setPillText(name);
    setPillSeq((n) => n + 1);
    clearTimeout(pillTimer.current);
    pillTimer.current = setTimeout(() => setPillText(''), 1500);
  };

  useEffect(() => {
    if (prevSlot.current !== inv.heldSlot) {
      prevSlot.current = inv.heldSlot;
      flashPill(inv.heldSlot);
      const slot = inv.slots[inv.heldSlot];
      if (!slot) setPillText('');
    }
  });
  useEffect(() => () => clearTimeout(pillTimer.current), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useTownStore.getState();
      if (
        isInputFocused(e.target, document.activeElement, st.panel)
        || st.stationModalId
        || st.mediaStationId
        || st.containerModalId
        || st.inspectedArtifactId
        || st.inspectedRelicId
        || st.isArchiveMintOpen
        || st.isChronicleOpen
        || e.ctrlKey
        || e.metaKey
        || e.altKey
      ) return;
      if (e.code.startsWith('Digit')) {
        const idx = Number(e.code.slice(5)) - 1;
        if (idx >= 0 && idx < inv.capacity) {
          e.preventDefault();
          town.equipSlot(idx);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inv.capacity, town]);

  const act = (fn: () => string | null) => {
    const err = fn();
    if (err) showToast(err);
  };

  return (
    <div className="inventory-dock">
      {pillText && <div key={pillSeq} className="item-name-pill" role="status">{pillText}</div>}

      {craftOpen && (
        <div className="card craft-popover" aria-label={t('合成')}>
          <div className="craft-head">
            <strong>{t('背包 / 合成')}</strong>
            <div className="row">
              {held?.kind === 'item' && (held.itemId === 'crate' || held.itemId === 'lockbox') && (
                <button type="button" onClick={() => act(() => town.placeContainer(inv.heldSlot))}>{t('放置箱子')}</button>
              )}
              {held && (
                <button type="button" onClick={() => act(() => (
                  held.kind === 'artifact'
                    ? town.placeCarriedArtifact(inv.heldSlot)
                    : held.relic
                      ? town.placeRelicArtifact(inv.heldSlot)
                      : town.dropItem(inv.heldSlot)
                ))}>
                  {held.kind === 'artifact' || held.relic ? t('放置') : t('丢下')} <kbd>{keyLabel('drop')}</kbd>
                </button>
              )}
              <button type="button" className="panel-close-btn" aria-label={t('关闭')} onClick={() => patchTown({ isCraftOpen: false })}>× <kbd>{keyCombo('inventory', 'cancel')}</kbd></button>
            </div>
          </div>
          <RecipeBook />
        </div>
      )}

      <div className="hotbar-shell card" role="toolbar" aria-label={t('背包')}>
        {/* Sleek 4px micro-bars neatly tucked along the top edge (dimmed when full) */}
        <div className={`vital-micro ${vitalsFull ? 'dim' : ''}`} aria-hidden="true">
          <span className="vital-track"><i style={{ width: `${Math.round(stamina)}%`, background: '#6a9e67' }} /></span>
          <span className="vital-track"><i style={{ width: `${Math.round(poise)}%`, background: isStaggered ? '#d95b4c' : '#e0b153' }} /></span>
        </div>

        <div className="hotbar-slots">
          {inv.slots.map((slot, idx) => {
            const active = idx === inv.heldSlot;
            const vis = slot?.kind === 'item' ? ITEM_VISUALS[slot.itemId] : null;
            return (
              <button
                key={idx}
                type="button"
                className={`hotbar-slot ${active ? 'active' : ''}`}
                aria-pressed={active}
                title={slot ? (slot.kind === 'item' ? `${slot.relic?.title ?? slot.label ?? itemName(slot.itemId)} ×${slot.qty}` : slot.name) : `${idx + 1}`}
                onClick={() => { town.equipSlot(idx); flashPill(idx); }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  town.equipSlot(idx);
                  const err = town.consumeHeld();
                  if (err) showToast(err);
                }}
              >
                <span className="slot-key">{idx + 1}</span>
                {slot?.kind === 'item' && vis && (
                  <>
                    <ItemSvgIcon id={slot.itemId} color={vis.primary} secondary={vis.secondary} outline={vis.outline} />
                    {slot.qty > 1 && <span className="slot-count">{slot.qty}</span>}
                  </>
                )}
                {slot?.kind === 'artifact' && (
                  <>
                    <svg viewBox="0 0 24 24" className="item-svg">
                      <polygon points="12,4 20,8.5 20,16 12,20 4,16 4,8.5" fill="#7ec4bd" stroke="#3b2d23" strokeWidth="1.6" strokeLinejoin="round" />
                      <polyline points="4,8.5 12,13 20,8.5" fill="none" stroke="#3b2d23" strokeWidth="1.3" />
                      <line x1="12" y1="13" x2="12" y2="20" stroke="#3b2d23" strokeWidth="1.3" />
                    </svg>
                    <span className="micro-badge" title={t('微雕物件')}>3D</span>
                  </>
                )}
              </button>
            );
          })}
          <button
            type="button"
            className={`hotbar-craft-btn ${craftOpen ? 'active' : ''}`}
            aria-pressed={craftOpen}
            aria-label={t('合成')}
            title={t('背包 / 合成（{0}）', keyLabel('inventory'))}
            onClick={() => patchTown((s) => ({ isCraftOpen: !s.isCraftOpen }))}
          >
            <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
              <path d="M14.5 6.5 17.5 9.5M4 20l6-6m2.5-9.5a5 5 0 0 1 6.5 6.5l-4.5 4.5-6.5-6.5L12.5 4.5Z" />
            </svg>
            <kbd>{t('合成')} {keyLabel('inventory')}</kbd>
          </button>
        </div>
      </div>
    </div>
  );
};
