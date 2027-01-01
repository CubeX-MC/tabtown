import { useMemo, useState } from 'react';
import { useTown } from '../app/context';
import {
  LANDMARK_CATEGORIES,
  LANDMARK_CATEGORY_COLORS,
  buildLandmarkDirectory,
  createMapProjection,
  groupLandmarkRows,
  landmarkAliasLabel,
  landmarkCategoryLabel,
  landmarkCategoryOf,
  landmarkDistanceM,
  landmarkKindLabel,
  type LandmarkCategory,
  type LandmarkDirectoryRow,
} from '../state/landmarkDirectory';
import { useTownStore } from '../state/useTownStore';
import { closePanel, Modal } from './Modal';
import { t } from '../i18n';

/**
 * P3-2 地标俯视图：交互式 2D 小地图 + 类别筛选 + 同名分组（优先最近一处）
 * + “带我去”语义寻路。所有内部 kind（archive_desk 等）与系统默认名都走 t()。
 */
export const TownMapModal = () => {
  const town = useTown();
  const landmarks = useTownStore((s) => s.landmarks);
  const [category, setCategory] = useState<LandmarkCategory>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => buildLandmarkDirectory(landmarks), [landmarks]);
  const player = { x: town.self.pos.x, z: town.self.pos.z };
  const groups = useMemo(() => groupLandmarkRows(rows, player, category), [rows, player.x, player.z, category]);
  const projection = useMemo(() => {
    const points: Array<{ x: number; z: number }> = [{ x: player.x, z: player.z }];
    for (const row of rows) {
      if (category !== 'all' && landmarkCategoryOf(row) !== category) continue;
      points.push({
        x: row.isDestroyed && row.ruinX !== undefined ? row.ruinX : row.x,
        z: row.isDestroyed && row.ruinZ !== undefined ? row.ruinZ : row.z,
      });
    }
    return createMapProjection(points, 420, 230, 22);
  }, [rows, player.x, player.z, category]);

  const selectGroup = (key: string) => {
    setSelectedKey(key);
    setExpanded((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  };
  const toggleGroup = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const goTo = (row: LandmarkDirectoryRow) => {
    if (row.isDestroyed) {
      setError(t('无法前往该地标'));
      return;
    }
    const result = town.gotoLandmark(row.id);
    if (result.status === 'ok') {
      setError(null);
      closePanel();
    } else {
      setError(t('无法前往该地标'));
    }
  };
  const playerPoint = projection.project(player.x, player.z);
  const legend = LANDMARK_CATEGORIES.filter((c) => c.id !== 'all');

  return (
    <Modal title={t('地标地图')}>
      <p className="hint">{t('俯视小镇，按类别筛选；同名地标合并为一组，优先显示离你最近的一处。')}</p>
      <div className="town-map-filters" role="group" aria-label={t('地标类别')}>
        {LANDMARK_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={category === c.id}
            onClick={() => { setCategory(c.id); setSelectedKey(null); }}
          >
            {c.label()}
          </button>
        ))}
      </div>
      <div className="town-map-wrap">
        <svg
          className="town-map-svg"
          viewBox={`0 0 ${projection.width} ${projection.height}`}
          role="img"
          aria-label={t('地标俯视图')}
          data-category={category}
        >
          <rect className="town-map-bg" x="0" y="0" width={projection.width} height={projection.height} rx="12" />
          {[0.25, 0.5, 0.75].map((ratio) => (
            <g key={ratio} className="town-map-grid" aria-hidden="true">
              <line x1={projection.width * ratio} y1="8" x2={projection.width * ratio} y2={projection.height - 8} />
              <line x1="8" y1={projection.height * ratio} x2={projection.width - 8} y2={projection.height * ratio} />
            </g>
          ))}
          {groups.map((group) => {
            const row = group.nearest;
            const x = row.isDestroyed && row.ruinX !== undefined ? row.ruinX : row.x;
            const z = row.isDestroyed && row.ruinZ !== undefined ? row.ruinZ : row.z;
            const point = projection.project(x, z);
            const selected = selectedKey === group.key;
            return (
              <g
                key={group.key}
                className={`town-map-pin${selected ? ' selected' : ''}${row.isDestroyed ? ' destroyed' : ''}`}
                data-landmark-id={row.id}
                data-landmark-group={group.key}
                data-category={group.category}
              >
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={selected ? 8 : 5.5}
                  fill={LANDMARK_CATEGORY_COLORS[group.category]}
                  stroke={selected ? '#2f2a26' : '#fffdf7'}
                  strokeWidth={selected ? 2.5 : 1.5}
                  tabIndex={0}
                  role="button"
                  aria-label={`${group.name}${group.members.length > 1 ? ` · ${t('{0} 处', group.members.length)}` : ''}`}
                  onClick={() => selectGroup(group.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectGroup(group.key);
                    }
                  }}
                >
                  <title>{`${group.name} · ${landmarkKindLabel(row.kind)}${group.members.length > 1 ? ` · ${t('{0} 处', group.members.length)}` : ''}`}</title>
                </circle>
                {selected && (
                  <text x={point.x} y={Math.max(12, point.y - 12)} textAnchor="middle" className="town-map-pin-label">
                    {group.name}
                  </text>
                )}
              </g>
            );
          })}
          <g className="town-map-me" aria-hidden="true">
            <circle cx={playerPoint.x} cy={playerPoint.y} r="9" className="town-map-me-halo" />
            <circle cx={playerPoint.x} cy={playerPoint.y} r="4.5" className="town-map-me-dot" />
            <text x={playerPoint.x} y={playerPoint.y + 19} textAnchor="middle">{t('你')}</text>
          </g>
        </svg>
        <div className="town-map-legend" aria-hidden="true">
          {legend.map((c) => (
            <span key={c.id}><i style={{ background: LANDMARK_CATEGORY_COLORS[c.id as keyof typeof LANDMARK_CATEGORY_COLORS] }} />{c.label()}</span>
          ))}
        </div>
      </div>
      {groups.length === 0 ? <p className="empty">{t('这个类别还没有发现地标。')}</p> : (
        <ul className="town-map-groups">
          {groups.map((group) => {
            const row = group.nearest;
            const others = group.members.filter((m) => m.id !== row.id);
            const isExpanded = expanded.has(group.key);
            return (
              <li
                key={group.key}
                className={`town-map-group${selectedKey === group.key ? ' selected' : ''}`}
                data-landmark-id={row.id}
                data-landmark-group={group.key}
                data-category={group.category}
                data-status={row.isDestroyed ? 'destroyed' : 'active'}
              >
                <div className="town-map-group-head">
                  <i className="town-map-swatch" style={{ background: LANDMARK_CATEGORY_COLORS[group.category] }} aria-hidden="true" />
                  <strong>{group.name}</strong>
                  {group.members.length > 1 && <em className="mini-pill">{t('{0} 处', group.members.length)}</em>}
                  <em className={`mini-pill${row.isDestroyed ? ' tier-faint' : ''}`}>{row.isDestroyed ? t('已毁') : t('尚存')}</em>
                  <span className="hint town-map-dist">{t('距你 {0} 米', group.distanceM.toFixed(1))}</span>
                </div>
                <p className="hint">
                  {`${landmarkCategoryLabel(landmarkCategoryOf(row))} · ${landmarkKindLabel(row.kind)} · ${t('位置 ({0}, {1})', row.x, row.z)}`}
                </p>
                {row.aliasNames.length > 0 && (
                  <p className="hint">{t('别名：{0}', row.aliasNames.map(landmarkAliasLabel).join(t('、')))}</p>
                )}
                {row.isDestroyed && row.ruinX !== undefined && row.ruinZ !== undefined && (
                  <p className="hint">{t('遗迹位于 ({0}, {1})', row.ruinX, row.ruinZ)}</p>
                )}
                <div className="row wrap">
                  {!row.isDestroyed && (
                    <button type="button" className="primary" onClick={() => goTo(row)}>{t('带我去')}</button>
                  )}
                  {others.length > 0 && (
                    <button type="button" aria-expanded={isExpanded} onClick={() => toggleGroup(group.key)}>
                      {isExpanded ? t('收起其他 {0} 处', others.length) : t('另有 {0} 处', others.length)}
                    </button>
                  )}
                </div>
                {isExpanded && (
                  <ul className="town-map-members">
                    {others.map((member) => (
                      <li key={member.id} data-landmark-id={member.id}>
                        <span className="hint">
                          {t('位置 ({0}, {1}) · 距你 {2} 米', member.x, member.z, landmarkDistanceM(member, player).toFixed(1))}
                        </span>
                        {member.isDestroyed
                          ? <em className="mini-pill tier-faint">{t('已毁')}</em>
                          : <button type="button" onClick={() => goTo(member)}>{t('带我去')}</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="hint" role="alert">{error}</p>}
      <div className="row wrap">
        <button type="button" onClick={closePanel}>{t('关闭')}</button>
      </div>
    </Modal>
  );
};
