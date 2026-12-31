import { useState } from 'react';
import { useTown } from '../app/context';
import { buildLandmarkDirectory } from '../state/landmarkDirectory';
import { useTownStore } from '../state/useTownStore';
import { closePanel, Modal } from './Modal';
import { t } from '../i18n';

/** 地标地图：集中列出地标与自然奇观，含别名与已毁遗迹状态 */
export const TownMapModal = () => {
  const town = useTown();
  const landmarks = useTownStore((s) => s.landmarks);
  const rows = buildLandmarkDirectory(landmarks);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={t('地标地图')}>
      <p className="hint">{t('小镇地标与自然奇观，包含别名与已毁遗迹。')}</p>
      {rows.length === 0 ? <p className="empty">{t('还没有发现地标。')}</p> : (
        <ul className="summary landmark-map">
          {rows.map((row) => (
            <li key={row.id} data-landmark-id={row.id} data-status={row.status}>
              <strong>{row.canonicalName || (row.source === 'natural' ? t('未命名奇观') : t('未命名地标'))}</strong>{' '}
              <em className={`mini-pill${row.isDestroyed ? ' tier-faint' : ''}`}>{row.isDestroyed ? t('已毁') : t('尚存')}</em>
              <p className="hint">{t('位置 ({0}, {1}) · {2} · 距你 {3} 米', row.x, row.z, row.kind, Math.hypot(row.x - town.self.pos.x, row.z - town.self.pos.z).toFixed(1))}</p>
              {row.aliasNames.length > 0 && <p className="hint">{t('别名：{0}', row.aliasNames.join(t('、')))}</p>}
              {row.isDestroyed && row.ruinX !== undefined && row.ruinZ !== undefined && (
                <p className="hint">{t('遗迹位于 ({0}, {1})', row.ruinX, row.ruinZ)}</p>
              )}
              {!row.isDestroyed && (
                <button
                  type="button"
                  onClick={() => {
                    const result = town.gotoLandmark(row.id);
                    if (result.status === 'ok') closePanel();
                    else setError(t('无法前往该地标'));
                  }}
                >{t('前往')}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="hint" role="alert">{error}</p>}
      <div className="row wrap">
        <button type="button" onClick={closePanel}>{t('关闭')}</button>
      </div>
    </Modal>
  );
};
