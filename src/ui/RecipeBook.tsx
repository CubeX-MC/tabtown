import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { ITEM_SPECS, type ActorInventory, type ItemId } from '../../packages/core/src/protocol/items';
import {
  ingredientStatus, isEntryReady, maxCraftable, planCraft, RECIPE_BOOK, recipesFor, type RecipeEntry, type RecipeSource,
} from '../../packages/core/src/protocol/recipeBook';
import { useTown } from '../app/context';
import { itemName } from '../app/itemCopy';
import { craftFromBook, gatherHint, nearestStation, stationKindFor, type BookStation, type BookStationKind } from '../app/recipeCrafting';
import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { ItemGlyph } from './ItemGlyph';

export interface OpenedStation { kind: BookStationKind; artifactId: string }
type Tab = 'all' | 'food' | 'tool' | 'material';
const ONLY_READY_KEY = 'tabtown-recipe-book-ready';
const POSITION_POLL_MS = 400;
const STOVE_BATCH_MAX = 8;

const tabOf = (itemId: ItemId): Tab => {
  const { category } = ITEM_SPECS[itemId];
  if (category === 'food' || category === 'medical') return 'food';
  return category === 'resource' || category === 'material' || category === 'fuel' ? 'material' : 'tool';
};
const sourceLabel = (source: RecipeSource): string => {
  if (source === 'hand') return t('徒手');
  if (source === 'workbench') return t('工作台');
  return source === 'oven' ? t('炉灶 · 不用燃料') : t('炉灶 · 要燃料');
};
/** 同一设施有几种做法时，用材料区分开。 */
const wayLabel = (entry: RecipeEntry, ways: readonly RecipeEntry[]): string => {
  const label = sourceLabel(entry.source);
  if (ways.filter((e) => e.source === entry.source).length < 2) return label;
  return `${label} · ${(Object.keys(entry.ingredients) as ItemId[]).map((id) => itemName(id)).join('+')}`;
};
const readOnlyReady = (): boolean => { try { return localStorage.getItem(ONLY_READY_KEY) === '1'; } catch { return false; } };
const saveOnlyReady = (on: boolean): void => { try { localStorage.setItem(ONLY_READY_KEY, on ? '1' : '0'); } catch { /* 隐私模式下只在本次有效 */ } };

/** 玩家走动时刷新与设施的距离；位置不进 store，所以低频轮询。 */
const useStations = (opened?: OpenedStation): Record<BookStationKind, BookStation | null> => {
  const town = useTown();
  const artifacts = useTownStore((s) => s.artifacts);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), POSITION_POLL_MS);
    return () => clearInterval(timer);
  }, []);
  const find = (kind: BookStationKind) => nearestStation(artifacts, town.self.pos, kind, opened?.kind === kind ? opened.artifactId : undefined);
  return { workbench: find('workbench'), smelter: find('smelter') };
};

const maxOf = (inv: ActorInventory, entry: RecipeEntry, hasFuel: boolean): number => {
  if (entry.source === 'hand' || entry.source === 'workbench') return maxCraftable(inv, entry);
  if (!isEntryReady(inv, entry, hasFuel)) return 0;
  if (entry.source === 'oven') return 1;
  return Math.min(STOVE_BATCH_MAX, ...ingredientStatus(inv, entry).map((s) => Math.floor(s.have / s.need)));
};

const Ingredient = ({ itemId, need, have, onOpen }: { itemId: ItemId; need: number; have: number; onOpen: (id: ItemId) => void }) => {
  const hint = gatherHint(itemId);
  const hasRecipe = recipesFor(itemId).length > 0;
  return (
    <li className={have >= need ? 'enough' : 'short'}>
      <button type="button" disabled={!hasRecipe} onClick={() => onOpen(itemId)} title={hasRecipe ? t('看 {0} 怎么做', itemName(itemId)) : hint ?? itemName(itemId)}>
        <ItemGlyph itemId={itemId} />
        <span>{itemName(itemId)}</span>
        <b>{have}/{need}</b>
      </button>
      {have < need && <small>{hint ?? (hasRecipe ? t('点它看做法') : '')}</small>}
    </li>
  );
};

const PatternGrid = ({ grid }: { grid: ReadonlyArray<ItemId | null> }) => (
  <div className="recipe-pattern" aria-hidden="true">
    {grid.map((cell, i) => <span key={i}>{cell && <ItemGlyph itemId={cell} />}</span>)}
  </div>
);

const ChainNote = ({ inv, entry, count }: { inv: ActorInventory; entry: RecipeEntry; count: number }) => {
  const res = planCraft(inv, entry, count);
  if (!res.ok || res.plan.steps.length < 2) return null;
  const steps = res.plan.steps.slice(0, -1).map((s) => `${itemName(s.entry.output)}×${s.entry.outputQty * s.count}`).join('、');
  return <p className="recipe-chain">{t('会先自动做好 {0}', steps)}</p>;
};

