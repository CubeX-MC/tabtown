import { kvGet, kvSet } from '../crypto/idb';
import { actors } from '../state/actors';
import { patchTown } from '../state/useTownStore';
import { EMPTY_TURING, placeGuess, settle, truthOf, type Guess, type TuringState } from '../state/turingScore';

export type { Guess };

/** 图灵直觉：猜测与战绩只存在本机，不产生任何网络消息 */
const KEY = 'turing-intuition';
export const createTuring = () => {
  let state = EMPTY_TURING;
  const commit = (next: TuringState) => {
    if (next === state) return;
    state = next;
    patchTown({ turing: next });
    kvSet(KEY, next).catch((err: unknown) => console.warn('[turing] 战绩保存失败', err));
  };
  kvGet<TuringState>(KEY).then((stored) => {
    if (!stored) return;
    state = { ...EMPTY_TURING, ...stored, guesses: { ...stored.guesses, ...state.guesses } };
    patchTown({ turing: state });
  }, (err: unknown) => console.warn('[turing] 战绩读取失败', err));

  return {
    guess: (actorId: string, guess: Guess) => {
      const actor = actors.get(actorId);
      if (actor) commit(placeGuess(state, actorId, actor.name, actor.kind, guess));
    },
    reveal: (actorId: string) => commit(settle(state, actorId)),
    /** 对方在真人与托管之间切换时，之前的猜测自动揭晓 */
    watch: () => {
      for (const [id, record] of Object.entries(state.guesses)) {
        const actor = record.isSettled ? undefined : actors.get(id);
        if (actor && truthOf(actor.kind) !== record.truth) commit(settle(state, id));
      }
    },
  };
};
