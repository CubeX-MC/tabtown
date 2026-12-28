import { useTown } from '../app/context';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { PrefabId } from '../types/protocol';
import { MAX_PROP_LABEL, MOVABLE_PREFABS, PREFABS, RITUAL_PREFABS } from '../types/world';
import { VOXEL_PALETTE } from '../world/voxel';

const COLORS = ['#c8553d', '#d9a441', '#6d9a4f', '#4f8a8b', '#6d7fae', '#a8683f', '#3f4a4a', '#fff4e0'] as const;

const HINTS = {
  remove: '点击自己摆放的东西将其拆除。',
  nudge: '点击长椅或路灯，把它推开一点。',
  ritual: '先放下蓝图，再由三人站进光圈 5 秒将其点亮。',
  place: '点击草地摆放。绿色表示可以放在这里。',
  voxel: '广场东南草坪是体素地块：点一列堆一格，选“拆除”拆掉顶上一格。',
} as const;

export const BuildToolbar = () => {
  const town = useTown();
  const standing = useTownStore((s) => s.standing);
  const prefab = useTownStore((s) => s.buildPrefab);
  const color = useTownStore((s) => s.buildColor);
  const label = useTownStore((s) => s.buildLabel);
  const isLocked = useTownStore((s) => s.buildLocked);
  const material = useTownStore((s) => s.buildMaterial);
  const isVoxel = prefab === 'voxel';
  const isTool = prefab === 'remove' || prefab === 'nudge' || isVoxel;
  const isRitual = !isTool && (RITUAL_PREFABS as readonly string[]).includes(prefab);
  const isMovable = !isTool && (MOVABLE_PREFABS as readonly string[]).includes(prefab);
  const pick = (id: PrefabId) => patchTown({ buildPrefab: id, buildColor: PREFABS[id].defaultColor });
  return (
    <section className="card build" aria-label="建造">
      <div className="row wrap">
        {(Object.keys(PREFABS) as PrefabId[]).map((id) => (
          <button key={id} type="button" aria-pressed={prefab === id} disabled={!town.builder.isUnlocked(id)}
            title={town.builder.isUnlocked(id) ? undefined : '为邻居提供算力或备份，成为灯塔节点后解锁'} onClick={() => pick(id)}>{PREFABS[id].name}</button>
        ))}
        <button type="button" aria-pressed={prefab === 'remove'} onClick={() => patchTown({ buildPrefab: 'remove' })}>拆除</button>
        <button type="button" aria-pressed={prefab === 'nudge'} title="把长椅或路灯推开一点" onClick={() => patchTown({ buildPrefab: 'nudge' })}>推一推</button>
        <button type="button" aria-pressed={isVoxel} title="在广场东南草坪的体素地块上堆方块" onClick={() => patchTown({ buildPrefab: 'voxel' })}>方块</button>
      </div>
      {isVoxel && (
        <div className="row wrap">
          {VOXEL_PALETTE.slice(1).map((spec, i) => (
            <button key={spec.name} type="button" className="swatch" aria-label={spec.name} title={spec.name}
              aria-pressed={material === i + 1} style={{ background: spec.color }}
              onClick={() => patchTown({ buildMaterial: i + 1 })} />
          ))}
          <button type="button" aria-pressed={material === 0} onClick={() => patchTown({ buildMaterial: 0 })}>拆除</button>
          <button type="button" title="画一幅 16×16 像素画，立到地块远边的墙上" onClick={() => patchTown({ panel: 'pixel' })}>像素画板</button>
        </div>
      )}
      {!isTool && (
        <div className="row">
          {COLORS.map((c) => (
            <button key={c} type="button" className="swatch" aria-label={`颜色 ${c}`} aria-pressed={color === c} style={{ background: c }} onClick={() => patchTown({ buildColor: c })} />
          ))}
          <input value={label} maxLength={MAX_PROP_LABEL} placeholder="名牌（可不填）" aria-label="名牌" onChange={(e) => patchTown({ buildLabel: e.target.value })} />
        </div>
      )}
      {isMovable && (
        <label className="check">
          <input type="checkbox" checked={isLocked} onChange={(e) => patchTown({ buildLocked: e.target.checked })} />
          不让别人挪动
        </label>
      )}
      <p className="hint">{HINTS[isVoxel ? 'voxel' : isTool ? prefab as 'remove' | 'nudge' : isRitual ? 'ritual' : 'place']} 本区块已用 {standing.used}/{standing.quota}。</p>
    </section>
  );
};
