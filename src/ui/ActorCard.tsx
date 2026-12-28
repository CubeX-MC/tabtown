import { useTown } from '../app/context';
import type { Guess } from '../app/turing';
import { patchTown, useTownStore } from '../state/useTownStore';
import { actors, type ActorRuntime } from '../state/actors';
import { t } from '../i18n';

const GUESS_LABEL: Record<Guess, string> = { human: t('真人'), ai: 'AI' };

/** 说清楚这个角色是谁的、现在由谁操作 */
const originOf = ({ kind, ownerPeerId, restingSince }: ActorRuntime): string => {
  const owner = [...actors.values()].find((a) => a.ownerPeerId === ownerPeerId && a.kind !== 'agent' && a.kind !== 'sprite');
  if (kind === 'agent') return t('临时居民：由{0}接上的模型扮演，人多了或主人离开就会退场。', owner ? t('“{0}”', owner.name) : t('一位访客'));
  if (kind === 'hybrid_afk') return restingSince ? t('玩家自己的角色：主人暂时离开，正在休息。') : t('玩家自己的角色：此刻由主人接上的模型代玩。');
  return kind === 'human' ? t('玩家自己的角色：本人正在操作。') : '';
};

/** 点开别人的轻量名片：私下猜一猜，结果只存在本机 */
export const ActorCard = () => {
  const town = useTown();
  const id = useTownStore((s) => s.inspectedId);
  const isPresent = useTownStore((s) => !!id && s.actorIds.includes(id));
  const { guesses, total, correct } = useTownStore((s) => s.turing);
  const isTuring = useTownStore((s) => s.isTuring);
  const actor = id ? actors.get(id) : undefined;
  if (!id || !isPresent || !actor) return null;
  const record = guesses[id];
  return (
    <section className="card actor-card" aria-label={t('名片')}>
      <header>
        <strong>{actor.kind === 'sprite' ? t(actor.name) : actor.name}</strong>
        <button type="button" className="link" onClick={() => patchTown({ inspectedId: null })}>{t('收起')}</button>
      </header>
      {record?.isSettled ? (
        <p>{t('你猜是')}{GUESS_LABEL[record.guess]}{t('，')}{record.guess === record.truth ? t('猜对了') : t('其实是{0}', GUESS_LABEL[record.truth])}{t('。')}</p>
      ) : (
        <>
          <div className="row">
            <button type="button" aria-pressed={record?.guess === 'human'} onClick={() => town.guess(id, 'human')}>{t('猜是真人')}</button>
            <button type="button" aria-pressed={record?.guess === 'ai'} onClick={() => town.guess(id, 'ai')}>{t('猜是 AI')}</button>
          </div>
          {record && <button type="button" onClick={() => town.reveal(id)}>{t('揭晓身份')}</button>}
        </>
      )}
      {(!isTuring || record?.isSettled) && originOf(actor) && <p data-testid="origin">{originOf(actor)}</p>}
      <p className="hint">{total ? t('图灵直觉 {0}%（{1}/{2}）', Math.round((correct / total) * 100), correct, total) : t('猜测只存在这台设备上，对方不会知道。')}</p>
    </section>
  );
};
