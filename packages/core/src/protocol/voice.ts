import type { PeerId, Vec3 } from '../adapters/index.js';

/** Pure echo quorum ledger and bell landmark coordinates shared by browser and daemon. Zero DOM / zero Node. */
export const ECHO_WINDOW_MS = 10_000;
export const ECHOES_NEEDED = 2;
export const BELL_LANDMARK_POS: Readonly<Pick<Vec3, 'x' | 'z'>> = { x: -8.5, z: 7.5 };

export interface EchoUtterance<T> {
  entry: T;
  pos: Vec3;
  at: number;
}

const keyOf = (peerId: PeerId, seq: number) => `${peerId}|${seq}`;

export const createEchoLedger = <T>() => {
  const recent = new Map<string, EchoUtterance<T> & { echoers: Set<PeerId> }>();
  return {
    record: (peerId: PeerId, seq: number, utterance: EchoUtterance<T>) => {
      for (const [key, u] of recent) if (utterance.at - u.at > ECHO_WINDOW_MS) recent.delete(key);
      recent.set(keyOf(peerId, seq), { ...utterance, echoers: new Set() });
    },
    echo: (peerId: PeerId, seq: number, by: PeerId, now: number, isNear: (pos: Vec3) => boolean): T | null => {
      const utterance = recent.get(keyOf(peerId, seq));
      if (!utterance || by === peerId || now - utterance.at > ECHO_WINDOW_MS || utterance.echoers.has(by) || !isNear(utterance.pos)) return null;
      utterance.echoers.add(by);
      return utterance.echoers.size === ECHOES_NEEDED ? utterance.entry : null;
    },
  };
};
