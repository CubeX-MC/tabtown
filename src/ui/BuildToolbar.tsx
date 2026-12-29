import { useState } from 'react';
import { useTown } from '../app/context';
import {
  PAINT_COLORS,
  PRIMITIVE_SHAPES,
  SURFACE_FINISHES,
  type PrimitiveBlueprintId,
} from '../../packages/core/src/protocol/primitives';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { ArtifactAccessRule, PrefabId } from '../types/protocol';
import { MAX_PROP_LABEL, MOVABLE_PREFABS, PREFABS, RITUAL_PREFABS } from '../types/world';
import { t } from '../i18n';

const COLORS = ['#c8553d', '#d9a441', '#6d9a4f', '#4f8a8b', '#6d7fae', '#a8683f', '#3f4a4a', '#fff4e0'] as const;

const BLUEPRINTS: readonly PrimitiveBlueprintId[] = ['chair', 'table', 'bench', 'signboard', 'lamp_post', 'arch_gate', 'tree_oak', 'tree_pine'];

const HINTS = {
  remove: t('点击自己摆放的东西将其拆除。'),
  nudge: t('点击长椅或路灯，把它推开一点。'),
  ritual: t('先放下蓝图，再由三人站进光圈 5 秒将其点亮。'),
  place: t('点击草地摆放。绿色表示可以放在这里。'),
  single: t('左键或右键在任意方块面上放置白色/上色几何体，切到刷漆模式可给已有方块换色。'),
  fill: t('点一下铺满相连的一整面，一次最多 64 格。'),
  tag: t('点击世界里任意方块或家具即可用所选颜料重新上色（纯白免费清洗）。'),
} as const;

export const BuildToolbar = () => {
  const town = useTown();
  const standing = useTownStore((s) => s.standing);
  const prefab = useTownStore((s) => s.buildPrefab);
  const color = useTownStore((s) => s.buildColor);
  const label = useTownStore((s) => s.buildLabel);
  const isLocked = useTownStore((s) => s.buildLocked);
  const brush = useTownStore((s) => s.buildBrush);
  const buildShape = useTownStore((s) => s.buildShape);
  const buildRot = useTownStore((s) => s.buildRot);
  const buildPaintColor = useTownStore((s) => s.buildPaintColor);
  const buildFinish = useTownStore((s) => s.buildFinish);
  const [isArtifactOpen, setArtifactOpen] = useState(false);
  const [artName, setArtName] = useState('');
  const [artState, setArtState] = useState('');
  const [artRule, setArtRule] = useState<ArtifactAccessRule>('public');
  const [artPortable, setArtPortable] = useState(false);
  const isVoxel = prefab === 'voxel';
  const isTool = prefab === 'remove' || prefab === 'nudge' || isVoxel;
  const isRitual = !isTool && (RITUAL_PREFABS as readonly string[]).includes(prefab);
  const isMovable = !isTool && (MOVABLE_PREFABS as readonly string[]).includes(prefab);
  const pick = (id: PrefabId) => patchTown({ buildPrefab: id, buildColor: PREFABS[id].defaultColor });

  const stampBlueprint = (bp: PrimitiveBlueprintId) => {
    const x = Math.round(town.self.pos.x + Math.sin(town.self.rotY) * 2.5);
    const z = Math.round(town.self.pos.z + Math.cos(town.self.rotY) * 2.5);
    const err = town.placePrimitiveBlueprint(bp, x, Math.max(0, Math.round(town.self.pos.y)), z);
    if (err) showToast(err);
  };

  return (
    <section className="card build" aria-label={t('建造')}>
      <div className="row wrap">
        <button type="button" aria-pressed={isVoxel && brush !== 'tag'} onClick={() => patchTown({ buildPrefab: 'voxel', buildBrush: 'single' })}>{t('搭方块')}</button>
        <button type="button" aria-pressed={isVoxel && brush === 'tag'} onClick={() => patchTown({ buildPrefab: 'voxel', buildBrush: 'tag' })}>{t('刷漆')}</button>
        {(Object.keys(PREFABS) as PrefabId[]).map((id) => (
          <button key={id} type="button" aria-pressed={prefab === id} disabled={!town.builder.isUnlocked(id)}
            title={town.builder.isUnlocked(id) ? undefined : t('为邻居提供算力或备份，成为灯塔节点后解锁')} onClick={() => pick(id)}>{PREFABS[id].name}</button>
        ))}
        <button type="button" aria-pressed={prefab === 'remove'} onClick={() => patchTown({ buildPrefab: 'remove' })}>{t('拆除')}</button>
        <button type="button" aria-pressed={prefab === 'nudge'} title={t('把长椅或路灯推开一点')} onClick={() => patchTown({ buildPrefab: 'nudge' })}>{t('推一推')}</button>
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
      {isVoxel && (
        <>
          <div className="row wrap" aria-label={t('方块')}>
            {PRIMITIVE_SHAPES.slice(1).map((shapeName, idx) => (
              <button
                key={shapeName}
                type="button"
                aria-pressed={buildShape === idx + 1}
                onClick={() => patchTown({ buildShape: idx + 1, buildBrush: 'single' })}
              >
                {shapeName}
              </button>
            ))}
            <button type="button" onClick={() => patchTown({ buildRot: (buildRot + 1) & 7 })}>
              {`↻ ${(buildRot & 3) * 90}°${buildRot & 4 ? '↕' : ''}`}
            </button>
          </div>
          <div className="row wrap">
            {SURFACE_FINISHES.map((fin, idx) => (
              <button
                key={fin}
                type="button"
                aria-pressed={buildFinish === idx}
                onClick={() => patchTown({ buildFinish: idx })}
              >
                {fin}
              </button>
            ))}
          </div>
          <div className="row wrap">
            {PAINT_COLORS.map((sw) => (
              <button
                key={sw.name}
                type="button"
                className="swatch"
                aria-label={sw.name}
                title={sw.name}
                aria-pressed={buildPaintColor === sw.id}
                style={{ background: sw.hex }}
                onClick={() => patchTown({ buildPaintColor: sw.id })}
              />
            ))}
          </div>
          <div className="row wrap">
            {BLUEPRINTS.map((bp) => (
              <button key={bp} type="button" onClick={() => stampBlueprint(bp)}>
                {`+ ${bp}`}
              </button>
            ))}
            <button type="button" title={t('画一幅 16×16 像素画，立到这片街区的地块上')} onClick={() => patchTown({ panel: 'pixel' })}>{t('像素画板')}</button>
          </div>
        </>
      )}
      {!isTool && (
        <div className="row">
          {COLORS.map((c) => (
            <button key={c} type="button" className="swatch" aria-label={t('颜色 {0}', c)} aria-pressed={color === c} style={{ background: c }} onClick={() => patchTown({ buildColor: c })} />
          ))}
          <input value={label} maxLength={MAX_PROP_LABEL} placeholder={t('名牌（可不填）')} aria-label={t('名牌')} onChange={(e) => patchTown({ buildLabel: e.target.value })} />
        </div>
      )}
      {isMovable && (
        <label className="check">
          <input type="checkbox" checked={isLocked} onChange={(e) => patchTown({ buildLocked: e.target.checked })} />
          {t('不让别人挪动')}
        </label>
      )}
      {isVoxel
        ? <p className="hint">{HINTS[brush]}</p>
        : <p className="hint">{HINTS[isTool ? prefab as 'remove' | 'nudge' : isRitual ? 'ritual' : 'place']}{' '}{t('本区块已用')}{' '}{standing.used}/{standing.quota}{t('。')}</p>}
    </section>
  );
};
