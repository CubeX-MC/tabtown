import { useEffect, useState, type FormEvent } from 'react';
import { tallyBallot, type BallotTally } from '../../packages/core/src/protocol/commitReveal';
import { useTown } from '../app/context';
import { showToast, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

const DURATIONS = [
  { id: '2m', label: '2m', ms: 2 * 60_000 },
  { id: '10m', label: '10m', ms: 10 * 60_000 },
  { id: '1h', label: '1h', ms: 60 * 60_000 },
] as const;

/** Zero-server Commit-Reveal secret ballot section embedded inside Smallville `ballot_box`. */
export const BallotBoxSection = () => {
  const town = useTown();
  const ballots = useTownStore((s) => s.ballots);
  const commits = useTownStore((s) => s.ballotCommits);
  const reveals = useTownStore((s) => s.ballotReveals);
  const [question, setQuestion] = useState('');
  const [optionsText, setOptionsText] = useState('Lantern Festival, Library Roof');
  const [durationMs, setDurationMs] = useState<number>(DURATIONS[0].ms);
  const [busy, setBusy] = useState(false);
  const [tallies, setTallies] = useState<Record<string, BallotTally>>({});
  const [myChoices, setMyChoices] = useState<Record<string, number>>({});

  // 选票内容在本地以 (choice, salt) 保存；只用于高亮自己那一票，不改变投票规则。
  useEffect(() => {
    let alive = true;
    void import('../crypto/idb').then(({ kvGet }) => kvGet<Record<string, { choice: number; salt: string }>>('tabtown-ballot-secrets'))
      .then((secrets) => { if (alive && secrets) setMyChoices(Object.fromEntries(Object.entries(secrets).map(([id, s]) => [id, s.choice]))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [ballots, commits]);
  const hasMyVote = (pollId: string, idx: number): boolean => myChoices[pollId] === idx;

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      Promise.all(ballots.map(async (p) => [p.pollId, await tallyBallot(p, commits, reveals)] as const))
        .then((rows) => { if (alive) setTallies(Object.fromEntries(rows)); })
        .catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, 2_000);
    return () => { alive = false; clearInterval(timer); };
  }, [ballots, commits, reveals]);

  const createPoll = async (e: FormEvent) => {
    e.preventDefault();
    const opts = optionsText.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (!question.trim() || opts.length < 2) return showToast(t('请输入问题和至少 2 个选项'));
    setBusy(true);
    try {
      await town.createBallotPoll({ question, options: opts, commitDurationMs: durationMs, revealDurationMs: durationMs });
      setQuestion('');
      showToast(t('已发起加密公投'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack ballot-section">
      <h3>{t('加密公投（Commit-Reveal）')}</h3>
      {ballots.length === 0 && <p className="hint">{t('暂无进行中的加密公投。')}</p>}
      {ballots.map((poll) => {
        const tally = tallies[poll.pollId];
        const hasMyCommit = commits.some((c) => c.pollId === poll.pollId && c.masterId === town.peerId);
        const hasMyReveal = reveals.some((r) => r.pollId === poll.pollId && r.masterId === town.peerId);
        const phase = tally?.phase ?? 'open_commit';
        return (
          <div key={poll.pollId} className="card ballot-card">
            <div className="role-head">
              <strong>{poll.question}</strong>
              <em className={`role-badge ${phase === 'tallied' ? 'active' : 'needs'}`}>
                {phase === 'open_commit' ? t('密封投票中') : phase === 'open_reveal' ? t('揭示验票中') : t('已计票')}
              </em>
            </div>
            <p className="hint">
              {t('已密封 {0} 票', tally?.sealedCount ?? 0)}
              {phase !== 'open_commit' && ` · ${t('已揭示 {0} 票', tally?.revealedCount ?? 0)}`}
            </p>
            <div className="row wrap">
              {poll.options.map((opt, idx) => (
                <button
                  key={`${poll.pollId}-${idx}`}
                  type="button"
                  // P1-21：最早一票有效；投出后锁定选项，避免界面允许改票而链上仍按第一票计。
                  disabled={busy || phase !== 'open_commit' || hasMyCommit}
                  aria-pressed={hasMyCommit ? hasMyVote(poll.pollId, idx) : undefined}
                  onClick={() => {
                    if (hasMyCommit) return;
                    void town.commitBallotVote(poll.pollId, idx).then(
                      () => showToast(t('已提交密封选票')),
                      (err: unknown) => showToast(err instanceof Error ? err.message : t('操作失败')),
                    );
                  }}
                >
                  {opt}{phase !== 'open_commit' && tally ? ` (${tally.counts[idx] ?? 0})` : ''}
                </button>
              ))}
            </div>
            {hasMyCommit && <p className="hint ballot-sealed-note">{t('已密封，不可更改')}</p>}
            {phase === 'open_reveal' && hasMyCommit && !hasMyReveal && (
              <button
                type="button"
                className="primary"
                onClick={() => void town.revealBallotVote(poll.pollId).then((r) => showToast(r ? t('已揭示选票') : t('未找到本地选票记录')))}
              >
                {t('揭示我的选票')}
              </button>
            )}
          </div>
        );
      })}
      <form className="stack" onSubmit={(e) => void createPoll(e)}>
        <input value={question} maxLength={120} placeholder={t('发起新公投问题…')} onChange={(e) => setQuestion(e.target.value)} />
        <input value={optionsText} placeholder={t('选项（逗号分隔，2–5 个）')} onChange={(e) => setOptionsText(e.target.value)} />
        <div className="row wrap">
          {DURATIONS.map((d) => (
            <button key={d.id} type="button" aria-pressed={durationMs === d.ms} onClick={() => setDurationMs(d.ms)}>{d.label}</button>
          ))}
          <button type="submit" className="primary" disabled={busy || !question.trim()}>{busy ? t('计算 PoW…') : t('发起公投')}</button>
        </div>
      </form>
    </div>
  );
};
