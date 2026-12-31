import { createEchoLedger, ECHO_WINDOW_MS } from '../../packages/core/src/protocol/voice';
import { actors, selvesOf } from '../state/actors';
import { bell } from '../state/fx';
import { patchTown, pushChat, useTownStore, type ChatEntry } from '../state/useTownStore';
import type { LinkPayload, PeerId, Vec3 } from '../types/protocol';
import { BELL_COOLDOWN_MS, BELL_REACH_M, BELL_SLACK_M, HEARING_LIMIT } from '../types/world';
import { LANDMARKS } from '../world/layout';
import { t } from '../i18n';

export { BELL_REACH_M, createEchoLedger };
const CLOCK_SLACK_MS = 2_000;
const BANNER_MS = 9_000;

export interface VoiceDeps {
  peerId: PeerId;
  broadcast: (payload: LinkPayload) => void;
}

/** 突破近场的两种方式：广场钟楼，以及邻居附议 */
export const createVoice = ({ peerId, broadcast }: VoiceDeps) => {
  const ledger = createEchoLedger<ChatEntry>();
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
    const isNear = (pos: Vec3) => selvesOf(by).some((a) => Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z) <= HEARING_LIMIT);
    const upgraded = ledger.echo(author, seq, by, Date.now(), isNear);
    if (upgraded) amplify(upgraded);
  };

  const toll = (actorId: string, author: PeerId, text: string) => {
    const now = Date.now();
    rungAt = now;
    bell.rungAt = now;
    const actor = actors.get(actorId);
    const entry: ChatEntry = {
      id: crypto.randomUUID(), seq: 0, actorId, peerId: author, name: actor?.name ?? t('远处的人'), kind: actor?.kind ?? 'human',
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
