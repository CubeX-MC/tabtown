import { useEffect, useMemo, useState } from 'react';
import {
  evaluateSmelterState,
  matchWorkbenchRecipe,
  WORKBENCH_RECIPES,
  type ItemStack,
} from '../../packages/core/src/protocol/stations';
import { countItemInInventory, type ItemId } from '../../packages/core/src/protocol/items';
import { useTown } from '../app/context';
import { describeCommandError } from '../app/commandCopy';
import { stationOf } from '../app/survival';
import { t } from '../i18n';
import { keyCombo, keyLabel } from '../state/keymap';
import { showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import {
  planStationInsert,
  decideStationModalKey,
  isArtifactStageInputElement,
} from '../world/directActions';
import { ITEM_VISUALS } from '../world/itemCatalog';
import { ItemSvgIcon } from './InventoryHotbar';

const Glyph = ({ itemId }: { itemId: ItemId }) => {
  const vis = ITEM_VISUALS[itemId];
  return <ItemSvgIcon id={itemId} color={vis.primary} secondary={vis.secondary} outline={vis.outline} />;
};

const Slot = ({
  stack,
  label,
  hotkey,
  ready,
  pending,
  onClick,
}: {
  stack: ItemStack | null;
  label: string;
  hotkey?: string;
  ready?: boolean;
  pending?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={`station-slot${ready ? ' ready' : ''}${pending ? ' pending' : ''}`}
    onClick={onClick}
    aria-busy={pending || undefined}
    aria-disabled={pending || undefined}
    aria-label={label}
    title={label}
  >
    <small>{pending ? t('领取中…') : label}</small>
    {stack ? <Glyph itemId={stack.itemId} /> : <span className="slot-empty">·</span>}
    {stack && stack.qty > 1 && <span className="slot-count">×{stack.qty}</span>}
    {hotkey && !pending && <kbd className="slot-hotkey">{hotkey}</kbd>}
  </button>
);

const SmelterCard = ({ artifact, onClose }: { artifact: SemanticArtifact; onClose?: () => void }) => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const pending = useTownStore((s) => Boolean(s.pendingOutputClaims[artifact.artifactId]));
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
    if (err) showToast(describeCommandError(err, t('使用')));
  };
  const insertFromPack = (idx: number, opts?: { shiftKey?: boolean; altKey?: boolean }) => {
    const slot = inv.slots[idx];
    if (!slot || slot.kind !== 'item') return;
    const plan = planStationInsert(slot.itemId, { altKey: opts?.altKey });
    if (!plan) {
      showToast(t('这个不能放进炉灶'));
      return;
    }
    // Flour bakes deterministically: exactly 1 flour -> 1 bread per action (Shift does not batch).
    if (plan.type === 'bake') {
      act(() => town.bakeBread(artifact.artifactId));
      return;
    }
    const qty = opts?.shiftKey ? slot.qty : 1;
    act(() => town.stationInsert(artifact.artifactId, plan.slot, slot.itemId, qty));
  };
  const collectOutput = () => {
    if (!view?.nextState.output || pending) return;
    // P1-9：领取进入收敛窗口时按钮显示“领取中…”，结果落地后由 toast 明确告知。
    const res = town.stationTakeOutput(artifact.artifactId);
    if (res.error) showToast(res.error);
  };

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey) return;
      const isTyping = isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement);
      const decision = decideStationModalKey(e.code, { isTyping, slotCount: inv.slots.length });
      if (decision.type === 'noop') return;
      e.preventDefault();
      e.stopPropagation();
      if (decision.type === 'close') onClose();
      else if (decision.type === 'slot') insertFromPack(decision.slotIndex, { shiftKey: e.shiftKey, altKey: e.altKey });
      else if (decision.type === 'collect_output') collectOutput();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!view) return null;
  const outputReady = !!view.nextState.output;
  return (
    <div className="station-card">
      <div className="smelter-grid">
        <Slot stack={view.nextState.input} label={t('原料')} onClick={() => (view.nextState.input ? act(() => town.stationTake(artifact.artifactId, 'input')) : undefined)} />
        <div className="smelter-flame" aria-hidden="true"><i style={{ transform: `scaleY(${Math.max(0.08, view.fuelProgress01)})` }} /></div>
        <Slot stack={view.nextState.fuel} label={t('燃料')} onClick={() => (view.nextState.fuel ? act(() => town.stationTake(artifact.artifactId, 'fuel')) : undefined)} />
        <div className="smelter-arrow" aria-hidden="true"><i style={{ width: `${Math.round(view.cookProgress01 * 100)}%` }} /></div>
        <Slot
          stack={view.nextState.output}
          label={t('成品')}
          ready={outputReady}
          pending={pending}
          hotkey={outputReady ? keyLabel('stationConfirm') : undefined}
          onClick={collectOutput}
        />
      </div>
      <div className="station-pack" role="group" aria-label={t('背包')}>
        {inv.slots.map((slot, idx) => (
          <button
            key={idx}
            type="button"
            className="station-slot"
            title={slot?.kind === 'item' ? `${ITEM_VISUALS[slot.itemId]?.label ?? slot.itemId} ×${slot.qty}` : `${idx + 1}`}
            onClick={(e) => insertFromPack(idx, { shiftKey: e.shiftKey, altKey: e.altKey })}
          >
            <span className="slot-key">{idx + 1}</span>
            {slot?.kind === 'item' ? <Glyph itemId={slot.itemId} /> : <span className="slot-empty">·</span>}
            {slot?.kind === 'item' && slot.qty > 1 && <span className="slot-count">×{slot.qty}</span>}
          </button>
        ))}
      </div>
      <p className="panel-key-hints">
        <kbd>{keyLabel('stationSlotRange')}</kbd>{t('放入材料')} · <kbd>{keyLabel('stationConfirm')}</kbd>{t('收取成品')} · <kbd>{keyCombo('inventory', 'cancel')}</kbd>{t('关闭')}
      </p>
    </div>
  );
};

