import { useTown } from '../app/context';
import type { Guess } from '../app/turing';
import { patchTown, useTownStore } from '../state/useTownStore';
import { actors } from '../state/actors';
import { t } from '../i18n';

const GUESS_LABEL: Record<Guess, string> = { human: t('真人'), ai: 'AI' };

/** 点开别人的轻量名片：私下猜一猜，结果只存在本机 */
export const ActorCard = () => {
  const town = useTown();
  const id = useTownStore((s) => s.inspectedId);
  const isPresent = useTownStore((s) => !!id && s.actorIds.includes(id));
  const { guesses, total, correct } = useTownStore((s) => s.turing);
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
      <p className="hint">{total ? t('图灵直觉 {0}%（{1}/{2}）', Math.round((correct / total) * 100), correct, total) : t('猜测只存在这台设备上，对方不会知道。')}</p>
    </section>
  );
};
