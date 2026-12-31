import { CHAT_PROXIMITY_RADIUS_M } from '../protocol/salience.js';

export const FACE_TO_FACE_M = 6;
export const PAIR_COOLDOWN_MS = 120_000;
export const MAX_DYADIC_TURNS = 3;
const SESSION_IDLE_MS = 45_000;
const goodbye = /再见|拜拜|先走了|回头聊|下次聊|\b(?:bye|goodbye|see you)\b/i;

export interface Citizen {
  id: string;
  name: string;
  pos?: { x: number; z: number };
}

export interface ChatTurn {
  actorId: string;
  name: string;
  kind?: string;
  text: string;
  targetActorId?: string;
  targetName?: string;
  isDirectQuestion?: boolean;
  replyToEventId?: string;
  pos?: Citizen['pos'];
}

const distance = (a: Citizen['pos'], b: Citizen['pos']) =>
  a && b ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity;

/** Explicit routing wins over incidental mentions. Legacy packets use the first named addressee. */
export const addressedTo = (self: Citizen, line: ChatTurn, peers: readonly Citizen[]) => {
  if (line.targetActorId) return line.targetActorId === self.id ? 'self' : 'other';
  if (line.targetName) return line.targetName.trim().toLowerCase() === self.name.toLowerCase() ? 'self' : 'other';
  if (line.isDirectQuestion) return 'self';
  const text = line.text.toLowerCase();
  let first = Infinity;
  let recipient: Citizen | undefined;
  for (const peer of [self, ...peers]) {
    if (!peer.name || peer.id === line.actorId) continue;
    const name = peer.name.toLowerCase();
    const offset = text.indexOf(name);
    if (offset < 0 || offset > first || (offset === first && name.length <= recipient!.name.length)) continue;
    if (/[a-z0-9]/.test(name[0]!) && /[a-z0-9]/.test(text[offset - 1] ?? '')) continue;
    if (/[a-z0-9]/.test(name.at(-1)!) && /[a-z0-9]/.test(text[offset + name.length] ?? '')) continue;
    first = offset;
    recipient = peer;
  }
  if (recipient) return recipient.id === self.id ? 'self' : 'other';
  return /(?:^|[\s，,。！!？?;；(（])[@＠][^\s@＠]+/.test(text) ? 'other' : 'public';
};

/** Never pass overheard dialogue to retrieval, the social ledger or a generation prompt. */
export const filterInboxForCitizen = <T extends ChatTurn>(
  self: Citizen, messages: readonly T[], nearbyPeers: readonly Citizen[], activePartnerId?: string | null,
): { messages: T[]; ambient?: string } => {
  const speakers = new Set<string>();
  const visible = messages.filter((m) => {
    if (m.actorId === self.id) return false;
    const to = addressedTo(self, m, nearbyPeers);
    if (m.kind === 'human' || m.isDirectQuestion) return to !== 'other';
    if (to === 'self' || (to === 'public' && activePartnerId === m.actorId)) return true;
    speakers.add(m.name);
    const target = nearbyPeers.find((p) => p.id === m.targetActorId || p.name === m.targetName);
    if (target) speakers.add(target.name);
    return false;
  });
  return {
    messages: visible,
    ...(speakers.size ? { ambient: '[ambient] ' + [...speakers].slice(0, 3).join(' / ') + ' chatting nearby' } : {}),
  };
};

interface Session {
  partnerId: string;
  received: number;
  sent: number;
  lastAt: number;
}

/** Per citizen, in memory only. Callers supply the clock and the actual acting position. */
export class ConversationManager {
  private session?: Session;
  private readonly cooldown = new Map<string, number>();

  constructor(private readonly maxTurns = MAX_DYADIC_TURNS, private readonly cooldownMs = PAIR_COOLDOWN_MS) {}

  end(now: number) {
    if (this.session) this.cooldown.set(this.session.partnerId, now + Math.max(PAIR_COOLDOWN_MS, this.cooldownMs));
    this.session = undefined;
  }

  activePartnerId(now: number) {
    if (this.session && now - this.session.lastAt >= SESSION_IDLE_MS) this.end(this.session.lastAt);
    return this.session?.partnerId;
  }

  shouldInitiate(id: string, dist: number, now: number) {
    if (this.activePartnerId(now) || !(dist <= FACE_TO_FACE_M) || this.maxTurns <= 0) return false;
    for (const [key, until] of this.cooldown) if (now >= until) this.cooldown.delete(key);
    return !this.cooldown.has(id);
  }

  /** Reserve exactly one partner on acceptance. Unaddressed legacy AI speech goes to the closest listener. */
  receive(self: Citizen, line: ChatTurn, peers: readonly Citizen[], now: number, working = false): boolean {
    const id = line.actorId;
    const to = addressedTo(self, line, peers);
    if (self.id === id || to === 'other') return false;
    const dist = distance(self.pos, line.pos);
    if (line.isDirectQuestion || line.kind === 'human') {
      if (!line.isDirectQuestion && !(dist <= CHAT_PROXIMITY_RADIUS_M)) return false;
      this.session = undefined;
      return true;
    }
    if (working || !(dist <= FACE_TO_FACE_M)) return false;
    const active = this.activePartnerId(now);
    if (active && active !== id) return false;
    if (goodbye.test(line.text)) {
      if (active) this.end(now);
      return false;
    }
    if (!active) {
      if (!this.shouldInitiate(id, dist, now)) return false;
      if (to === 'public' && (line.replyToEventId || peers.some((p) => {
        if (p.id === id || p.id === self.id) return false;
        const otherDist = distance(p.pos, line.pos);
        return otherDist < dist || (otherDist === dist && p.id < self.id);
      }))) return false;
      this.session = { partnerId: id, received: 0, sent: 0, lastAt: now };
    }
    const session = this.session!;
    if (session.received >= Math.min(this.maxTurns, MAX_DYADIC_TURNS)) return false;
    session.received++;
    session.lastAt = now;
    return true;
  }

  /** Count actual outgoing turns, including the opening greeting. Three exchanges = at most six lines. */
  sent(id: string, text: string, now: number) {
    if (this.activePartnerId(now) && this.session?.partnerId !== id) return;
    const session = this.session ??= { partnerId: id, received: 0, sent: 0, lastAt: now };
    session.sent++;
    session.lastAt = now;
    if (goodbye.test(text) || session.sent >= Math.min(this.maxTurns, MAX_DYADIC_TURNS)) this.end(now);
  }
}
