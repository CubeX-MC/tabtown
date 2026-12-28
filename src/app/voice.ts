import { actors } from '../state/actors';
import { bell } from '../state/fx';
import { patchTown, pushChat, useTownStore, type ChatEntry } from '../state/useTownStore';
import type { LinkPayload, PeerId, Vec3 } from '../types/protocol';
import { BELL_COOLDOWN_MS, HEARING_LIMIT } from '../types/world';
import { LANDMARKS } from '../world/layout';

const ECHO_WINDOW_MS = 10_000;
const ECHOES_NEEDED = 2;
export const BELL_REACH_M = 4;
/** 远端位置有延迟，敲钟距离放宽核对 */
const BELL_SLACK_M = 4;
const CLOCK_SLACK_MS = 2_000;
const BANNER_MS = 9_000;

interface Utterance {
  entry: ChatEntry;
  pos: Vec3;
  at: number;
  echoers: Set<PeerId>;
}

const keyOf = (peerId: PeerId, seq: number) => `${peerId}|${seq}`;

/** 附议计数：每个客户端各自统计，10 秒内有两位不同的邻居附议即升级 */
export const createEchoLedger = () => {
  const recent = new Map<string, Utterance>();
  return {
    record: (peerId: PeerId, seq: number, utterance: Omit<Utterance, 'echoers'>) => {
      for (const [key, u] of recent) if (utterance.at - u.at > ECHO_WINDOW_MS) recent.delete(key);
      recent.set(keyOf(peerId, seq), { ...utterance, echoers: new Set() });
    },
    /** 恰好凑满人数的那一次返回原发言，其余返回 null */
    echo: (peerId: PeerId, seq: number, by: PeerId, now: number, isNear: (pos: Vec3) => boolean): ChatEntry | null => {
      const utterance = recent.get(keyOf(peerId, seq));
      if (!utterance || by === peerId || now - utterance.at > ECHO_WINDOW_MS || utterance.echoers.has(by) || !isNear(utterance.pos)) return null;
      utterance.echoers.add(by);
      return utterance.echoers.size === ECHOES_NEEDED ? utterance.entry : null;
    },
  };
};

export interface VoiceDeps {
  peerId: PeerId;
  broadcast: (payload: LinkPayload) => void;
  actorIdOf: (peerId: PeerId) => string;
}

/** 突破近场的两种方式：广场钟楼，以及邻居附议 */
export const createVoice = ({ peerId, broadcast, actorIdOf }: VoiceDeps) => {
  const ledger = createEchoLedger();
  let rungAt = 0;
  let bannerTimer: ReturnType<typeof setTimeout> | undefined;

  const announce = (name: string, text: string) => {
    patchTown({ banner: { name, text } });
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => patchTown({ banner: null }), BANNER_MS);
  };

  const amplify = (entry: ChatEntry) => {
    const { chat } = useTownStore.getState();
    if (chat.some((c) => c.id === entry.id)) patchTown({ chat: chat.map((c) => (c.id === entry.id ? { ...entry, isAmplified: true } : c)) });
    else pushChat({ ...entry, isAmplified: true });
    announce(entry.name, entry.text);
  };

  const applyEcho = (author: PeerId, seq: number, by: PeerId) => {
    const actor = actors.get(actorIdOf(by));
    const isNear = (pos: Vec3) => !!actor && Math.hypot(actor.pos.x - pos.x, actor.pos.z - pos.z) <= HEARING_LIMIT;
    const upgraded = ledger.echo(author, seq, by, Date.now(), isNear);
    if (upgraded) amplify(upgraded);
  };

  const toll = (actorId: string, author: PeerId, text: string) => {
    const now = Date.now();
    rungAt = now;
    bell.rungAt = now;
    const actor = actors.get(actorId);
    const entry: ChatEntry = {
      id: crypto.randomUUID(), seq: 0, actorId, peerId: author, name: actor?.name ?? '远处的人', kind: actor?.kind ?? 'human',
      text, channel: 'chunk', at: now, isSelf: author === peerId, isAmplified: true,
    };
    pushChat(entry);
    announce(entry.name, text);
  };
  const cooldownMs = () => Math.max(0, rungAt + BELL_COOLDOWN_MS - Date.now());

  return {
    record: ledger.record,
    cooldownMs,
    echo: (entry: ChatEntry) => {
      if (Date.now() - entry.at > ECHO_WINDOW_MS) return;
      broadcast({ type: 'chat_echo', targetEventSeq: entry.seq, targetPeerId: entry.peerId });
      applyEcho(entry.peerId, entry.seq, peerId);
      patchTown((s) => ({ chat: s.chat.map((c) => (c.id === entry.id ? { ...c, isEchoed: true } : c)) }));
    },
    onEcho: (payload: Extract<LinkPayload, { type: 'chat_echo' }>, by: PeerId) => applyEcho(payload.targetPeerId, payload.targetEventSeq, by),
    ring: (actorId: string, text: string) => {
      broadcast({ type: 'bell_broadcast', actorId, text, chunk: '0_0' });
      toll(actorId, peerId, text);
    },
    /** 冷却与距离都由接收端各自核对，改过代码的客户端无法借此刷屏 */
    onBell: ({ actorId, text }: Extract<LinkPayload, { type: 'bell_broadcast' }>, by: PeerId) => {
      const actor = actors.get(actorId);
      const isAtBell = !!actor && Math.hypot(actor.pos.x - LANDMARKS.bell.x, actor.pos.z - LANDMARKS.bell.z) <= BELL_REACH_M + BELL_SLACK_M;
      if (isAtBell && cooldownMs() <= CLOCK_SLACK_MS) toll(actorId, by, text);
    },
    close: () => clearTimeout(bannerTimer),
  };
};

export type Voice = ReturnType<typeof createVoice>;
