import { useEffect, useState } from 'react';
import { CRAFT_RECIPES, heldItemOf, type CraftableItemId } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { showToast, useTownStore } from '../state/useTownStore';
import { ITEM_VISUALS } from '../world/itemCatalog';

const CRAFT_LIST: readonly CraftableItemId[] = ['lantern', 'hammer', 'crowbar', 'sign_banner', 'crate', 'lockbox', 'iron_key', 'bearer_token'];

/**
 * Compact 8-slot physical backpack hotbar & conflict/vital strip.
 * Shared across 2D, 2.5D, and 3D views.
 */
export const InventoryHotbar = () => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const stamina = useTownStore((s) => s.stamina);
  const poise = useTownStore((s) => s.poise);
  const staggeredUntil = useTownStore((s) => s.staggeredUntil);
  const [craftOpen, setCraftOpen] = useState(false);
  const held = heldItemOf(inv);
  const isStaggered = Date.now() < staggeredUntil;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isTyping = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
      if (isTyping || useTownStore.getState().panel !== 'none' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code.startsWith('Digit')) {
        const idx = Number(e.code.slice(5)) - 1;
        if (idx >= 0 && idx < inv.capacity) town.equipSlot(idx);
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
    <div className="inventory-dock" style={{ position: 'fixed', bottom: 14, left: '50%', transform: 'translateX(-50%)', zIndex: 25, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, pointerEvents: 'auto' }}>
      {craftOpen && (
        <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 6, maxWidth: 420 }}>
          {CRAFT_LIST.map((id) => {
            const vis = ITEM_VISUALS[id];
            const cost = Object.entries(CRAFT_RECIPES[id].ingredients).map(([k, v]) => `${k}:${v}`).join(' ');
            return (
              <button key={id} type="button" title={cost} onClick={() => act(() => town.craftItem(id))} style={{ fontSize: 11, padding: '3px 7px' }}>
                <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: vis.primary, marginRight: 4 }} />
                {t(vis.label)}
              </button>
            );
          })}
        </div>
      )}

      <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', fontSize: 11 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>{t('耐力')}</span>
          <span style={{ width: 48, height: 5, background: 'rgba(58,43,34,0.2)', borderRadius: 3, overflow: 'hidden', display: 'inline-block' }}>
            <span style={{ display: 'block', width: `${Math.round(stamina)}%`, height: '100%', background: '#6a9e67' }} />
          </span>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span>{isStaggered ? t('失衡!') : t('韧性')}</span>
          <span style={{ width: 48, height: 5, background: 'rgba(58,43,34,0.2)', borderRadius: 3, overflow: 'hidden', display: 'inline-block' }}>
            <span style={{ display: 'block', width: `${Math.round(poise)}%`, height: '100%', background: isStaggered ? '#d16b5a' : '#d4a656' }} />
          </span>
        </span>
        <button type="button" onClick={() => act(() => town.gatherNearest())} style={{ fontSize: 11, padding: '2px 6px' }}>{t('采集')}</button>
        <button type="button" onClick={() => act(() => town.pickupNearest())} style={{ fontSize: 11, padding: '2px 6px' }}>{t('拾取')}</button>
        <button type="button" onClick={() => setCraftOpen((v) => !v)} style={{ fontSize: 11, padding: '2px 6px' }}>{t('合成')}</button>
        {held?.kind === 'item' && (held.itemId === 'crate' || held.itemId === 'lockbox') && (
          <button type="button" onClick={() => act(() => town.placeContainer(inv.heldSlot))} style={{ fontSize: 11, padding: '2px 6px' }}>{t('放置箱子')}</button>
        )}
        {held && (
          <button type="button" onClick={() => act(() => town.dropItem(inv.heldSlot))} style={{ fontSize: 11, padding: '2px 6px' }}>{t('丢下')}</button>
        )}
        <button type="button" onClick={() => act(() => town.strikeNearest())} style={{ fontSize: 11, padding: '2px 6px' }}>{t('挥击')}</button>
        <button type="button" onClick={() => act(() => town.damageNearest())} style={{ fontSize: 11, padding: '2px 6px' }}>{t('敲砸')}</button>
      </div>

      <div className="card" role="toolbar" aria-label={t('背包')} style={{ display: 'flex', gap: 4, padding: 5 }}>
        {inv.slots.map((slot, idx) => {
          const active = idx === inv.heldSlot;
          const vis = slot?.kind === 'item' ? ITEM_VISUALS[slot.itemId] : null;
          return (
            <button
              key={idx}
              type="button"
              aria-pressed={active}
              title={slot ? (slot.kind === 'item' ? `${vis?.label ?? slot.itemId} ×${slot.qty}` : slot.name) : `${idx + 1}`}
              onClick={() => town.equipSlot(idx)}
              style={{
                width: 38,
                height: 38,
                padding: 2,
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 6,
                border: active ? '2px solid #d4a656' : '1px solid rgba(58,43,34,0.28)',
                background: active ? 'rgba(255,244,214,0.95)' : 'rgba(248,242,229,0.82)',
                imageRendering: 'pixelated',
              }}
            >
              <span style={{ position: 'absolute', top: 1, left: 3, fontSize: 8, opacity: 0.6 }}>{idx + 1}</span>
              {slot && (
                <>
                  <span style={{ width: 14, height: 14, borderRadius: vis?.silhouette === 'crystal' ? 2 : 3, background: vis?.primary ?? '#7ea8a4', border: `2px solid ${vis?.outline ?? '#3a2b22'}`, boxShadow: vis?.emissive ? `0 0 6px ${vis.glow ?? vis.primary}` : undefined }} />
                  {slot.kind === 'item' && slot.qty > 1 && (
                    <span style={{ position: 'absolute', bottom: 0, right: 2, fontSize: 9, fontWeight: 700, color: '#3a2b22' }}>{slot.qty}</span>
                  )}
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
