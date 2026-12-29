import { useEffect, useMemo, useState } from 'react';
import {
  evaluateSmelterState,
  matchWorkbenchRecipe,
  WORKBENCH_RECIPES,
  type ItemStack,
} from '../../packages/core/src/protocol/stations';
import { countItemInInventory, type ItemId } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { stationOf } from '../app/survival';
import { t } from '../i18n';
import { showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { ITEM_VISUALS } from '../world/itemCatalog';
import { ItemSvgIcon } from './InventoryHotbar';

const FUEL = new Set(['timber', 'charcoal', 'stick']);
const SMELTABLE = new Set(['raw_meat', 'wheat', 'timber', 'iron_ore', 'egg']);

const Glyph = ({ itemId }: { itemId: ItemId }) => {
  const vis = ITEM_VISUALS[itemId];
  return <ItemSvgIcon id={itemId} color={vis.primary} secondary={vis.secondary} outline={vis.outline} />;
};

const Slot = ({ stack, label, onClick }: { stack: ItemStack | null; label: string; onClick: () => void }) => (
  <button type="button" className="station-slot" onClick={onClick} aria-label={label} title={label}>
    <small>{label}</small>
    {stack ? <Glyph itemId={stack.itemId} /> : <span className="slot-empty">·</span>}
    {stack && stack.qty > 1 && <span className="slot-count">×{stack.qty}</span>}
  </button>
);

const SmelterCard = ({ artifact }: { artifact: SemanticArtifact }) => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setNow(Date.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  const live = stationOf(artifact, now);
  const smelter = live.station?.kind === 'smelter' ? live.station.smelter : null;
  const view = smelter ? evaluateSmelterState(smelter, now) : null;
  const act = (fn: () => string | null) => {
    const err = fn();
    if (err) showToast(err);
  };
  const put = (slot: 'input' | 'fuel', itemId: string, qty: number) => {
    act(() => town.stationInsert(artifact.artifactId, slot, itemId, qty));
  };
  if (!view) return null;
  return (
    <div className="station-card">
      <div className="smelter-grid">
        <Slot stack={view.nextState.input} label={t('原料')} onClick={() => (view.nextState.input ? act(() => town.stationTake(artifact.artifactId, 'input')) : undefined)} />
        <div className="smelter-flame" aria-hidden="true"><i style={{ transform: `scaleY(${Math.max(0.08, view.fuelProgress01)})` }} /></div>
        <Slot stack={view.nextState.fuel} label={t('燃料')} onClick={() => (view.nextState.fuel ? act(() => town.stationTake(artifact.artifactId, 'fuel')) : undefined)} />
        <div className="smelter-arrow" aria-hidden="true"><i style={{ width: `${Math.round(view.cookProgress01 * 100)}%` }} /></div>
        <Slot stack={view.nextState.output} label={t('成品')} onClick={() => act(() => town.stationTake(artifact.artifactId, 'output'))} />
      </div>
      <div className="station-pack">
        {inv.slots.map((slot, idx) => (
          <button
            key={idx}
            type="button"
            className="station-slot"
            onClick={(e) => {
              if (!slot || slot.kind !== 'item') return;
              const qty = e.shiftKey ? slot.qty : 1;
              if (FUEL.has(slot.itemId) && !SMELTABLE.has(slot.itemId)) put('fuel', slot.itemId, qty);
              else if (SMELTABLE.has(slot.itemId) && slot.itemId !== 'timber') put('input', slot.itemId, qty);
              else if (slot.itemId === 'timber') put(e.altKey ? 'input' : 'fuel', slot.itemId, qty);
              else showToast(t('这个不能放进炉灶'));
            }}
          >
            {slot?.kind === 'item' ? <Glyph itemId={slot.itemId} /> : <span className="slot-empty">·</span>}
            {slot?.kind === 'item' && slot.qty > 1 && <span className="slot-count">×{slot.qty}</span>}
          </button>
        ))}
      </div>
    </div>
  );
};

const WorkbenchCard = ({ artifact }: { artifact: SemanticArtifact }) => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const [grid, setGrid] = useState<Array<ItemId | null>>(Array.from({ length: 9 }, () => null));
  const recipe = useMemo(() => matchWorkbenchRecipe(grid), [grid]);
  const held = inv.slots[inv.heldSlot];
  const fill = (recipeId: string) => {
    const found = WORKBENCH_RECIPES.find((r) => r.id === recipeId);
    if (!found) return;
    const next: Array<ItemId | null> = Array.from({ length: 9 }, () => null);
    if (found.shaped) found.shaped.forEach((cell, i) => { next[i] = cell; });
    else {
      let i = 0;
      for (const [id, n] of Object.entries(found.shapeless ?? {})) {
        for (let k = 0; k < (n ?? 0) && i < 9; k += 1) next[i++] = id as ItemId;
      }
    }
    setGrid(next);
  };
  const canMake = (recipeId: string) => {
    const found = WORKBENCH_RECIPES.find((r) => r.id === recipeId);
    if (!found) return false;
    const need = found.shapeless ?? found.shaped?.reduce<Partial<Record<ItemId, number>>>((acc, cell) => {
      if (cell) acc[cell] = (acc[cell] ?? 0) + 1;
      return acc;
    }, {}) ?? {};
    return Object.entries(need).every(([id, n]) => countItemInInventory(inv, id as ItemId) >= (n ?? 0));
  };
  return (
    <div className="station-card workbench-card">
      <div className="recipe-strip">
        {WORKBENCH_RECIPES.map((r) => (
          <button key={r.id} type="button" className={canMake(r.id) ? 'ready' : ''} onClick={() => fill(r.id)} title={ITEM_VISUALS[r.output]?.label ?? r.output}>
            <Glyph itemId={r.output} />
          </button>
        ))}
      </div>
      <div className="craft-nine">
        {grid.map((cell, i) => (
          <button
            key={i}
            type="button"
            className="station-slot"
            onClick={() => {
              if (cell) setGrid((g) => g.map((c, idx) => (idx === i ? null : c)));
              else if (held?.kind === 'item') setGrid((g) => g.map((c, idx) => (idx === i ? held.itemId : c)));
              else showToast(t('先拿起材料再放进格子'));
            }}
          >
            {cell ? <Glyph itemId={cell} /> : <span className="slot-empty">·</span>}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="station-output"
        disabled={!recipe || !canMake(recipe.id)}
        onClick={() => {
          if (!recipe || !canMake(recipe.id)) return;
          const err = town.craftRecipe(artifact.artifactId, recipe.id, 1);
          if (err) showToast(err);
          else setGrid(Array.from({ length: 9 }, () => null));
        }}
      >
        {recipe ? <Glyph itemId={recipe.output} /> : t('成品')}
        {recipe && <span>×{recipe.outputQty}</span>}
      </button>
      <p className="hint">{inv.slots.some(Boolean) ? t('点配方会按背包材料填入格子') : t('背包是空的')}</p>
    </div>
  );
};

export const StationModal = ({ artifact }: { artifact: SemanticArtifact }) => {
  const kind = artifact.station?.kind ?? (artifact.catalogId === 'cooking_stove' ? 'smelter' : artifact.catalogId === 'craft_workbench' ? 'workbench' : null);
  if (kind === 'smelter') return <SmelterCard artifact={artifact} />;
  if (kind === 'workbench') return <WorkbenchCard artifact={artifact} />;
  return null;
};
