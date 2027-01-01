/**
 * Tactile Relic Inspector modal / mobile bottom sheet (100% ZH source keys + EN dictionary).
 * - Text (.md/.txt/.abc/.html/.svg/etc.): zero-XSS safe Markdown AST or escaped <pre>.
 * - Vinyl Disc (.mid): reminds user to insert into a Gramophone for synchronized public playback.
 * - External pointers (magnet/https/ipfs/nostr): full unmasked target + copy + confirm open.
 * - 0-Seeder Lost Media state when no online peer or local store holds the CID.
 */
import { useEffect, useMemo, useState } from 'react';
import { applyFadeTint, computeFadeForProfile, hexToCss } from '../../packages/core/src/protocol/fading';
import { normalizeRelicForm, validatePointerUri, type MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import { parseSafeMarkdown, type InlineNode } from '../../packages/core/src/protocol/safeMarkdown';
import { useTown } from '../app/context';
import { playPaperRustle } from '../audio/foley';
import { t } from '../i18n';
import { keyLabel } from '../state/keymap';
import { defaultMediaBlobStore } from '../state/mediaBlobStore';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { isArtifactStageInputElement } from '../world/directActions';

const renderInline = (nodes: InlineNode[], onLinkClick: (href: string) => void) =>
  nodes.map((n, i) => {
    if (n.type === 'bold') return <strong key={i}>{n.value}</strong>;
    if (n.type === 'italic') return <em key={i}>{n.value}</em>;
    if (n.type === 'code') return <code key={i} className="relic-code">{n.value}</code>;
    if (n.type === 'link') {
      return (
        <button key={i} type="button" className="relic-inline-link" onClick={() => onLinkClick(n.href)}>
          {n.label}
        </button>
      );
    }
    return <span key={i}>{n.value}</span>;
  });

const formatAge = (ms: number): string => {
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return t('{0} 分钟', mins);
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('{0} 小时', hrs);
  return t('{0} 天', Math.floor(hrs / 24));
};

const FORM_ICON: Record<MediaRelicMeta['form'], string> = {
  book: '📖',
  disc: '💿',
  floppy: '💾',
};

const TIER_LABEL = {
  fresh: () => t('全新'),
  aged: () => t('微旧'),
  faded: () => t('褪色'),
  forgotten: () => t('遗忘'),
};

export const RelicModal = () => {
  const town = useTown();
  const inspectedRelicId = useTownStore((s) => s.inspectedRelicId);
  const relics = useTownStore((s) => s.relics);
  const artifacts = useTownStore((s) => s.artifacts);
  const inv = useTownStore((s) => s.inventory);
  const seedersMap = useTownStore((s) => s.mediaSeedersByCid);

  const relic = useMemo(() => {
    if (!inspectedRelicId) return null;
    const direct = relics.find((r) => r.id === inspectedRelicId);
    if (direct) return direct;
    for (const a of artifacts) {
      if (a.relic?.id === inspectedRelicId) return a.relic;
      if (a.station?.kind === 'lectern' && a.station.lectern.relic?.id === inspectedRelicId) return a.station.lectern.relic;
      if (a.station?.kind === 'gramophone' && a.station.gramophone.disc?.id === inspectedRelicId) return a.station.gramophone.disc;
      if (a.station?.kind === 'bookshelf') {
        const hit = a.station.bookshelf.slots.find((s) => s?.id === inspectedRelicId);
        if (hit) return hit;
      }
    }
    for (const slot of inv.slots) {
      if (slot?.kind === 'item' && slot.relic?.id === inspectedRelicId) return slot.relic;
    }
    return null;
  }, [relics, artifacts, inv.slots, inspectedRelicId]);

  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loading, setLoading] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [confirmUri, setConfirmUri] = useState<string | null>(null);

  const now = Date.now();
  const shellFade = relic ? computeFadeForProfile(relic.lastTouchedAt, now, 'relic_shell') : null;
  const contentFade = relic
    ? computeFadeForProfile(relic.lastTouchedAt, now, relic.kind === 'midi' ? 'midi_tape' : 'text_ink')
    : null;
  const pointerFade = relic?.pointerUri
    ? computeFadeForProfile(relic.pointerVerifiedAt ?? relic.createdAt, now, 'pointer_freshness')
    : null;

  useEffect(() => {
    if (!relic) return;
    playPaperRustle();
    let cancelled = false;
    setBytes(null);
    setConfirmUri(null);
    if (!relic.cid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const load = async () => {
      const isBlk = await defaultMediaBlobStore.isBlocked(relic.cid!);
      if (cancelled) return;
      setBlocked(isBlk);
      if (isBlk) {
        setLoading(false);
        return;
      }
      const isPin = await defaultMediaBlobStore.isPinned(relic.cid!);
      if (!cancelled) setPinned(isPin);
      const data = await town.fetchRelicBytes(relic.cid!);
      if (!cancelled) {
        setBytes(data);
        setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [relic?.id, relic?.cid, town]);

  useEffect(() => {
    if (!relic) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      patchTown({ inspectedRelicId: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [relic?.id]);

  if (!relic || !shellFade || !contentFade) return null;

  const form = normalizeRelicForm(relic.form);
  const peerSeeders = relic.cid ? (seedersMap[relic.cid] ?? 0) : 0;
  const totalSeeders = (bytes ? 1 : 0) + peerSeeders;
  const isLostMedia = !!relic.cid && !bytes && peerSeeders === 0 && !loading && !blocked;
  const pointerCheck = relic.pointerUri ? validatePointerUri(relic.pointerUri) : null;
  const paperBg = hexToCss(applyFadeTint(0xfbf5e6, contentFade.fade01, 0.85));
  const inkColor = hexToCss(applyFadeTint(0x2d241c, contentFade.fade01 * 0.65, 0.2));

  const close = () => patchTown({ inspectedRelicId: null });

  const decodedText = (() => {
    if (relic.kind !== 'text' || !bytes) return '';
    try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch { return ''; }
  })();

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      showToast(t('当前环境不支持复制'));
    }
  };

  const handlePinToggle = async () => {
    if (!relic.cid || !bytes) {
      showToast(t('本地暂无该内容，无法固定做种'));
      return;
    }
    const next = !pinned;
    await defaultMediaBlobStore.setPinned(relic.cid, next);
    setPinned(next);
    showToast(next ? t('已固定并在本地做种（免受 20MB 清理）') : t('已取消固定'));
  };

  const handleBlockShred = async () => {
    if (!relic.cid) return;
    await defaultMediaBlobStore.block(relic.cid);
    setBytes(null);
    setPinned(false);
    setBlocked(true);
    showToast(t('已粉碎本地副本并屏蔽该 CID'));
  };

  const looseArt = artifacts.find((a) => a.relic?.id === relic.id);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={relic.title}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}
    >
      <div className="relic-modal">
        <div className="relic-header">
          <div className="relic-title-row">
            <span className="relic-icon" aria-hidden="true">{FORM_ICON[form]}</span>
            <div>
              <h2>{relic.title}</h2>
              <div className="relic-sub">
                <span>{t('作者')} {relic.authorName}</span>
                {relic.cid && <span>· #{relic.cid.slice(0, 8)}</span>}
                <span>· {relic.ext}</span>
                {relic.copyOfId && <span>· {t('抄本')}</span>}
              </div>
            </div>
          </div>
          <button type="button" className="panel-close-btn relic-close" onClick={close} aria-label={t('关闭')}>
            <span className="close-x" aria-hidden="true">×</span>
            <kbd>{keyLabel('cancel')}</kbd>
          </button>
        </div>

        <div className="relic-badges">
          <span className={`relic-pill tier-${shellFade.tier}`}>
            {TIER_LABEL[shellFade.tier]()} · {Math.round(shellFade.fade01 * 100)}% {t('褪色')}
          </span>
          {relic.cid && (
            <span className={`relic-pill ${isLostMedia ? 'lost' : 'seeded'}`}>
              {isLostMedia
                ? t('0 做种节点 · 失落媒体')
                : t('{0} 个做种节点', totalSeeders)}
            </span>
          )}
          {pinned && <span className="relic-pill pinned">{t('已固定')}</span>}
        </div>

        <div className="relic-body">
          {blocked && (
            <div className="relic-empty blocked">
              <strong>{t('已在本地屏蔽')}</strong>
              <p>{t('你已粉碎并屏蔽该内容，本节点不会为它做种。')}</p>
              <button
                type="button"
                onClick={async () => {
                  if (!relic.cid) return;
                  await defaultMediaBlobStore.unblock(relic.cid);
                  setBlocked(false);
                  showToast(t('已解除屏蔽'));
                }}
              >
                {t('解除屏蔽')}
              </button>
            </div>
          )}

          {loading && !blocked && (
            <div className="relic-empty">
              <p>{t('正在向在线节点探测信号…')}</p>
            </div>
          )}

          {isLostMedia && (
            <div className="relic-empty lost">
              <strong>📡 {t('信号丢失 — 0 个在线节点')}</strong>
              <p>
                {t('当前没有在线节点持有 #{0}，请等待归档节点或居民重新上线。', relic.cid?.slice(0, 8) ?? '')}
              </p>
            </div>
          )}

          {relic.kind === 'text' && bytes && !blocked && (
            <div className="relic-paper" style={{ backgroundColor: paperBg, color: inkColor }}>
              {relic.ext.toLowerCase() === '.md' ? (
                <div className="relic-md">
                  {parseSafeMarkdown(decodedText).map((b, idx) => {
                    if (b.type === 'heading') {
                      if (b.level === 1) return <h1 key={idx}>{renderInline(b.inlines, setConfirmUri)}</h1>;
                      if (b.level === 2) return <h2 key={idx}>{renderInline(b.inlines, setConfirmUri)}</h2>;
                      return <h3 key={idx}>{renderInline(b.inlines, setConfirmUri)}</h3>;
                    }
                    if (b.type === 'blockquote') return <blockquote key={idx}>{renderInline(b.inlines, setConfirmUri)}</blockquote>;
                    if (b.type === 'list_item') return <div key={idx} className="relic-li">• {renderInline(b.inlines, setConfirmUri)}</div>;
                    if (b.type === 'code_block') return <pre key={idx} className="relic-pre"><code>{b.code}</code></pre>;
                    return <p key={idx}>{renderInline(b.inlines, setConfirmUri)}</p>;
                  })}
                </div>
              ) : (
                <pre className="relic-pre">{decodedText}</pre>
              )}
            </div>
          )}

          {relic.kind === 'midi' && !blocked && (
            <div className="relic-midi">
              <div className="turntable-title">💿 {relic.title}</div>
              <p className="midi-clarity">
                {t('需要放入留声机才能公放')}
              </p>
              <div className="midi-clarity">
                {t('音质清晰度')}：<strong>{Math.round((1 - contentFade.fade01) * 100)}%</strong>
              </div>
            </div>
          )}

          {relic.pointerUri && pointerCheck?.ok && (
            <div className="relic-pointer">
              <div className="pointer-head">
                <span className="pointer-scheme">{pointerCheck.scheme?.toUpperCase()}</span>
                <span className="pointer-age">
                  {t('上次验证')}：{pointerFade ? formatAge(pointerFade.ageMs) : t('{0} 分钟', 0)}
                </span>
              </div>
              <div className="pointer-uri" title={relic.pointerUri}>{relic.pointerUri}</div>
              <div className="pointer-actions">
                <button type="button" onClick={() => void handleCopy(relic.pointerUri!, t('已复制外链指针'))}>
                  {t('复制链接')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    town.restoreRelic(relic.id, true);
                    showToast(t('已验证外链仍有效'));
                  }}
                >
                  {t('验证有效')}
                </button>
                <button type="button" onClick={() => setConfirmUri(relic.pointerUri!)}>
                  {t('外部打开')}
                </button>
              </div>
            </div>
          )}

          {confirmUri && (
            <div className="pointer-confirm">
              <p><strong>{t('确认打开外部链接')}</strong></p>
              <code>{confirmUri}</code>
              <div className="pointer-actions">
                <button type="button" onClick={() => setConfirmUri(null)}>{t('取消')}</button>
                <a
                  href={validatePointerUri(confirmUri).ok ? confirmUri : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pointer-go"
                  onClick={() => setConfirmUri(null)}
                >
                  {t('继续打开')}
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="relic-footer">
          {looseArt && (
            <button
              type="button"
              onClick={() => {
                const err = town.pickupRelicArtifact(looseArt.artifactId);
                if (err) showToast(err);
                else { showToast(t('已拾取到背包')); close(); }
              }}
            >
              {t('拾取到背包')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              town.restoreRelic(relic.id, false);
              showToast(t('已拂去灰尘，状态恢复全新'));
            }}
          >
            {t('擦拭除尘')}
          </button>
          {relic.cid && (
            <button type="button" onClick={() => void handlePinToggle()} disabled={!bytes || blocked}>
              {pinned ? t('取消固定') : t('固定做种')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const err = town.copyRelic(relic.id);
              if (err) showToast(err);
              else showToast(t('已抄录一份副本'));
            }}
          >
            {t('抄录副本')}
          </button>
          {relic.cid && (
            <button type="button" className="danger" onClick={() => void handleBlockShred()}>
              {t('屏蔽并粉碎')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
