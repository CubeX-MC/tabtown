import { useEffect } from 'react';
import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { chunkKey } from '../types/world';
import { isArtifactStageInputElement } from '../world/directActions';
import { closePanel, Modal } from './Modal';
import { t } from '../i18n';

const REACH = [-2, -1, 0, 1, 2];

export const PortalModal = () => {
  const town = useTown();
  const heat = useTownStore((s) => s.heatmap);
  const current = useTownStore((s) => s.chunk);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      if (isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement)) return;
      if (e.code === 'KeyE' || e.code === 'Escape') {
        e.preventDefault();
        closePanel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const go = (to: ChunkKey) => {
    closePanel();
    town.teleport(to);
  };
  const onlineAt = (key: ChunkKey) => heat.find((h) => h.chunk === key)?.online ?? 0;
  const far = heat.filter((h) => h.chunk.split('_').some((n) => Math.abs(Number(n)) > 2));
  return (
    <Modal title={t('传送门')}>
      <p className="hint">{t('颜色越深，那里的人越多。人数由各区块每 30 秒通报一次。')}</p>
      <div className="heatmap">
        {REACH.flatMap((cz) => REACH.map((cx) => {
          const key = chunkKey(cx, cz);
          const online = onlineAt(key);
          return (
            <button
              key={key}
              type="button"
              disabled={key === current}
              style={{ background: `color-mix(in srgb, var(--clay) ${Math.min(online * 12, 60)}%, var(--paper))` }}
              onClick={() => go(key)}
            >
              <b>{key === '0_0' ? t('广场') : `${cx}, ${cz}`}</b>
              <small>{key === current ? t('你在这里') : online ? t('{0} 人', online) : t('安静')}</small>
            </button>
          );
        }))}
      </div>
      {far.length > 0 && (
        <div className="row wrap">
          {far.map((h) => <button key={h.chunk} type="button" onClick={() => go(h.chunk)}>{h.chunk.replace('_', ', ')}{t('（')}{h.online}{' '}{t('人）')}</button>)}
        </div>
      )}
    </Modal>
  );
};
