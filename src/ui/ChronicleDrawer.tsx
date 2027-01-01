import { useEffect, useMemo, useState } from 'react';
import {
  exportChronicleJson,
  exportChronicleMarkdown,
  type ChronicleCategory,
} from '../../packages/core/src/protocol/chronicle';
import { tallyBallot, type BallotTally } from '../../packages/core/src/protocol/commitReveal';
import { useTown } from '../app/context';
import { buildChronicleEntries, filterChronicle, localizeChronicleEntries } from '../state/chronicle';
import { keyLabel } from '../state/keymap';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { downloadText } from './download';
import { LOCALE, t } from '../i18n';

const CATS: readonly { id: 'all' | ChronicleCategory; label: () => string }[] = [
  { id: 'all', label: () => t('全部') },
  { id: 'civic', label: () => t('市政与公投') },
  { id: 'creations', label: () => t('造物与设施') },
  { id: 'social', label: () => t('社交与凭证') },
  { id: 'checkpoints', label: () => t('状态检查点') },
];

/** Read-only newspaper-style Town Chronicle drawer (AT Protocol read/write separation). */
export const ChronicleDrawer = () => {
  const town = useTown();
  const isOpen = useTownStore((s) => s.isChronicleOpen);
  const artifacts = useTownStore((s) => s.artifacts);
  const props = useTownStore((s) => s.props);
  const worldLog = useTownStore((s) => s.worldLog);
  const incidents = useTownStore((s) => s.incidents);
  const ballots = useTownStore((s) => s.ballots);
  const commits = useTownStore((s) => s.ballotCommits);
  const reveals = useTownStore((s) => s.ballotReveals);
  const checkpoints = useTownStore((s) => s.checkpoints);
  const relics = useTownStore((s) => s.relics);
  const rediscoveredRelics = useTownStore((s) => s.rediscoveredRelics);
  const chunk = useTownStore((s) => s.chunk);
  const [cat, setCat] = useState<'all' | ChronicleCategory>('all');
  const [tallies, setTallies] = useState<Record<string, BallotTally>>({});

  useEffect(() => {
    if (!isOpen || !ballots.length) return;
    let alive = true;
    Promise.all(ballots.map(async (p) => [p.pollId, await tallyBallot(p, commits, reveals)] as const))
      .then((rows) => { if (alive) setTallies(Object.fromEntries(rows)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isOpen, ballots, commits, reveals]);

  // P1-23：Esc 关闭日报抽屉（之前被全局热键屏蔽却没有自己的关闭键）。
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      patchTown({ isChronicleOpen: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const entries = useMemo(() => localizeChronicleEntries(buildChronicleEntries({
    artifacts,
    props,
    worldLog,
    incidents,
    ballots: ballots.map((poll) => ({ poll, tally: tallies[poll.pollId] })),
    checkpoints,
    relics,
    rediscoveredRelics,
  })), [artifacts, props, worldLog, incidents, ballots, tallies, checkpoints, relics, rediscoveredRelics]);

  const shown = useMemo(() => filterChronicle(entries, cat), [entries, cat]);

  if (!isOpen) return null;

  const exportMd = () => {
    downloadText(exportChronicleMarkdown(shown, { chunk }), `tabtown-chronicle-${chunk}.md`);
    showToast(t('已导出小镇日报 Markdown'));
  };
  const exportJson = () => {
    downloadText(exportChronicleJson(shown, { chunk }), `tabtown-chronicle-${chunk}.json`);
    showToast(t('已导出小镇日报 JSON'));
  };

  return (
    <aside className="card chronicle-drawer" aria-label={t('小镇日报')}>
      <header className="chronicle-head">
        <div>
          <strong>{t('小镇日报')}</strong>
          <small className="hint"> · {t('只读观察')}</small>
        </div>
        <button type="button" className="link" onClick={() => patchTown({ isChronicleOpen: false })}>{t('关闭')} <kbd>{keyLabel('cancel')}</kbd></button>
      </header>

      <div className="row wrap chronicle-filters" role="tablist" aria-label={t('日报分类')}>
        {CATS.map(({ id, label }) => (
          <button key={id} type="button" role="tab" aria-selected={cat === id} aria-pressed={cat === id} onClick={() => setCat(id)}>
            {label()}
          </button>
        ))}
      </div>

      <div className="row wrap">
        <button type="button" onClick={exportMd}>{t('导出 Markdown')}</button>
        <button type="button" onClick={exportJson}>{t('导出 JSON')}</button>
        <button type="button" onClick={() => void town.publishCheckpoint().then(() => showToast(t('已生成 Merkle 检查点')), () => showToast(t('操作失败')))}>
          {t('签发检查点')}
        </button>
      </div>

      <ol className="chronicle-list">
        {shown.length === 0 && <li className="hint">{t('暂时还没有可记录的验证事件。')}</li>}
        {shown.map((e) => (
          <li key={e.id} className={`chronicle-item cat-${e.category}`}>
            <div className="chronicle-meta">
              <span className="mini-pill">{CATS.find((c) => c.id === e.category)?.label() ?? t('全部')}</span>
              <span>{e.verified ? '✓' : '·'} {e.actorName}</span>
              <time>{new Date(e.ts).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
            <p>{e.summary}</p>
          </li>
        ))}
      </ol>
    </aside>
  );
};
