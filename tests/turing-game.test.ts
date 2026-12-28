import { describe, expect, test } from 'vitest';
import {
  answerTuring, cardById, currentCard, nextTuring, startTuringRound, turingVerdict,
  TURING_CARDS, TURING_ROUND_SIZE, type TuringGameState,
} from '../src/app/turingGame';
import { mulberry32 } from '../src/world/random';

const playOut = (state: TuringGameState, guessRight: boolean): TuringGameState => {
  let s = state;
  while (s.phase !== 'done') {
    const truth = currentCard(s)!.truth;
    s = nextTuring(answerTuring(s, guessRight ? truth : truth === 'human' ? 'ai' : 'human'));
  }
  return s;
};

describe('广场图灵摊位', () => {
  test('题库诚实标注：真人/AI 各半、id 不重复、每题有来源与判读要点', () => {
    expect(TURING_CARDS.filter((c) => c.truth === 'human')).toHaveLength(TURING_CARDS.length / 2);
    expect(new Set(TURING_CARDS.map((c) => c.id)).size).toBe(TURING_CARDS.length);
    for (const card of TURING_CARDS) {
      expect(card.clue.length).toBeGreaterThan(0);
      expect(card.source).toContain('预置题库');
      expect(card.tell.length).toBeGreaterThan(0);
    }
    expect(TURING_CARDS.some((c) => c.kind === 'behavior')).toBe(true);
    expect(TURING_CARDS.some((c) => c.kind === 'speech')).toBe(true);
    expect(() => cardById('不存在')).toThrow(RangeError);
  });

  test('抽题：每局定长、局内不重复、上一局末题不打头、题数越界抛错', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const round = startTuringRound(mulberry32(seed), TURING_CARDS, TURING_ROUND_SIZE, TURING_CARDS[seed % TURING_CARDS.length]!.id);
      expect(round.deck).toHaveLength(TURING_ROUND_SIZE);
      expect(new Set(round.deck).size).toBe(TURING_ROUND_SIZE);
      expect(round.deck[0]).not.toBe(TURING_CARDS[seed % TURING_CARDS.length]!.id);
      expect(round.phase).toBe('asking');
      expect(currentCard(round)!.id).toBe(round.deck[0]);
    }
    expect(() => startTuringRound(mulberry32(1), TURING_CARDS, 0)).toThrow(RangeError);
    expect(() => startTuringRound(mulberry32(1), TURING_CARDS, TURING_CARDS.length + 1)).toThrow(RangeError);
  });

  test('答题计分与连胜：答对累加、答错断连、重复答题不重复计分', () => {
    let s = startTuringRound(mulberry32(7));
    const truth = currentCard(s)!.truth;
    s = answerTuring(s, truth);
    expect(s).toMatchObject({ phase: 'revealed', answered: 1, correct: 1, streak: 1, bestStreak: 1, lastCorrect: true });
    expect(answerTuring(s, truth)).toBe(s); // 已揭晓再点不算
    s = nextTuring(s);
    expect(s).toMatchObject({ phase: 'asking', index: 1, lastGuess: null });
    const wrong = currentCard(s)!.truth === 'human' ? 'ai' : 'human';
    s = answerTuring(s, wrong);
    expect(s).toMatchObject({ answered: 2, correct: 1, streak: 0, bestStreak: 1, lastCorrect: false });
    expect(nextTuring(startTuringRound(mulberry32(7)))).toMatchObject({ phase: 'asking', index: 0 }); // 未答不能跳题
  });

  test('整局走完进入 done，全对与全错的账目与评语', () => {
    const perfect = playOut(startTuringRound(mulberry32(3)), true);
    expect(perfect).toMatchObject({
      phase: 'done', answered: TURING_ROUND_SIZE, correct: TURING_ROUND_SIZE,
      streak: TURING_ROUND_SIZE, bestStreak: TURING_ROUND_SIZE,
    });
    expect(currentCard(perfect)).toBeNull();
    expect(answerTuring(perfect, 'human')).toBe(perfect);
    const zero = playOut(startTuringRound(mulberry32(3)), false);
    expect(zero).toMatchObject({ phase: 'done', correct: 0, streak: 0, bestStreak: 0 });
    expect(turingVerdict(5, 5)).toContain('全对');
    expect(turingVerdict(2, 5)).toContain('抛硬币');
    expect(turingVerdict(0, 0)).toBe('还没答题');
  });
});
