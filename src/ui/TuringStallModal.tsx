import { useState } from 'react';
import {
  answerTuring, currentCard, nextTuring, startTuringRound, turingVerdict,
  type TuringGameState, type TuringTruth,
} from '../app/turingGame';
import { Modal } from './Modal';

const BEST_KEY = 'tabtown-turing-stall-best';
const loadBest = (): number => {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
};
const saveBest = (correct: number) => {
  try { if (correct > loadBest()) localStorage.setItem(BEST_KEY, String(correct)); } catch { /* 隐私模式下不强求 */ }
};

const TRUTH_LABEL: Record<TuringTruth, string> = { human: '真人', ai: 'AI / 脚本' };

/**
 * 广场图灵摊位：看一条匿名线索，猜是真人还是 AI/脚本，揭晓计分。
 * 题目是预置示例题库并逐题标注来源，不冒充镇上访客（见 turingGame.ts）。
 * 战绩只存本机，不产生任何网络消息。
 */
export const TuringStallModal = () => {
  const [game, setGame] = useState<TuringGameState>(() => startTuringRound(Math.random));
  const [best, setBest] = useState(loadBest);
  const card = currentCard(game);
  const total = game.deck.length;

  const advance = () => {
    const next = nextTuring(game);
    if (next.phase === 'done') {
      saveBest(next.correct);
      setBest(loadBest());
    }
    setGame(next);
  };
  const restart = () => setGame(startTuringRound(Math.random, undefined, undefined, game.deck[game.deck.length - 1]));

  return (
    <Modal title="图灵摊位">
      <p className="hint">
        看一条匿名线索，猜说话/做事的是真人还是 AI、脚本。题目来自预置示例题库，
        揭晓时会标注来源——不冒充镇上访客。想猜真人，点开别人的名片玩「图灵直觉」。
      </p>
      <div className="row wrap" aria-label="战绩">
        <span>第 {Math.min(game.index + 1, total)}/{total} 题</span>
        <span>答对 {game.correct}/{game.answered}</span>
        {game.streak > 1 && <span>连胜 {game.streak}</span>}
        {best > 0 && <span className="hint">本机最佳一局 {best}/{total}</span>}
      </div>
      {card && (
        <>
          <div className="note turing-clue">
            <p>{card.kind === 'speech' ? `「${card.clue}」` : card.clue}</p>
            <footer><span>{card.kind === 'speech' ? '匿名发言' : '匿名行为线索'}</span></footer>
          </div>
          {game.phase === 'asking' ? (
            <div className="row turing-guess">
              <button type="button" onClick={() => setGame(answerTuring(game, 'human'))}>猜是真人</button>
              <button type="button" onClick={() => setGame(answerTuring(game, 'ai'))}>猜是 AI / 脚本</button>
            </div>
          ) : (
            <>
              <p role="status">
                {game.lastCorrect ? '猜对了。' : `没猜中——其实是${TRUTH_LABEL[card.truth]}。`}
                {card.tell}
              </p>
              <p className="hint">来源：{card.source}</p>
              <div className="row">
                <button type="button" className="primary" onClick={advance}>
                  {game.index + 1 >= total ? '看本局结果' : '下一题'}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {game.phase === 'done' && (
        <>
          <p role="status">本局答对 {game.correct}/{total}，最高连胜 {game.bestStreak}。{turingVerdict(game.correct, total)}。</p>
          <div className="row">
            <button type="button" className="primary" onClick={restart}>再来一局</button>
          </div>
        </>
      )}
    </Modal>
  );
};
