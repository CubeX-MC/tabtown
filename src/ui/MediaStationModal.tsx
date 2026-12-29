/**
 * Tactile Media Station Modal (Gramophone turntable, 6-slot Bookshelf, 1-slot Lectern).
 * Strictly Chinese source keys wrapped in `t(...)` with complete English translations in `en.ts`.
 * Responsive: centered card on desktop, clean bottom sheet on mobile (<= 768px).
 */
import { useEffect, useState } from 'react';
import { computeFadeForProfile } from '../../packages/core/src/protocol/fading';
import { discLabelColor, hexToCssSafe } from './mediaColorHelper';
import { evaluateGramophoneState, BOOKSHELF_CAPACITY } from '../../packages/core/src/protocol/stations';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';

const fmtTime = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const TIER_ZH = {
  fresh: () => t('全新'),
  aged: () => t('微旧'),
  faded: () => t('褪色'),
  forgotten: () => t('遗忘'),
};

export const MediaStationModal = () => {
  const town = useTown();
  const inspectedArtifactId = useTownStore((s) => s.mediaStationId ?? s.inspectedArtifactId);
  const artifacts = useTownStore((s) => s.artifacts);
  const inv = useTownStore((s) => s.inventory);
  const seedersMap = useTownStore((s) => s.mediaSeedersByCid);
  const [now, setNow] = useState(Date.now());

  const artifact: SemanticArtifact | undefined = artifacts.find((a) => a.artifactId === inspectedArtifactId);
  const kind = artifact?.station?.kind ?? (
    artifact?.catalogId === 'gramophone' ? 'gramophone'
      : artifact?.catalogId === 'lectern' ? 'lectern'
        : artifact?.catalogId === 'bookshelf' ? 'bookshelf'
          : null
  );

  useEffect(() => {
    if (kind !== 'gramophone') return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [kind]);

  if (!artifact || !kind) return null;
  const close = () => patchTown({ inspectedArtifactId: null, mediaStationId: null });

  const act = (err: string | null | undefined, okMsg?: string) => {
    if (err) showToast(err);
    else if (okMsg) showToast(okMsg);
  };

  if (kind === 'gramophone') {
    const g = artifact.station?.kind === 'gramophone'
      ? artifact.station.gramophone
      : { disc: null, playing: false, startedAt: null, durationSec: 0, loop: true };
    const view = evaluateGramophoneState(g, now);
    const disc = g.disc;
    const fade = disc ? computeFadeForProfile(disc.lastTouchedAt, now, 'midi_tape') : null;
    const seeders = disc?.cid ? (seedersMap[disc.cid] ?? 0) : 0;
    const labelColor = disc ? hexToCssSafe(discLabelColor(disc.cid ?? disc.id)) : '#d98a3b';

    return (
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={t('留声机')}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}
      >
        <div className="relic-modal media-station-modal">
          <div className="artifact-actions">
            <button type="button" onClick={() => { const err = town.startHaul(artifact.artifactId); if (err) showToast(err); }}>{t('搬运 / 推动')}</button>
            <button type="button" onClick={() => { const err = town.damageArtifact(artifact.artifactId); if (err) showToast(err); }}>{t('敲击 / 破坏')}</button>
          </div>
          <div className="relic-header">
            <div className="relic-title-row">
              <span className="relic-icon" aria-hidden="true">📻</span>
              <div>
                <h2>{t('留声机')}</h2>
                <div className="relic-sub">
                  <span>{disc ? disc.title : t('空置 · 请放入黑胶唱片')}</span>
                </div>
              </div>
            </div>
            <button type="button" className="relic-close" onClick={close} aria-label={t('关闭')}>×</button>
          </div>

          <div className="turntable-card">
            <div className={`vinyl-disc ${view.isPlaying ? 'spinning' : ''}`}>
              <div className="vinyl-grooves" />
              <div className="vinyl-label" style={{ backgroundColor: disc ? labelColor : '#5c5248' }} />
              <div className="vinyl-spindle" />
            </div>

            <div className="turntable-info">
              <div className="turntable-title">
                {disc ? disc.title : t('尚未放入唱片')}
              </div>
              {disc && fade && (
                <div className="relic-badges">
                  <span className={`relic-pill tier-${fade.tier}`}>
                    {TIER_ZH[fade.tier]()} · {Math.round(fade.fade01 * 100)}% {t('褪色')}
                  </span>
                  <span className="relic-pill seeded">
                    {seeders > 0 ? t('{0} 个做种节点', seeders + 1) : t('仅本地持有')}
                  </span>
                </div>
              )}
              <div className="turntable-progress">
                <div className="turntable-bar">
                  <i style={{ width: `${Math.round(view.progress01 * 100)}%` }} />
                </div>
                <span className="midi-time">
                  {fmtTime(view.offsetSec)} / {fmtTime(g.durationSec)}
                </span>
              </div>
              <div className="turntable-actions">
                {disc && (
                  <>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => act(town.gramophoneToggle(artifact.artifactId))}
                    >
                      {view.isPlaying ? `⏸ ${t('暂停')}` : `▶ ${t('播放')}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => act(town.gramophoneEject(artifact.artifactId), t('已取出唱片'))}
                    >
                      ⏏ {t('取出唱片')}
                    </button>
                    <button
                      type="button"
                      onClick={() => act(town.restoreRelic(disc.id, false), t('已拂去灰尘，状态恢复全新'))}
                    >
                      ✨ {t('擦拭除尘')}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="station-section">
            <div className="station-section-title">{t('从背包放入黑胶唱片（仅限 .mid 唱片）')}</div>
            <div className="media-pack-grid">
              {inv.slots.map((slot, idx) => {
                const isDisc = slot?.kind === 'item' && slot.itemId === 'disc_relic' && !!slot.relic;
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`media-pack-slot ${isDisc ? 'highlight' : ''}`}
                    disabled={!slot}
                    onClick={() => {
                      if (!slot || slot.kind !== 'item') return;
                      if (!isDisc) {
                        showToast(t('留声机只能放入黑胶唱片'));
                        return;
                      }
                      void town.gramophoneInsert(artifact.artifactId, idx).then((err) => {
                        act(err, t('已放入唱片并开始公放'));
                      });
                    }}
                    title={slot?.kind === 'item' && slot.relic ? slot.relic.title : undefined}
                  >
                    <span className="slot-idx">{idx + 1}</span>
                    {isDisc ? (
                      <>
                        <span aria-hidden="true">💿</span>
                        <small className="slot-relic-title">{slot!.relic!.title}</small>
                      </>
                    ) : slot?.kind === 'item' && slot.relic ? (
                      <>
                        <span aria-hidden="true">{slot.itemId === 'floppy_relic' ? '💾' : '📖'}</span>
                        <small className="slot-relic-title">{slot.relic.title}</small>
                      </>
                    ) : (
                      <span className="slot-empty">·</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'lectern') {
    const relic = artifact.station?.kind === 'lectern' ? artifact.station.lectern.relic : null;
    return (
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={t('讲台')}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}
      >
        <div className="relic-modal media-station-modal">
          <div className="artifact-actions">
            <button type="button" onClick={() => { const err = town.startHaul(artifact.artifactId); if (err) showToast(err); }}>{t('搬运 / 推动')}</button>
            <button type="button" onClick={() => { const err = town.damageArtifact(artifact.artifactId); if (err) showToast(err); }}>{t('敲击 / 破坏')}</button>
          </div>
          <div className="relic-header">
            <div className="relic-title-row">
              <span className="relic-icon" aria-hidden="true">📖</span>
              <div>
                <h2>{t('讲台')}</h2>
                <div className="relic-sub">
                  <span>{relic ? relic.title : t('空置 · 可摆放书籍或软盘')}</span>
                </div>
              </div>
            </div>
            <button type="button" className="relic-close" onClick={close} aria-label={t('关闭')}>×</button>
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
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}
    >
      <div className="relic-modal media-station-modal">
        <div className="artifact-actions">
          <button type="button" onClick={() => { const err = town.startHaul(artifact.artifactId); if (err) showToast(err); }}>{t('搬运 / 推动')}</button>
          <button type="button" onClick={() => { const err = town.damageArtifact(artifact.artifactId); if (err) showToast(err); }}>{t('敲击 / 破坏')}</button>
        </div>
        <div className="relic-header">
          <div className="relic-title-row">
            <span className="relic-icon" aria-hidden="true">📚</span>
            <div>
              <h2>{t('书架')}</h2>
              <div className="relic-sub">
                <span>{t('已存放 {0}/{1} 件介质', slots.filter(Boolean).length, BOOKSHELF_CAPACITY)}</span>
              </div>
            </div>
          </div>
          <button type="button" className="relic-close" onClick={close} aria-label={t('关闭')}>×</button>
        </div>

        <div className="bookshelf-grid">
          {slots.map((r, i) => (
            <div key={i} className={`bookshelf-slot ${r ? 'filled' : ''}`}>
              {r ? (
                <>
                  <span aria-hidden="true" className="shelf-icon">
                    {r.form === 'disc' || (r.form as string) === 'cassette' ? '💿' : r.form === 'floppy' ? '💾' : '📖'}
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
      </div>
    </div>
  );
};
