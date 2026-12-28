import { useState } from 'react';
import {
  answerTuring, currentCard, mixBank, nextTuring, startTuringRound, turingVerdict,
  type TuringGameState, type TuringTruth,
} from '../app/turingGame';
import { useTown } from '../app/context';
import { patchTown, useTownStore } from '../state/useTownStore';
import { Modal } from './Modal';
import { t } from '../i18n';

const BEST_KEY = 'tabtown-turing-stall-best';
const loadBest = (): number => {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
};
const saveBest = (correct: number) => {
  try { if (correct > loadBest()) localStorage.setItem(BEST_KEY, String(correct)); } catch { /* 隐私模式下不强求 */ }
};

const TRUTH_LABEL: Record<TuringTruth, string> = { human: t('真人'), ai: t('AI / 脚本') };

/**
 * 广场图灵摊位：看一条匿名线索，猜是真人还是 AI/脚本，揭晓计分。
 * 题目来自预置题库，以及镇上的人自愿匿名出题的发言，揭晓时逐题标注来源。
 * 战绩只存本机，不产生任何网络消息。
 */
export const TuringStallModal = () => {
  const town = useTown();
  const isQuizzable = useTownStore((s) => s.isQuizzable);
  const [bank, setBank] = useState(() => mixBank(Math.random, town.quizCards()));
  const [game, setGame] = useState<TuringGameState>(() => startTuringRound(Math.random, bank));
  const [best, setBest] = useState(loadBest);
  const card = currentCard(game, bank);
  const total = game.deck.length;

  const advance = () => {
    const next = nextTuring(game);
    if (next.phase === 'done') {
      saveBest(next.correct);
      setBest(loadBest());
    }
    setGame(next);
  };
  const restart = () => {
    const next = mixBank(Math.random, town.quizCards());
    setBank(next);
    setGame(startTuringRound(Math.random, next, undefined, game.deck.at(-1)));
  };

  return (
    <Modal title={t('图灵摊位')}>
      <p className="hint">
        {t('看一条匿名线索，猜说话、做事的是真人还是 AI、脚本。题目来自预置题库， 也可能是镇上有人自愿拿来出题的真实发言，揭晓时会写明来源。')}
      </p>
      <div className="row wrap" aria-label={t('战绩')}>
        <span>{t('第')}{' '}{Math.min(game.index + 1, total)}/{total}{' '}{t('题')}</span>
        <span>{t('答对')}{' '}{game.correct}/{game.answered}</span>
        {game.streak > 1 && <span>{t('连胜')}{' '}{game.streak}</span>}
        {best > 0 && <span className="hint">{t('本机最佳一局')}{' '}{best}/{total}</span>}
      </div>
      {card && (
        <>
          <div className="note turing-clue">
            <p>{card.kind === 'speech' ? t('「{0}」', card.clue) : card.clue}</p>
            <footer><span>{card.kind === 'speech' ? t('匿名发言') : t('匿名行为线索')}</span></footer>
          </div>
          {game.phase === 'asking' ? (
            <div className="row turing-guess">
              <button type="button" onClick={() => setGame(answerTuring(game, 'human', bank))}>{t('猜是真人')}</button>
              <button type="button" onClick={() => setGame(answerTuring(game, 'ai', bank))}>{t('猜是 AI / 脚本')}</button>
            </div>
          ) : (
            <>
              <p role="status">
                {game.lastCorrect ? t('猜对了。') : t('没猜中——其实是{0}。', TRUTH_LABEL[card.truth])}
                {card.tell}
              </p>
              <p className="hint">{t('来源：')}{card.source}</p>
              <div className="row">
                <button type="button" className="primary" onClick={advance}>
                  {game.index + 1 >= total ? t('看本局结果') : t('下一题')}
                </button>
              </div>
            </>
          )}
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={isQuizzable} onChange={(e) => patchTown({ isQuizzable: e.target.checked })} />
        {t('我接下来的公开发言可以匿名出题')}
      </label>
      <p className="hint">{t('默认关闭，只在这次打开小镇期间有效。勾选后，听见你说话的人可能在自己的摊位上抽到这句话，不显示你的名字。')}</p>
      {game.phase === 'done' && (
        <>
          <p role="status">{t('本局答对')}{' '}{game.correct}/{total}{t('，最高连胜')}{' '}{game.bestStreak}{t('。')}{turingVerdict(game.correct, total)}{t('。')}</p>
          <div className="row">
            <button type="button" className="primary" onClick={restart}>{t('再来一局')}</button>
          </div>
        </>
      )}
    </Modal>
  );
};
