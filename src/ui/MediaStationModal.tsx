/**
 * Tactile Media Station Modal (6-slot Bookshelf and 1-slot Lectern).
 * Gramophones use direct Minecraft-style [E] world interaction (zero modal wall!).
 * Strictly Chinese source keys wrapped in `t(...)` with complete English translations in `en.ts`.
 * Responsive: centered card on desktop, clean bottom sheet on mobile (<= 768px).
 */
import { useEffect } from 'react';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { BOOKSHELF_CAPACITY } from '../../packages/core/src/protocol/stations';
import { useTown } from '../app/context';
import { playPaperRustle } from '../audio/foley';
import { t } from '../i18n';
import { keyCombo, keyLabel } from '../state/keymap';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { decideMediaStationKey, isArtifactStageInputElement } from '../world/directActions';

export const MediaStationModal = () => {
  const town = useTown();
  const inspectedArtifactId = useTownStore((s) => s.mediaStationId);
  const artifacts = useTownStore((s) => s.artifacts);
  const inv = useTownStore((s) => s.inventory);

  const artifact: SemanticArtifact | undefined = artifacts.find((a) => a.artifactId === inspectedArtifactId);
  const kind = artifact?.station?.kind === 'lectern' || artifact?.catalogId === 'lectern'
    ? 'lectern'
    : artifact?.station?.kind === 'bookshelf' || artifact?.catalogId === 'bookshelf'
      ? 'bookshelf'
      : null;

  useEffect(() => {
    if (artifact && kind) playPaperRustle();
  }, [artifact?.artifactId, kind]);

  useEffect(() => {
    if (!artifact || !kind) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const isTyping = isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement);
      if (decideMediaStationKey(e.code, isTyping) !== 'close') return;
      e.preventDefault();
      e.stopPropagation();
      patchTown({ mediaStationId: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [artifact?.artifactId, kind]);

  if (!artifact || !kind) return null;
  const close = () => patchTown({ mediaStationId: null });
  const physics = resolveArtifactPhysics(artifact);

  const act = (err: string | null | undefined, okMsg?: string) => {
    if (err) showToast(err);
    else if (okMsg) showToast(okMsg);
  };

  if (kind === 'lectern') {
    const relic = artifact.station?.kind === 'lectern' ? artifact.station.lectern.relic : null;
    return (
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={t('讲台')}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      >
        <div className="relic-modal media-station-modal">
          <div className="relic-header">
            <div className="relic-title-row">
              <span className="relic-icon" aria-hidden="true">📖</span>
              <div>
                <div className="inspector-title">
                  <h2>{t('讲台')}</h2>
                  <em className="mini-pill">{Math.round(physics.durability)} / {Math.round(physics.maxDurability)}</em>
                </div>
                <div className="relic-sub">
                  <span>{relic ? relic.title : t('空置 · 可摆放书籍或软盘')}</span>
                </div>
              </div>
            </div>
            <button type="button" className="panel-close-btn relic-close" onClick={close} aria-label={t('关闭')}>
              <span className="close-x" aria-hidden="true">×</span>
              <kbd>{keyLabel('cancel')}</kbd>
            </button>
          </div>

          {relic ? (
            <div className="station-card-box">
              <strong>{relic.title}</strong>
              <p className="relic-sub">{t('作者')} {relic.authorName} · {relic.ext}</p>
              <div className="pointer-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    patchTown({ inspectedArtifactId: null, inspectedRelicId: relic.id });
                  }}
                >
                  📖 {t('阅读')}
                </button>
                <button
                  type="button"
                  onClick={() => act(town.shelfTake(artifact.artifactId, 0), t('已取回背包'))}
                >
                  {t('取回书籍')}
                </button>
              </div>
            </div>
          ) : (
            <div className="relic-empty">
              <p>{t('讲台上暂无展示的书籍。请从下方背包中选择书籍或软盘放入。')}</p>
            </div>
          )}

          <div className="station-section">
            <div className="station-section-title">{t('从背包放入书籍或软盘')}</div>
            <div className="media-pack-grid">
              {inv.slots.map((slot, idx) => {
                const isReadable = slot?.kind === 'item' && (slot.itemId === 'book_relic' || slot.itemId === 'floppy_relic') && !!slot.relic;
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`media-pack-slot ${isReadable ? 'highlight' : ''}`}
                    disabled={!slot}
                    onClick={() => {
                      if (!isReadable) {
                        showToast(t('讲台只能放置书籍或软盘'));
                        return;
                      }
                      act(town.shelfInsert(artifact.artifactId, idx, 0), t('已摆放到讲台'));
                    }}
                  >
                    <span className="slot-idx">{idx + 1}</span>
                    {isReadable ? (
                      <>
                        <span aria-hidden="true">{slot!.itemId === 'floppy_relic' ? '💾' : '📖'}</span>
                        <small className="slot-relic-title">{slot!.relic!.title}</small>
                      </>
                    ) : <span className="slot-empty">·</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="panel-key-hints">
            <kbd>{keyCombo('inventory', 'cancel')}</kbd>{t('关闭')}
          </p>
        </div>
      </div>
    );
  }

  // Bookshelf (6 slots)
  const slots = artifact.station?.kind === 'bookshelf'
    ? artifact.station.bookshelf.slots
    : Array.from({ length: BOOKSHELF_CAPACITY }, () => null);
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('书架')}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="relic-modal media-station-modal">
        <div className="relic-header">
          <div className="relic-title-row">
            <span className="relic-icon" aria-hidden="true">📚</span>
            <div>
              <div className="inspector-title">
                <h2>{t('书架')}</h2>
                <em className="mini-pill">{Math.round(physics.durability)} / {Math.round(physics.maxDurability)}</em>
              </div>
              <div className="relic-sub">
                <span>{t('已存放 {0}/{1} 件介质', slots.filter(Boolean).length, BOOKSHELF_CAPACITY)}</span>
              </div>
            </div>
          </div>
          <button type="button" className="panel-close-btn relic-close" onClick={close} aria-label={t('关闭')}>
            <span className="close-x" aria-hidden="true">×</span>
            <kbd>{keyLabel('cancel')}</kbd>
          </button>
        </div>

        <div className="bookshelf-grid">
          {slots.map((r, i) => (
            <div key={i} className={`bookshelf-slot ${r ? 'filled' : ''}`}>
              {r ? (
                <>
                  <span aria-hidden="true" className="shelf-icon">
                    {r.form === 'disc' ? '💿' : r.form === 'floppy' ? '💾' : '📖'}
                  </span>
                  <small className="slot-relic-title" title={r.title}>{r.title}</small>
                  <div className="shelf-btns">
                    <button
                      type="button"
                      onClick={() => patchTown({ inspectedArtifactId: null, inspectedRelicId: r.id })}
                    >
                      {t('查看')}
                    </button>
                    <button
                      type="button"
                      onClick={() => act(town.shelfTake(artifact.artifactId, i), t('已取回背包'))}
                    >
                      {t('取出')}
                    </button>
                  </div>
                </>
              ) : (
                <span className="slot-empty">{t('空槽位')}</span>
              )}
            </div>
          ))}
        </div>

        <div className="station-section">
          <div className="station-section-title">{t('从背包存入书籍 / 唱片 / 软盘')}</div>
          <div className="media-pack-grid">
            {inv.slots.map((slot, idx) => {
              const isMedia = slot?.kind === 'item' && !!slot.relic;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`media-pack-slot ${isMedia ? 'highlight' : ''}`}
                  disabled={!isMedia}
                  onClick={() => {
                    if (!isMedia) return;
                    act(town.shelfInsert(artifact.artifactId, idx), t('已存入书架'));
                  }}
                >
                  <span className="slot-idx">{idx + 1}</span>
                  {isMedia ? (
                    <>
                      <span aria-hidden="true">
                        {slot!.itemId === 'disc_relic' ? '💿' : slot!.itemId === 'floppy_relic' ? '💾' : '📖'}
                      </span>
                      <small className="slot-relic-title">{slot!.relic!.title}</small>
                    </>
                  ) : <span className="slot-empty">·</span>}
                </button>
              );
            })}
          </div>
        </div>

        <p className="panel-key-hints">
          <kbd>{keyCombo('inventory', 'cancel')}</kbd>{t('关闭')}
        </p>
      </div>
    </div>
  );
};