const WorkbenchCard = ({ artifact, onClose }: { artifact: SemanticArtifact; onClose?: () => void }) => {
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
  const craftNow = () => {
    if (!recipe || !canMake(recipe.id)) return;
    const err = town.craftRecipe(artifact.artifactId, recipe.id, 1);
    if (err) showToast(describeCommandError(err, t('制作')));
    else setGrid(Array.from({ length: 9 }, () => null));
  };
  const insertFromPack = (idx: number) => {
    const slot = inv.slots[idx];
    if (!slot || slot.kind !== 'item') return;
    const emptyIdx = grid.findIndex((c) => c === null);
    if (emptyIdx < 0) return;
    setGrid((g) => g.map((c, i) => (i === emptyIdx ? slot.itemId : c)));
  };

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const isTyping = isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement);
      const decision = decideStationModalKey(e.code, { isTyping, slotCount: inv.slots.length });
      if (decision.type === 'noop') return;
      e.preventDefault();
      e.stopPropagation();
      if (decision.type === 'close') onClose();
      else if (decision.type === 'slot') insertFromPack(decision.slotIndex);
      else if (decision.type === 'collect_output') craftNow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const craftReady = !!recipe && canMake(recipe.id);
  return (
    <div className="station-card workbench-card">
      <div className="recipe-strip">
        {WORKBENCH_RECIPES.map((r) => (
          <button key={r.id} type="button" className={canMake(r.id) ? 'ready' : ''} onClick={() => fill(r.id)} title={ITEM_VISUALS[r.output]?.label ?? r.output}>
            <Glyph itemId={r.output} />
          </button>
        ))}
      </div>
      <div className="workbench-row">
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
          className={`station-output${craftReady ? ' ready' : ''}`}
          disabled={!craftReady}
          onClick={craftNow}
        >
          {recipe ? <Glyph itemId={recipe.output} /> : t('成品')}
          {recipe && <span>×{recipe.outputQty}</span>}
          {craftReady && <kbd className="slot-hotkey">{keyLabel('stationConfirm')}</kbd>}
        </button>
      </div>
      <p className="hint">{inv.slots.some(Boolean) ? t('点配方会按背包材料填入格子') : t('背包是空的')}</p>
      <p className="panel-key-hints">
        <kbd>{keyLabel('stationSlotRange')}</kbd>{t('填入材料')} · <kbd>{keyLabel('stationConfirm')}</kbd>{t('合成制作')} · <kbd>{keyCombo('inventory', 'cancel')}</kbd>{t('关闭')}
      </p>
    </div>
  );
};

export const StationModal = ({ artifact, onClose }: { artifact: SemanticArtifact; onClose?: () => void }) => {
  const kind = artifact.station?.kind ?? (artifact.catalogId === 'cooking_stove' ? 'smelter' : artifact.catalogId === 'craft_workbench' ? 'workbench' : null);
  if (kind === 'smelter') return <SmelterCard artifact={artifact} onClose={onClose} />;
  if (kind === 'workbench') return <WorkbenchCard artifact={artifact} onClose={onClose} />;
  return null;
};
