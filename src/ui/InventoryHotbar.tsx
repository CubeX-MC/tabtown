import { useEffect, useRef, useState } from 'react';
import { CRAFT_RECIPES, heldItemOf, type CraftableItemId, type ItemId } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { itemName } from '../app/itemCopy';
import { t } from '../i18n';
import { keyCombo, keyLabel } from '../state/keymap';
import { isInputFocused } from '../state/ux';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { ITEM_VISUALS } from '../world/itemCatalog';

const CRAFT_LIST: readonly CraftableItemId[] = ['lantern', 'hammer', 'crowbar', 'sign_banner', 'crate', 'lockbox', 'iron_key', 'bearer_token'];

/** Crisp inline SVG silhouette icons for every physical inventory item. */
export const ItemSvgIcon = ({ id, color, secondary, outline }: { id: ItemId; color: string; secondary: string; outline: string }) => {
  switch (id) {
    case 'timber':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="9" width="16" height="7" rx="3" fill={color} stroke={outline} strokeWidth="1.6" /><circle cx="7" cy="12.5" r="2.6" fill={secondary} stroke={outline} strokeWidth="1.3" /></svg>;
    case 'stone':
      return <svg viewBox="0 0 24 24" className="item-svg"><polygon points="5,15 7,8 14,6 19,10 18,17 10,18" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><polygon points="7,8 14,6 15,11 9,12" fill={secondary} opacity="0.6" /></svg>;
    case 'clay':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 14c0-4 3-7 7-7s7 3 7 7-2 4-7 4-7-1-7-4Z" fill={color} stroke={outline} strokeWidth="1.6" /><ellipse cx="10" cy="11" rx="2.5" ry="1.4" fill={secondary} /></svg>;
    case 'prism_shard':
      return <svg viewBox="0 0 24 24" className="item-svg"><polygon points="12,3 18,11 12,21 6,11" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><polygon points="12,3 15,11 12,15 9,11" fill={secondary} /></svg>;
    case 'wild_pigment':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M8 7h8l2 9c0 3-2.5 4-6 4s-6-1-6-4l2-9Z" fill={color} stroke={outline} strokeWidth="1.6" /><path d="M9 7l3-3 3 3" fill="none" stroke={outline} strokeWidth="1.6" /></svg>;
    case 'iron_scrap':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 16l4-8h6l4 4-3 6H8Z" fill={color} stroke={outline} strokeWidth="1.6" strokeLinejoin="round" /><path d="M9 11h5" stroke={secondary} strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case 'lantern':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M9 6a3 3 0 0 1 6 0" fill="none" stroke={outline} strokeWidth="1.6" /><rect x="7" y="7" width="10" height="12" rx="2.5" fill={color} stroke={outline} strokeWidth="1.6" /><rect x="9.5" y="10" width="5" height="6" rx="1" fill={secondary} /></svg>;
    case 'hammer':
      return <svg viewBox="0 0 24 24" className="item-svg"><line x1="12" y1="9" x2="12" y2="20" stroke={color} strokeWidth="3.2" strokeLinecap="round" /><rect x="6" y="4" width="12" height="6" rx="1.6" fill={secondary} stroke={outline} strokeWidth="1.5" /></svg>;
    case 'crowbar':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 19 15 6c1.5-2 4-1.5 4 .5" fill="none" stroke={color} strokeWidth="3.2" strokeLinecap="round" /><path d="M6 19 15 6" fill="none" stroke={outline} strokeWidth="1" /></svg>;
    case 'sign_banner':
      return <svg viewBox="0 0 24 24" className="item-svg"><line x1="7" y1="4" x2="7" y2="20" stroke={outline} strokeWidth="2" strokeLinecap="round" /><path d="M8 5h11l-2.5 4 2.5 4H8Z" fill={color} stroke={outline} strokeWidth="1.5" strokeLinejoin="round" /></svg>;
    case 'crate':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="6" width="16" height="13" rx="2" fill={color} stroke={outline} strokeWidth="1.6" /><line x1="4" y1="11" x2="20" y2="11" stroke={outline} strokeWidth="1.4" /><line x1="12" y1="6" x2="12" y2="19" stroke={secondary} strokeWidth="1.6" /></svg>;
    case 'lockbox':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="7" width="16" height="12" rx="2" fill={color} stroke={outline} strokeWidth="1.6" /><rect x="10" y="11" width="4" height="4.5" rx="1" fill={secondary} stroke={outline} strokeWidth="1.2" /></svg>;
    case 'iron_key':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="8" cy="12" r="3.8" fill={color} stroke={outline} strokeWidth="1.6" /><path d="M12 12h8m-2 0v3m-3-3v2.5" stroke={outline} strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case 'bearer_token':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="7.5" fill={color} stroke={outline} strokeWidth="1.6" /><polygon points="12,7 14,11 18,12 14,13 12,17 10,13 6,12 10,11" fill={secondary} /></svg>;
    case 'wheat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M12 20V8" stroke={outline} strokeWidth="1.6" /><path d="M12 8c-3-1-4-4-4-4s3 0 4 3c1-3 4-3 4-3s-1 3-4 4Z" fill={color} stroke={outline} strokeWidth="1.2" /><path d="M12 12c-3-1-4-3.5-4-3.5S11 9 12 11.5C13 9 16 8.5 16 8.5S15 11 12 12Z" fill={secondary} /></svg>;
    case 'wheat_seed':
      return <svg viewBox="0 0 24 24" className="item-svg"><ellipse cx="9" cy="13" rx="3.2" ry="4.4" fill={color} stroke={outline} strokeWidth="1.4" /><ellipse cx="15" cy="12" rx="3" ry="4.2" fill={secondary} stroke={outline} strokeWidth="1.4" /></svg>;
    case 'herb':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M12 20c0-8 6-12 6-12s-1 8-6 12Z" fill={color} stroke={outline} strokeWidth="1.4" /><path d="M12 20C12 12 6 8 6 8s1 8 6 12Z" fill={secondary} stroke={outline} strokeWidth="1.4" /></svg>;
    case 'herb_seed':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="3.2" fill={color} stroke={outline} strokeWidth="1.4" /><circle cx="8" cy="15" r="2.2" fill={secondary} /><circle cx="16" cy="15" r="2.2" fill={secondary} /></svg>;
    case 'berry':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="9" cy="13" r="3.4" fill={color} stroke={outline} strokeWidth="1.4" /><circle cx="15" cy="13.5" r="3.2" fill={secondary} stroke={outline} strokeWidth="1.3" /><circle cx="12" cy="9" r="2.8" fill={color} stroke={outline} strokeWidth="1.3" /></svg>;
    case 'egg':
      return <svg viewBox="0 0 24 24" className="item-svg"><ellipse cx="12" cy="13" rx="5.2" ry="6.6" fill={color} stroke={outline} strokeWidth="1.5" /><ellipse cx="10.5" cy="11" rx="1.6" ry="2.2" fill={secondary} /></svg>;
    case 'wool':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="6.4" fill={color} stroke={outline} strokeWidth="1.5" /><circle cx="9" cy="11" r="2.4" fill={secondary} /><circle cx="15" cy="12.5" r="2.2" fill={secondary} /></svg>;
    case 'raw_meat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 14c0-5 4-8 8-7 3 .6 5 3.4 4.4 6.2C17.6 16.6 14 19 10.5 18.4 8 18 6 16.4 6 14Z" fill={color} stroke={outline} strokeWidth="1.5" /><circle cx="14.5" cy="11" r="1.5" fill={secondary} /></svg>;
    case 'cooked_meat':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M6 14c0-5 4-8 8-7 3 .6 5 3.4 4.4 6.2C17.6 16.6 14 19 10.5 18.4 8 18 6 16.4 6 14Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M9 13h6" stroke={secondary} strokeWidth="1.6" strokeLinecap="round" /></svg>;
    case 'bread':
      return <svg viewBox="0 0 24 24" className="item-svg"><path d="M5 13c0-4 3-7 7-7s7 3 7 7v3H5v-3Z" fill={color} stroke={outline} strokeWidth="1.5" /><path d="M8 12h8" stroke={secondary} strokeWidth="1.5" strokeLinecap="round" /></svg>;
    case 'bandage':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="5" y="9" width="14" height="6" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="10" y="9" width="4" height="6" fill={secondary} /></svg>;
    case 'book_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="5" y="4" width="14" height="16" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="5" y="4" width="3.5" height="16" rx="1" fill={outline} opacity="0.45" /><line x1="10.5" y1="8.5" x2="16" y2="8.5" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" /><line x1="10.5" y1="12" x2="16" y2="12" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case 'disc_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="8" fill="#2b2625" stroke={outline} strokeWidth="1.4" /><circle cx="12" cy="12" r="5.5" fill="none" stroke="#524a46" strokeWidth="0.7" /><circle cx="12" cy="12" r="3" fill={secondary} /><circle cx="12" cy="12" r="1" fill="#f4efe4" /></svg>;
    case 'floppy_relic':
      return <svg viewBox="0 0 24 24" className="item-svg"><rect x="4" y="4" width="16" height="16" rx="2" fill={color} stroke={outline} strokeWidth="1.5" /><rect x="7" y="4" width="10" height="5" rx="1" fill={secondary} /><rect x="6.5" y="12" width="11" height="6" rx="1" fill="#f4efe4" /></svg>;
    default:
      return <svg viewBox="0 0 24 24" className="item-svg"><circle cx="12" cy="12" r="7" fill={color} stroke={outline} strokeWidth="1.6" /><circle cx="12" cy="12" r="3" fill={secondary} /></svg>;
  }
};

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
          <div className="craft-grid">
            {CRAFT_LIST.map((id) => {
              const vis = ITEM_VISUALS[id];
              const cost = Object.entries(CRAFT_RECIPES[id].ingredients).map(([k, v]) => `${itemName(k as ItemId)}×${v}`).join(' · ');
              return (
                <button key={id} type="button" title={cost} className="craft-btn" onClick={() => act(() => town.craftItem(id))}>
                  <ItemSvgIcon id={id} color={vis.primary} secondary={vis.secondary} outline={vis.outline} />
                  <span>{itemName(id)}</span>
                  <small>{cost}</small>
                </button>
              );
            })}
          </div>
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
