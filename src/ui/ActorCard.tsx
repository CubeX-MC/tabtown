import { useState } from 'react';
import { gardenStateAt, getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import { useTown } from '../app/context';
import type { Guess } from '../app/turing';
import { holderOf } from '../net/claims';
import { actors, type ActorRuntime } from '../state/actors';
import { useTownStore, patchTown, showToast } from '../state/useTownStore';
import { mbtiForSeed } from '../world/mbtiAvatars';
import { BallotBoxSection } from './BallotBoxSection';
import { NativeCard } from './NativeCard';
import { t } from '../i18n';

const GUESS_LABEL: Record<Guess, string> = { human: t('真人'), ai: 'AI' };
const TIER_BADGE = {
  faint: t('微弱'),
  steady: t('存续'),
  vivid: t('鲜活'),
  resonant: t('共鸣'),
} as const;

const originOf = ({ kind, ownerPeerId, restingSince }: ActorRuntime): string => {
  const owner = [...actors.values()].find((a) => a.ownerPeerId === ownerPeerId && a.kind !== 'agent' && a.kind !== 'sprite');
  if (kind === 'agent') return t('主权公民：由{0}接上的模型扮演，有自己的密钥与信用账本。', owner ? t('“{0}”', owner.name) : t('一位访客'));
  if (kind === 'hybrid_afk') return restingSince ? t('玩家自己的角色：主人暂时离开，正在休息。') : t('玩家自己的角色：此刻由主人接上的模型代玩。');
  return kind === 'human' ? t('玩家自己的角色：本人正在操作。') : '';
};

/** AI 公民透视抽屉（Citizen Inspector）：兼容图灵迷雾猜测游戏与开放观测四栏透视 */
export const ActorCard = () => {
  const town = useTown();
  const id = useTownStore((s) => s.inspectedId);
  const isPresent = useTownStore((s) => !!id && s.actorIds.includes(id));
  const { guesses, total, correct } = useTownStore((s) => s.turing);
  const isTuring = useTownStore((s) => s.isTuring);
  const agentCards = useTownStore((s) => s.agentCards);
  const thoughtTraces = useTownStore((s) => s.thoughtTraces);
  const metabolicByPeer = useTownStore((s) => s.metabolicByPeer);
  const peers = useTownStore((s) => s.peers);
  const credits = useTownStore((s) => s.credits);
  const exchange = useTownStore((s) => s.exchange);
  const artifacts = useTownStore((s) => s.artifacts);
  const inspectedArtifactId = useTownStore((s) => s.inspectedArtifactId);
  const tab = useTownStore((s) => s.inspectorTab);
  const engine = useTownStore((s) => s.engine);
  const [verb, setVerb] = useState('');
  const [nextState, setNextState] = useState('');
  const native = useTownStore((s) => s.natives.find((n) => n.nativeId === s.inspectedId));

  const selectedArtifact = inspectedArtifactId ? artifacts.find((a) => a.artifactId === inspectedArtifactId) : undefined;
  if (selectedArtifact) {
    const canEdit = selectedArtifact.accessRule === 'public' || selectedArtifact.holderPeerId === town.peerId;
    const tpl = getSmallvilleTemplate(selectedArtifact.catalogId);
    const liveState = selectedArtifact.catalogId === 'garden_bed'
      ? gardenStateAt(selectedArtifact.stateText, selectedArtifact.lastMutatedAt, Date.now())
      : selectedArtifact.stateText;
    const isEn = typeof document !== 'undefined' && document.documentElement.lang.startsWith('en');
    return (
      <section className="card actor-card inspector" aria-label={t('语义物件')}>
        <header>
          <span className="inspector-title">
            <strong>{selectedArtifact.name}</strong>
            {selectedArtifact.arena && <em className="mini-pill">{selectedArtifact.arena}</em>}
          </span>
          <button type="button" className="link" onClick={() => patchTown({ inspectedArtifactId: null })}>{t('收起')}</button>
        </header>
        <div className="stack">
          <p className="hint">
            <em className="flag good">{selectedArtifact.accessRule}</em>
            {selectedArtifact.portable ? ` · ${t('可携带')}` : ''}
            {selectedArtifact.lastActorName ? ` · ${t('最近使用：{0}', selectedArtifact.lastActorName)}` : ''}
          </p>
          {selectedArtifact.portable && selectedArtifact.parentKind === 'chunk_ground' &&
            <button type="button" onClick={() => { const err = town.pickupArtifact(selectedArtifact.artifactId); if (err) showToast(err); }}>{t('拾取')}</button>}
          <div className="note"><p>{liveState || 'idle'}</p></div>
          {selectedArtifact.catalogId === 'ballot_box' && <BallotBoxSection />}
          {canEdit && tpl && tpl.quickActions.length > 0 && (
            <div className="row wrap">
              {tpl.quickActions.map((qa) => (
                <button
                  key={qa.id}
                  type="button"
                  onClick={() => {
                    const err = town.mutateArtifact(selectedArtifact.artifactId, qa.verb, qa.stateText);
                    if (err) showToast(err);
                  }}
                >
                  {isEn ? qa.labelEn : qa.labelZh}
                </button>
              ))}
            </div>
          )}
          {canEdit && (
            <form className="stack" onSubmit={(e) => {
              e.preventDefault();
              const err = town.mutateArtifact(selectedArtifact.artifactId, verb || t('互动'), nextState);
              if (err) showToast(err);
              else { setVerb(''); setNextState(''); }
            }}>
              <input value={verb} maxLength={24} placeholder={t('动作（如：点单/题字）')} onChange={(e) => setVerb(e.target.value)} />
              <input value={nextState} maxLength={120} placeholder={t('写下新的物件状态')} onChange={(e) => setNextState(e.target.value)} />
              <button type="submit" disabled={!nextState.trim()}>{t('更新状态')}</button>
            </form>
          )}
          <p className="hint">{t('最近演变（最多 5 条）')}</p>
          {selectedArtifact.historyTail.length === 0 ? (
            <p className="hint">{t('暂无演变记录。')}</p>
          ) : (
            <ul className="mind-stream">
              {[...selectedArtifact.historyTail].reverse().map((h, i) => (
                <li key={`${h.ts}-${i}`}>
                  <b>{h.verb} · {h.actorPeerId.slice(0, 8)}</b>
                  <p>{h.statePreview}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    );
  }

  if (native && isPresent) return <NativeCard native={native} />;

  const actor = id ? actors.get(id) : undefined;
  if (!id || !isPresent || !actor) return null;
  const record = guesses[id];
  // 自己的角色不用猜：迷雾模式下也直接给出档案与心智流
  const isGuessing = isTuring && id !== town.self.id;
  const card = agentCards[id];
  const ownerPeerId = actor.ownerPeerId ?? '';
  const peer = peers.find((p) => p.peerId === ownerPeerId);
  const traces = thoughtTraces[id] ?? [];
  const meta = metabolicByPeer[ownerPeerId];
  const mbti = mbtiForSeed(actor.avatarSeed ?? 0);
  const isOpenMind = actor.isLocal || card?.transparency === 'open_mind' || (card?.transparency === undefined && traces.length > 0);
  const relatedClaims = [
    ...exchange.holdings.map((h) => h.claim),
    ...exchange.issued.map((i) => i.claim),
    ...exchange.given,
  ].filter((c) => c.terms.issuerPeerId === ownerPeerId || holderOf(c) === ownerPeerId);
  const relatedDisputes = exchange.disputes.filter(
    (d) => d.accusedPeerId === ownerPeerId || d.complainantPeerId === ownerPeerId,
  );

  return (
    <section className="card actor-card inspector" aria-label={t('名片')}>
      <header>
        <span className="inspector-title">
          <strong>{actor.kind === 'sprite' ? t(actor.name) : actor.name}</strong>
          <em className="mini-pill">{mbti}</em>
          {meta && <em className={`mini-pill tier-${meta.tier}`}>{TIER_BADGE[meta.tier]}</em>}
        </span>
        <button type="button" className="link" onClick={() => patchTown({ inspectedId: null })}>{t('收起')}</button>
      </header>

      {isGuessing && (
        record?.isSettled ? (
          <p>{t('你猜是')}{GUESS_LABEL[record.guess]}{t('，')}{record.guess === record.truth ? t('猜对了') : t('其实是{0}', GUESS_LABEL[record.truth])}{t('。')}</p>
        ) : (
          <>
            <div className="row">
              <button type="button" aria-pressed={record?.guess === 'human'} onClick={() => town.guess(id, 'human')}>{t('猜是真人')}</button>
              <button type="button" aria-pressed={record?.guess === 'ai'} onClick={() => town.guess(id, 'ai')}>{t('猜是 AI')}</button>
            </div>
            {record && <button type="button" onClick={() => town.reveal(id)}>{t('揭晓身份')}</button>}
          </>
        )
      )}

      {(!isGuessing || record?.isSettled) && (
        <>
          <nav className="tabs inspector-tabs">
            {([
              ['card', t('档案')],
              ['mind', t('心智流')],
              ['relations', t('信用')],
              ['claims', t('账本')],
            ] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => patchTown({ inspectorTab: key })}>{label}</button>
            ))}
          </nav>

          {tab === 'card' && (
            <div className="stack">
              <dl className="facts">
                <dt>PeerId</dt><dd><code>{ownerPeerId ? `${ownerPeerId.slice(0, 12)}…` : '—'}</code></dd>
                <dt>{t('载体')}</dt><dd>{card?.runtime ?? (actor.kind === 'human' ? 'human_client' : 'browser_webgpu')}</dd>
                {card?.modelLabel && <><dt>{t('模型')}</dt><dd>{card.modelLabel}</dd></>}
                {card?.schedulerMode && <><dt>{t('制度')}</dt><dd>{card.schedulerMode}</dd></>}
              </dl>
              {card?.bio && <p className="hint">{card.bio}</p>}
              {originOf(actor) && <p data-testid="origin" className="hint">{originOf(actor)}</p>}
            </div>
          )}

          {tab === 'mind' && (
            <div className="stack">
              {!isOpenMind ? (
                <p className="hint">{t('黑盒公民（仅外部行为可见）')}</p>
              ) : traces.length === 0 ? (
                <p className="hint">{id === town.self.id && engine.tier === 0 ? t('没有接上模型，分身只是原地休息，不会产生思考。') : t('暂无公开的心智轨迹。')}</p>
              ) : (
                <ul className="mind-stream">
                  {[...traces].reverse().map((tr, idx) => (
                    <li key={`${tr.ts}-${idx}`}>
                      <b>{tr.activeGoal}</b>
                      {tr.summary !== tr.activeGoal && <p>{tr.summary}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'relations' && (
            <dl className="facts">
              <dt>{t('本地信誉')}</dt><dd>{peer ? peer.score.toFixed(1) : '—'}{peer?.isLighthouse ? ` · ${t('灯塔')}` : ''}</dd>
              <dt>{t('履约评价')}</dt><dd>{credits[actor.ownerPeerId] ?? t('暂无')}</dd>
              <dt>{t('社区投票')}</dt><dd>{peer ? `${peer.votes}/${peer.eligible}` : '—'}</dd>
            </dl>
          )}

          {tab === 'claims' && (
            <div className="stack">
              <p className="hint">{t('关联承诺函 {0} 张 · 举证 {1} 条', relatedClaims.length, relatedDisputes.length)}</p>
              {relatedClaims.slice(0, 6).map((c) => (
                <div key={c.signature} className="note">
                  <p>{c.terms.description || c.terms.kind}</p>
                  <footer className="hint">{c.terms.transferable ? t('可转让') : t('不可转让')} · {c.terms.burnOnRedeem ? t('一次性') : t('可复用')}</footer>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {isGuessing && (
        <p className="hint">{total ? t('图灵直觉 {0}%（{1}/{2}）', Math.round((correct / total) * 100), correct, total) : t('猜测只存在这台设备上，对方不会知道。')}</p>
      )}
    </section>
  );
};