const CountStepper = ({ count, max, onChange }: { count: number; max: number; onChange: (n: number) => void }) => (
  <div className="recipe-count" role="group" aria-label={t('数量')}>
    <button type="button" aria-label={t('减少')} disabled={count <= 1} onClick={() => onChange(count - 1)}>−</button>
    <output>{count}</output>
    <button type="button" aria-label={t('增加')} disabled={count >= max} onClick={() => onChange(count + 1)}>+</button>
    <button type="button" disabled={count >= max} onClick={() => onChange(max)}>{t('最多')}</button>
  </div>
);

const MakeButton = ({ entry, count, max, stations }: { entry: RecipeEntry; count: number; max: number; stations: Record<BookStationKind, BookStation | null> }) => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const kind = stationKindFor(inv, entry, count);
  const station = kind ? stations[kind] : null;
  const place = kind === 'workbench' ? t('工作台') : t('炉灶');
  if (kind && !station) return <p className="hint">{t('附近没有{0}，可以在建造里放一个', place)}</p>;
  if (kind && station && !station.isInReach) {
    const walk = () => {
      const res = town.gotoLandmark(station.artifactId);
      if (res.status !== 'ok') showToast(t('现在过不去'));
      else patchTown({ isCraftOpen: false });
    };
    return <button type="button" className="recipe-walk" onClick={walk}>{t('带我去{0}（{1} 米）', place, Math.round(station.distanceM))}</button>;
  }
  const make = () => {
    const err = craftFromBook(town, entry, count, station?.artifactId);
    if (err) showToast(err);
  };
  const isStove = kind === 'smelter';
  return (
    <button type="button" className="primary recipe-make" disabled={max < 1} onClick={make}>
      {max < 1 ? t('材料不足') : isStove ? t('放进炉灶 ×{0}', count) : t('制作 ×{0}', entry.outputQty * count)}
    </button>
  );
};

const RecipeWay = ({ entry, stations, showPattern, onOpen }: {
  entry: RecipeEntry; stations: Record<BookStationKind, BookStation | null>; showPattern: boolean; onOpen: (id: ItemId) => void;
}) => {
  const inv = useTownStore((s) => s.inventory);
  const [wanted, setWanted] = useState(1);
  const hasFuel = Boolean(stations.smelter?.isInReach && stations.smelter.hasFuel);
  const max = maxOf(inv, entry, hasFuel);
  const count = Math.max(1, Math.min(wanted, max));
  const needsFuel = entry.source === 'smelter' && !hasFuel && !isEntryReady(inv, entry) && ingredientStatus(inv, entry).every((s) => s.have >= s.need);
  return (
    <div className="recipe-way">
      <div className="recipe-way-body">
        {showPattern && entry.grid && <PatternGrid grid={entry.grid} />}
        <ul className="recipe-needs">
          {ingredientStatus(inv, entry, count).map((s) => <Ingredient key={s.itemId} {...s} onOpen={onOpen} />)}
        </ul>
      </div>
      {entry.cookMs && <p className="hint">{t('每份烧 {0} 秒', Math.round(entry.cookMs / 1000))}</p>}
      {needsFuel && <p className="recipe-chain">{t('还缺燃料：木炭、木柴或树枝都行')}</p>}
      <ChainNote inv={inv} entry={entry} count={count} />
      <div className="recipe-actions">
        {max > 1 && <CountStepper count={count} max={max} onChange={setWanted} />}
        <MakeButton entry={entry} count={count} max={max} stations={stations} />
      </div>
    </div>
  );
};

export interface RecipeBookProps {
  /** 只列这些来源的做法；不传就是全部。 */
  sources?: readonly RecipeSource[];
  /** 选中一种做法时通知外面（工作台用它自动摆料）。 */
  onPick?: (entry: RecipeEntry) => void;
  showPattern?: boolean;
  /** 合成书开在哪台设施里 */
  opened?: OpenedStation;
}

const filterOutputs = (entries: readonly RecipeEntry[], query: string, tab: Tab, isReady: (e: RecipeEntry) => boolean, onlyReady: boolean): ItemId[] => {
  const q = query.trim().toLowerCase();
  const hit = (e: RecipeEntry) => !q
    || [e.output, ...Object.keys(e.ingredients)].some((id) => id.includes(q) || itemName(id).toLowerCase().includes(q));
  const kept = entries.filter((e) => hit(e) && (tab === 'all' || tabOf(e.output) === tab) && (!onlyReady || isReady(e)));
  return [...new Set(kept.map((e) => e.output))];
};

