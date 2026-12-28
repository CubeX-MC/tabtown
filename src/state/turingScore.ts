import type { ActorKind } from '../types/protocol';

const MAX_GUESSES = 200;

export type Guess = 'human' | 'ai';
export interface GuessRecord {
  name: string;
  guess: Guess;
  /** 打标签那一刻对方的真实状态；揭晓时以此为准 */
  truth: Guess;
  isSettled: boolean;
}
export interface TuringState {
  guesses: Record<string, GuessRecord>;
  total: number;
  correct: number;
}
export const EMPTY_TURING: TuringState = { guesses: {}, total: 0, correct: 0 };

export const truthOf = (kind: ActorKind): Guess => (kind === 'human' ? 'human' : 'ai');

export const placeGuess = (state: TuringState, actorId: string, name: string, kind: ActorKind, guess: Guess): TuringState => {
  if (state.guesses[actorId]?.isSettled) return state;
  const entries = Object.entries({ ...state.guesses, [actorId]: { name, guess, truth: truthOf(kind), isSettled: false } });
  return { ...state, guesses: Object.fromEntries(entries.slice(-MAX_GUESSES)) };
};

export const settle = (state: TuringState, actorId: string): TuringState => {
  const record = state.guesses[actorId];
  if (!record || record.isSettled) return state;
  return {
    guesses: { ...state.guesses, [actorId]: { ...record, isSettled: true } },
    total: state.total + 1,
    correct: state.correct + Number(record.guess === record.truth),
  };
};
