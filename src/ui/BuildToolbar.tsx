import { useState } from 'react';
import { SMALLVILLE_CATALOG } from '../../packages/core/src/protocol/smallvilleCatalog';
import { useTown } from '../app/context';
import { keyLabel } from '../state/keymap';
import { stepBuildRotation } from '../state/ux';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { ArtifactAccessRule, PrefabId } from '../types/protocol';
import { MAX_PROP_LABEL, MOVABLE_PREFABS, PREFABS, RITUAL_PREFABS } from '../types/world';
import { VOXEL_PALETTE } from '../world/voxel';
import { MicroSculptModal } from './MicroSculptModal';
import { lang, t } from '../i18n';

const COLORS = ['#c8553d', '#d9a441', '#6d9a4f', '#4f8a8b', '#6d7fae', '#a8683f', '#3f4a4a', '#fff4e0'] as const;
const BRUSHES = [{ id: 'single', name: t('逐格') }, { id: 'fill', name: t('铺满') }, { id: 'tag', name: t('标签') }] as const;

const HINTS = {
  remove: t('点击自己摆放的东西将其拆除。'),
  nudge: t('点击长椅或路灯，把它推开一点。'),
  ritual: t('先放下蓝图，再由三人站进光圈 5 秒将其点亮。'),
  place: t('点草地摆放。绿色表示可以放，旋转按钮可以转向。'),
  sculpt: t('选好微雕预设后移动鼠标预览，{0} 旋转，绿色可放置。', keyLabel('rotateBuild')),
  single: t('点木框地块里的地面或方块来搭，{0} 或 Alt+{1} 吸管取色。', keyLabel('pointerMiddle'), keyLabel('pointerPrimary')),
  fill: t('点一下铺满相连的一整面，一次最多 64 格。'),
  tag: t('写几个字再点一块方块，路过的人和接了模型的居民都能读到。留空则撤下自己写的。'),
} as const;