export const RecipeBook = ({ sources, onPick, showPattern = true, opened }: RecipeBookProps) => {
  const town = useTown();
  const inv = useTownStore((s) => s.inventory);
  const stations = useStations(opened);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [onlyReady, setOnlyReady] = useState(readOnlyReady);
  const [trail, setTrail] = useState<ItemId[]>([]);
  const [wayKey, setWayKey] = useState<string | null>(null);
  const entries = useMemo(() => RECIPE_BOOK.filter((e) => !sources || sources.includes(e.source)), [sources]);
  const stoveFuel = Boolean(stations.smelter?.isInReach && stations.smelter.hasFuel);
  const ready = useMemo(() => new Set(entries.filter((e) => isEntryReady(inv, e, stoveFuel)).map((e) => e.key)), [entries, inv, stoveFuel]);
  const outputs = filterOutputs(entries, query, tab, (e) => ready.has(e.key), onlyReady);
  const selected = trail.at(-1) ?? null;
  // 从材料点进来的做法可能属于别的设施，照样给看。
  const ways = selected ? [...entries.filter((e) => e.output === selected), ...recipesFor(selected).filter((e) => !entries.includes(e))] : [];
  const way = ways.find((e) => e.key === wayKey) ?? ways.find((e) => ready.has(e.key)) ?? ways[0];

  const pick = (itemId: ItemId, next: ItemId[]) => {
    const options = entries.filter((e) => e.output === itemId);
    const best = options.find((e) => ready.has(e.key)) ?? options[0];
    setTrail(next);
    setWayKey(best?.key ?? null);
    if (best) onPick?.(best);
  };
  const onTile = (e: MouseEvent, itemId: ItemId) => {
    pick(itemId, [itemId]);
    if (!e.shiftKey) return;
    // Shift+点击：直接做满，和 Minecraft 一样
    const best = entries.find((x) => x.output === itemId && ready.has(x.key));
    const err = best ? craftFromBook(town, best, maxOf(inv, best, stoveFuel), opened?.artifactId) : t('材料不足');
    if (err) showToast(err);
  };

  return (
    <div className="recipe-book" role="region" aria-label={t('合成书')}>
      <div className="recipe-browse">
        <div className="recipe-filters">
          <input
            type="search" value={query} placeholder={t('搜物品或材料')} aria-label={t('搜物品或材料')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              if (query) setQuery(''); else e.currentTarget.blur();
            }}
          />
          <button type="button" aria-pressed={onlyReady} onClick={() => { setOnlyReady(!onlyReady); saveOnlyReady(!onlyReady); }}>{t('只看能做的')}</button>
        </div>
        {!sources && (
          <div className="recipe-tabs" role="group" aria-label={t('分类')}>
            {([['all', t('全部')], ['food', t('食物药品')], ['tool', t('工具用品')], ['material', t('材料')]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
        )}
        <div className="recipe-tiles">
          {outputs.map((id) => (
            <button
              key={id} type="button" aria-pressed={trail[0] === id} onClick={(e) => onTile(e, id)}
              className={`recipe-tile${entries.some((e) => e.output === id && ready.has(e.key)) ? ' ready' : ''}`}
              title={t('{0}（Shift+点击做满）', itemName(id))}
            >
              <ItemGlyph itemId={id} /><span>{itemName(id)}</span>
            </button>
          ))}
          {outputs.length === 0 && <p className="hint">{onlyReady ? t('手头材料还做不了什么，取消“只看能做的”看看全部') : t('没有找到')}</p>}
        </div>
      </div>
      {selected && way ? (
        <div className="recipe-detail">
          <header>
            {trail.length > 1 && <button type="button" onClick={() => pick(trail.at(-2)!, trail.slice(0, -1))}>← {itemName(trail.at(-2)!)}</button>}
            <strong>{itemName(selected)}</strong>
            <small>{t('背包里有 {0}', inv.slots.reduce((n, s) => n + (s?.kind === 'item' && s.itemId === selected ? s.qty : 0), 0))}</small>
          </header>
          <div className="recipe-ways" role="group" aria-label={t('做法')}>
            {ways.map((e) => (
              <button key={e.key} type="button" aria-pressed={e.key === way.key} className={ready.has(e.key) ? 'ready' : ''}
                onClick={() => { setWayKey(e.key); if (entries.includes(e)) onPick?.(e); }}>{wayLabel(e, ways)}</button>
            ))}
          </div>
          <RecipeWay key={way.key} entry={way} stations={stations} showPattern={showPattern} onOpen={(id) => pick(id, [...trail, id])} />
        </div>
      ) : <p className="hint recipe-detail">{t('选一样东西，看看怎么做')}</p>}
    </div>
  );
};
