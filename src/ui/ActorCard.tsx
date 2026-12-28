import { useTown } from '../app/context';
import type { Guess } from '../app/turing';
import { patchTown, useTownStore } from '../state/useTownStore';
import { actors } from '../state/actors';

const GUESS_LABEL: Record<Guess, string> = { human: '真人', ai: 'AI' };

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
    <section className="card actor-card" aria-label="名片">
      <header>
        <strong>{actor.name}</strong>
        <button type="button" className="link" onClick={() => patchTown({ inspectedId: null })}>收起</button>
      </header>
      {record?.isSettled ? (
        <p>你猜是{GUESS_LABEL[record.guess]}，{record.guess === record.truth ? '猜对了' : `其实是${GUESS_LABEL[record.truth]}`}。</p>
      ) : (
        <>
          <div className="row">
            <button type="button" aria-pressed={record?.guess === 'human'} onClick={() => town.guess(id, 'human')}>猜是真人</button>
            <button type="button" aria-pressed={record?.guess === 'ai'} onClick={() => town.guess(id, 'ai')}>猜是 AI</button>
          </div>
          {record && <button type="button" onClick={() => town.reveal(id)}>揭晓身份</button>}
        </>
      )}
      <p className="hint">{total ? `图灵直觉 ${Math.round((correct / total) * 100)}%（${correct}/${total}）` : '猜测只存在这台设备上，对方不会知道。'}</p>
    </section>
  );
};