/** Compact docked Build Bar with quick tabs: Plot Blocks | Town Objects | Micro Sculpt. */
export const BuildToolbar = () => {
  const town = useTown();
  const standing = useTownStore((s) => s.standing);
  const category = useTownStore((s) => s.buildCategory);
  const prefab = useTownStore((s) => s.buildPrefab);
  const color = useTownStore((s) => s.buildColor);
  const label = useTownStore((s) => s.buildLabel);
  const isLocked = useTownStore((s) => s.buildLocked);
  const material = useTownStore((s) => s.buildMaterial);
  const brush = useTownStore((s) => s.buildBrush);
  const tag = useTownStore((s) => s.buildTag);
  const blocks = useTownStore((s) => s.blocks);
  const buildCatalogId = useTownStore((s) => s.buildCatalogId);
  const buildRotY = useTownStore((s) => s.buildRotY);
  const [isArtifactOpen, setArtifactOpen] = useState(false);
  const [isSculptOpen, setSculptOpen] = useState(false);
  const [artName, setArtName] = useState('');
  const [artState, setArtState] = useState('');
  const [artRule, setArtRule] = useState<ArtifactAccessRule>('public');
  const [artPortable, setArtPortable] = useState(false);

  const isTool = prefab === 'remove' || prefab === 'nudge' || prefab === 'voxel';
  const isRitual = !isTool && (RITUAL_PREFABS as readonly string[]).includes(prefab);
  const isMovable = !isTool && (MOVABLE_PREFABS as readonly string[]).includes(prefab);
  const rotDeg = Math.round(((buildRotY * 180) / Math.PI) % 360);

  const pickTab = (next: 'blocks' | 'objects' | 'sculpt') => {
    if (next === 'blocks') {
      patchTown({ buildCategory: 'blocks', buildPrefab: 'voxel', buildCatalogId: null, buildMicroSpec: null });
    } else if (next === 'objects') {
      patchTown((s) => ({
        buildCategory: 'objects',
        buildPrefab: s.buildPrefab === 'voxel' ? 'bench' : s.buildPrefab,
        buildCatalogId: null,
        buildMicroSpec: null,
      }));
    } else {
      patchTown({ buildCategory: 'sculpt', buildCatalogId: buildCatalogId ?? SMALLVILLE_CATALOG[0]!.id, buildMicroSpec: null });
    }
  };
  const pickPrefab = (id: PrefabId) =>
    patchTown({ buildCategory: 'objects', buildPrefab: id, buildColor: PREFABS[id].defaultColor, buildCatalogId: null, buildMicroSpec: null });
  const rotate = () => patchTown((s) => ({ buildRotY: stepBuildRotation(s.buildRotY, 45) }));

  return (
    <section className="card build" aria-label={t('建造')}>
      <div className="build-head">
        <div className="build-tabs" role="tablist" aria-label={t('建造分类')}>
          <button type="button" role="tab" aria-selected={category === 'blocks'} aria-pressed={category === 'blocks'} onClick={() => pickTab('blocks')}>{t('地块方块')}</button>
          <button type="button" role="tab" aria-selected={category === 'objects'} aria-pressed={category === 'objects'} onClick={() => pickTab('objects')}>{t('小镇物件')}</button>
          <button type="button" role="tab" aria-selected={category === 'sculpt'} aria-pressed={category === 'sculpt'} onClick={() => pickTab('sculpt')}>{t('微雕摆件')}</button>
        </div>
        <div className="build-meta">
          <button type="button" className="rot-btn" title={t('旋转朝向（{0}）', keyLabel('rotateBuild'))} onClick={rotate}>
            <kbd>{keyLabel('rotateBuild')}</kbd> {rotDeg}°
          </button>
          <button type="button" onClick={() => setSculptOpen(true)}>{t('微雕物件')}</button>
          <button type="button" className="link" onClick={() => patchTown({ isBuilding: false, buildCatalogId: null, buildMicroSpec: null })} aria-label={t('收起建造')}>×</button>
        </div>
      </div>
      {isSculptOpen && <MicroSculptModal close={() => setSculptOpen(false)} />}

      {category === 'blocks' && (
        <>
          <div className="row wrap build-strip" aria-label={t('方块')}>
            {BRUSHES.map(({ id, name }) => (
              <button key={id} type="button" aria-pressed={brush === id} onClick={() => patchTown({ buildBrush: id })}>{name}</button>
            ))}
            {brush === 'tag' && <input value={tag} maxLength={MAX_PROP_LABEL} placeholder={t('这块方块是什么')} aria-label={t('方块标签')} onChange={(e) => patchTown({ buildTag: e.target.value })} />}
            {brush !== 'tag' && VOXEL_PALETTE.slice(1).map((spec, i) => (
              <button key={spec.name} type="button" className="swatch" aria-label={spec.name} title={spec.name}
                aria-pressed={material === i + 1} style={{ background: spec.color }}
                onClick={() => patchTown({ buildMaterial: i + 1 })} />
            ))}
            {brush !== 'tag' && <button type="button" aria-pressed={material === 0} onClick={() => patchTown({ buildMaterial: 0 })}>{t('拆方块')}</button>}
            <button type="button" title={t('画一幅 16×16 像素画，立到这片街区的地块上')} onClick={() => patchTown({ panel: 'pixel' })}>{t('像素画板')}</button>
          </div>
          <p className="hint">{HINTS[brush]}{' '}{t('建材剩')}{' '}<b data-testid="blocks">{blocks}</b></p>
        </>
      )}

      {category === 'objects' && (
        <>
          <div className="row wrap build-strip">
            {(Object.keys(PREFABS) as PrefabId[]).map((id) => (
              <button key={id} type="button" aria-pressed={prefab === id && !buildCatalogId} disabled={!town.builder.isUnlocked(id)}
                title={town.builder.isUnlocked(id) ? undefined : t('为邻居提供算力或备份，成为灯塔节点后解锁')} onClick={() => pickPrefab(id)}>{PREFABS[id].name}</button>
            ))}
            <button type="button" aria-pressed={prefab === 'remove'} onClick={() => patchTown({ buildPrefab: 'remove', buildCatalogId: null, buildMicroSpec: null })}>{t('拆除')}</button>
            <button type="button" aria-pressed={prefab === 'nudge'} title={t('把长椅或路灯推开一点')} onClick={() => patchTown({ buildPrefab: 'nudge', buildCatalogId: null, buildMicroSpec: null })}>{t('推一推')}</button>
            <button type="button" aria-pressed={isArtifactOpen} title={t('在脚边放一个可变语义物件')} onClick={() => setArtifactOpen(!isArtifactOpen)}>{t('放语义物件')}</button>
          </div>
          {isArtifactOpen && (
            <form className="row wrap" onSubmit={(e) => {
              e.preventDefault();
              const err = town.createArtifact({ name: artName, stateText: artState, accessRule: artRule, portable: artPortable, ...(artRule === 'claim_gated' ? { gateIssuerPeerId: town.peerId } : {}) });
              if (err) showToast(err);
              else { setArtName(''); setArtState(''); setArtifactOpen(false); }
            }}>
              <input value={artName} maxLength={32} placeholder={t('物件名（如：咖啡摊）')} aria-label={t('物件名')} onChange={(e) => setArtName(e.target.value)} />
              <input value={artState} maxLength={120} placeholder={t('初始状态')} aria-label={t('初始状态')} onChange={(e) => setArtState(e.target.value)} />
              <select value={artRule} aria-label={t('访问权限')} onChange={(e) => setArtRule(e.target.value as ArtifactAccessRule)}>
                <option value="public">{t('公开')}</option>
                <option value="holder_only">{t('仅自己')}</option>
                <option value="claim_gated">{t('持券')}</option>
                <option value="trust_gated">{t('仅信任者')}</option>
              </select>
              <label className="check"><input type="checkbox" checked={artPortable} onChange={(e) => setArtPortable(e.target.checked)} />{t('可携带')}</label>
              <button type="submit" disabled={!artName.trim()}>{t('放置')}</button>
            </form>
          )}
          {!isTool && (
            <div className="row build-strip">
              {COLORS.map((c) => (
                <button key={c} type="button" className="swatch" aria-label={t('颜色 {0}', c)} aria-pressed={color === c} style={{ background: c }} onClick={() => patchTown({ buildColor: c })} />
              ))}
              <input value={label} maxLength={MAX_PROP_LABEL} placeholder={t('名牌（可不填）')} aria-label={t('名牌')} onChange={(e) => patchTown({ buildLabel: e.target.value })} />
              {isMovable && (
                <label className="check" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                  <input type="checkbox" checked={isLocked} onChange={(e) => patchTown({ buildLocked: e.target.checked })} />
                  {t('不让别人挪动')}
                </label>
              )}
            </div>
          )}
          <p className="hint">{HINTS[isTool ? (prefab as 'remove' | 'nudge') : isRitual ? 'ritual' : 'place']}{' '}{t('本区块已用')}{' '}{standing.used}/{standing.quota}{t('。')}{(Object.keys(PREFABS) as PrefabId[]).some((id) => !town.builder.isUnlocked(id)) ? ` ${t('灰色的建筑还没解锁：先帮邻居做一次推演或备份。')}` : ''}</p>
        </>
      )}

      {category === 'sculpt' && (
        <>
          <div className="row wrap build-strip" aria-label={t('小镇互动设施（Smallville 目录）')}>
            {SMALLVILLE_CATALOG.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                aria-pressed={buildCatalogId === tpl.id}
                onClick={() => patchTown({
                  buildCategory: 'sculpt',
                  buildCatalogId: tpl.id,
                  buildMicroSpec: null,
                  buildMicroName: lang === 'en' ? tpl.nameEn : tpl.nameZh,
                  buildMicroPortable: tpl.portable,
                })}
              >
                {lang === 'en' ? tpl.nameEn : tpl.nameZh}
              </button>
            ))}
          </div>
          <p className="hint">{HINTS.sculpt}</p>
        </>
      )}
    </section>
  );
};
