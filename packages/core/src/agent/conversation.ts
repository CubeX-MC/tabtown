import { CHAT_PROXIMITY_RADIUS_M } from '../protocol/salience.js';
import type { ConversationSignal, ConvSignalPayload } from '../protocol/types.js';

export const FACE_TO_FACE_M = 6;
export const PAIR_COOLDOWN_MS = 120_000;
export const MAX_DYADIC_TURNS = 3;
export const SESSION_IDLE_MS = 45_000;
export const MAX_CONVERSATION_DISTANCE_M = 8;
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

export type ConversationState = 'IDLE' | 'INVITING' | 'ACTIVE' | 'COOLDOWN';
export const CONVERSATION_STATES: readonly ConversationState[] = ['IDLE', 'INVITING', 'ACTIVE', 'COOLDOWN'];

export interface ConversationSession {
  sessionId: string;
  partnerId: string;
  partnerKind: string;
  turns: number;
  startedAt: number;
  lastActivityAt: number;
  state: ConversationState;
}

export type ConversationSignalDescriptor = Pick<ConvSignalPayload, 'signal' | 'sessionId' | 'reason'> & {
  partnerId: string;
};

/** Map a ConversationManager output descriptor directly to its canonical wire payload. */
export const toConvSignalPayload = (
  fromActorId: string,
  descriptor: ConversationSignalDescriptor,
): ConvSignalPayload => ({
  type: 'conv_signal',
  signal: descriptor.signal,
  sessionId: descriptor.sessionId,
  fromActorId,
  toActorId: descriptor.partnerId,
  ...(descriptor.reason ? { reason: descriptor.reason } : {}),
});

/** Map a session-returning transition (`invite` / `accept` / timeout) to its wire payload. */
export const sessionConvSignalPayload = (
  fromActorId: string,
  session: Pick<ConversationSession, 'sessionId' | 'partnerId'>,
  signal: ConversationSignal,
  reason?: string,
): ConvSignalPayload => toConvSignalPayload(fromActorId, {
  signal,
  sessionId: session.sessionId,
  partnerId: session.partnerId,
  ...(reason ? { reason } : {}),
});

export interface ConversationManagerOptions {
  /** Idle gap after which an active/inviting session times out (default 45s). */
  idleTimeoutMs?: number;
  /** Real clock used by the timer callback; callers still pass explicit now values to methods. */
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  onTimeout?: (session: ConversationSession, reason: 'idle_timeout') => void;
}

interface InternalSession extends ConversationSession {
  received: number;
  sent: number;
  cooldownUntil?: number;
}

/**
 * The single 1v1 dialogue state machine shared by browser and daemon.
 * Per citizen, in memory only. Callers supply timestamps and positions; an injected/real
 * timer drives idle-timeout callbacks so no caller needs a lazy clock sweep.
 */
export class ConversationManager {
  private session?: InternalSession;
  private readonly cooldown = new Map<string, number>();
  private readonly idleTimeoutMs: number;
  private readonly nowFn: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private timeoutHandler?: (session: ConversationSession, reason: 'idle_timeout') => void;
  private timer: unknown;
  private timerToken = 0;
  private sessionSeq = 0;
  private disposed = false;

  constructor(
    private readonly maxTurns = MAX_DYADIC_TURNS,
    private readonly cooldownMs = PAIR_COOLDOWN_MS,
    opts: ConversationManagerOptions = {},
  ) {
    this.idleTimeoutMs = Math.max(1, opts.idleTimeoutMs ?? SESSION_IDLE_MS);
    this.nowFn = opts.now ?? (() => Date.now());
    this.setTimer = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = opts.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.timeoutHandler = opts.onTimeout;
  }

  private snapshot(session: InternalSession): ConversationSession {
    return {
      sessionId: session.sessionId,
      partnerId: session.partnerId,
      partnerKind: session.partnerKind,
      turns: session.turns,
      startedAt: session.startedAt,
      lastActivityAt: session.lastActivityAt,
      state: session.state,
    };
  }

  private refreshTurns(session: InternalSession) {
    // `turns` counts completed exchanges (paired inbound + outbound lines); the
    // independent per-direction caps still gate how many receive/sent lines may run.
    session.turns = Math.min(session.received, session.sent);
  }

  private createSession(partnerId: string, partnerKind: string, now: number, state: ConversationState, sessionId?: string): InternalSession {
    const id = sessionId ?? `conv_${now.toString(36)}_${++this.sessionSeq}`;
    return {
      sessionId: id,
      partnerId,
      partnerKind: partnerKind || 'agent',
      turns: 0,
      startedAt: now,
      lastActivityAt: now,
      state,
      received: 0,
      sent: 0,
    };
  }

  private clearIdleTimer() {
    this.timerToken += 1;
    if (this.timer !== undefined) {
      this.clearTimer(this.timer);
      this.timer = undefined;
    }
  }

  private armIdleTimer(now: number) {
    this.clearIdleTimer();
    const session = this.session;
    if (this.disposed || !session || (session.state !== 'ACTIVE' && session.state !== 'INVITING')) return;
    const remaining = Math.max(0, this.idleTimeoutMs - Math.max(0, now - session.lastActivityAt));
    const token = this.timerToken;
    const sessionId = session.sessionId;
    this.timer = this.setTimer(() => {
      if (token !== this.timerToken) return;
      this.timer = undefined;
      const current = this.session;
      if (!current || current.sessionId !== sessionId || (current.state !== 'ACTIVE' && current.state !== 'INVITING')) return;
      const realNow = this.nowFn();
      const deadline = current.lastActivityAt + this.idleTimeoutMs;
      if (realNow < deadline) {
        this.armIdleTimer(realNow);
        return;
      }
      this.expireIdle(Math.max(realNow, deadline));
    }, remaining);
    const handle = this.timer as { unref?: () => void } | number | undefined;
    if (handle && typeof handle === 'object' && typeof handle.unref === 'function') handle.unref();
  }

  private expireIdle(now: number) {
    const session = this.session;
    if (!session || (session.state !== 'ACTIVE' && session.state !== 'INVITING')) return;
    this.end(now);
    this.timeoutHandler?.(this.snapshot(session), 'idle_timeout');
  }

  private ensureFresh(now: number) {
    for (const [key, until] of this.cooldown) if (now >= until) this.cooldown.delete(key);
    const session = this.session;
    if (!session) return;
    if ((session.state === 'ACTIVE' || session.state === 'INVITING') && now - session.lastActivityAt >= this.idleTimeoutMs) {
      this.expireIdle(now);
      return;
    }
    if (session.state === 'COOLDOWN' && session.cooldownUntil !== undefined && now >= session.cooldownUntil) {
      this.session = undefined;
    }
  }

  /** Register/replace the real-timer timeout callback. */
  setOnTimeout(handler: ((session: ConversationSession, reason: 'idle_timeout') => void) | undefined) {
    this.timeoutHandler = handler;
  }

  /** Release timer resources. Call when the owning puppet/agent is destroyed. */
  dispose() {
    this.disposed = true;
    this.clearIdleTimer();
  }

  /** Current state; expires idle/cooldown sessions before returning. */
  getState(now: number): ConversationState {
    this.ensureFresh(now);
    return this.session?.state ?? 'IDLE';
  }

  /** Snapshot of the current/cooldown session (undefined when cleanly IDLE). */
  current(now: number): ConversationSession | undefined {
    this.ensureFresh(now);
    return this.session ? this.snapshot(this.session) : undefined;
  }

  end(now: number) {
    const session = this.session;
    if (!session || session.state === 'COOLDOWN') return;
    session.state = 'COOLDOWN';
    session.lastActivityAt = now;
    session.cooldownUntil = now + Math.max(PAIR_COOLDOWN_MS, this.cooldownMs);
    this.cooldown.set(session.partnerId, session.cooldownUntil);
    this.clearIdleTimer();
  }

  /** End a session without a pair cooldown (human/direct interruption contract). */
  private clearSession() {
    this.clearIdleTimer();
    this.session = undefined;
  }

  activePartnerId(now: number) {
    const state = this.getState(now);
    if (!this.session || (state !== 'ACTIVE' && state !== 'INVITING')) return undefined;
    return this.session.partnerId;
  }

  shouldInitiate(id: string, dist: number, now: number) {
    this.ensureFresh(now);
    if (this.activePartnerId(now) || !(dist <= FACE_TO_FACE_M) || this.maxTurns <= 0) return false;
    return !this.cooldown.has(id);
  }

  /** Begin a 1v1 handshake in INVITING state. Returns null when busy or cooling down. */
  invite(partnerId: string, partnerKind = 'agent', now = Date.now(), sessionId?: string): ConversationSession | null {
    this.ensureFresh(now);
    if (this.activePartnerId(now) || this.cooldown.has(partnerId) || this.maxTurns <= 0) return null;
    if (this.session?.state === 'COOLDOWN') this.clearSession();
    const session = this.createSession(partnerId, partnerKind, now, 'INVITING', sessionId);
    this.session = session;
    this.armIdleTimer(now);
    return this.snapshot(session);
  }

  accept(sessionId: string, now = Date.now()): ConversationSession | null {
    this.ensureFresh(now);
    const session = this.session;
    if (!session || session.sessionId !== sessionId) return null;
    if (session.state === 'INVITING') {
      session.state = 'ACTIVE';
      session.lastActivityAt = now;
      this.armIdleTimer(now);
      return this.snapshot(session);
    }
    return session.state === 'ACTIVE' ? this.snapshot(session) : null;
  }

  busy(sessionId: string, now = Date.now()): boolean {
    this.ensureFresh(now);
    const session = this.session;
    if (!session || session.sessionId !== sessionId || (session.state !== 'INVITING' && session.state !== 'ACTIVE')) return false;
    this.end(now);
    return true;
  }

  bye(sessionId: string, now = Date.now(), _reason?: string): ConversationSession | null {
    this.ensureFresh(now);
    const session = this.session;
    if (!session || (session.sessionId !== sessionId && session.state === 'IDLE')) return null;
    if (session.sessionId !== sessionId) return null;
    if (session.state === 'COOLDOWN') return this.snapshot(session);
    this.end(now);
    return this.snapshot(session);
  }

  /** Process an inbound lightweight conv_signal; returns an optional reply signal. */
  handleSignal(
    input: ConversationSignalDescriptor,
    now: number,
    selfId: string,
  ): { changed: boolean; reply?: ConversationSignalDescriptor } {
    this.ensureFresh(now);
    if (input.partnerId === selfId) return { changed: false };
    if (input.signal === 'invite') {
      if (this.activePartnerId(now) || this.cooldown.has(input.partnerId)) {
        return { changed: false, reply: { signal: 'busy', sessionId: input.sessionId, partnerId: input.partnerId, reason: 'busy' } };
      }
      if (this.session?.state === 'COOLDOWN') this.clearSession();
      const session = this.createSession(input.partnerId, 'agent', now, 'ACTIVE', input.sessionId);
      this.session = session;
      this.armIdleTimer(now);
      return { changed: true, reply: { signal: 'accept', sessionId: input.sessionId, partnerId: input.partnerId } };
    }
    if (input.signal === 'accept') {
      const accepted = this.accept(input.sessionId, now);
      return { changed: Boolean(accepted) };
    }
    if (input.signal === 'busy') {
      return { changed: this.busy(input.sessionId, now) };
    }
    const session = this.session;
    if (!session || (session.sessionId !== input.sessionId && session.partnerId !== input.partnerId)) return { changed: false };
    if (session.state === 'COOLDOWN') return { changed: false };
    this.end(now);
    return { changed: true };
  }

  /**
   * Main-simulation tick hook: emits bye for sessions whose partners drifted beyond 8m,
   * and also catches idle expiry for deterministic clocks.
   */
  tick(
    now: number,
    selfPos?: Pick<Citizen, 'pos'>['pos'],
    partnerPos?: Pick<Citizen, 'pos'>['pos'],
  ): ConversationSignalDescriptor | null {
    const before = this.session;
    if (before && (before.state === 'ACTIVE' || before.state === 'INVITING') && now - before.lastActivityAt >= this.idleTimeoutMs) {
      const sessionId = before.sessionId;
      const partnerId = before.partnerId;
      this.expireIdle(now);
      return { signal: 'bye', sessionId, partnerId, reason: 'idle_timeout' };
    }
    this.ensureFresh(now);
    const session = this.session;
    if (!session || (session.state !== 'ACTIVE' && session.state !== 'INVITING')) return null;
    if (selfPos && partnerPos) {
      const dist = distance(selfPos, partnerPos);
      if (dist > MAX_CONVERSATION_DISTANCE_M) {
        const descriptor: ConversationSignalDescriptor = {
          signal: 'bye', sessionId: session.sessionId, partnerId: session.partnerId, reason: 'out_of_range',
        };
        this.end(now);
        return descriptor;
      }
    }
    return null;
  }

  /** Reserve exactly one partner on acceptance. Unaddressed legacy AI speech goes to the closest listener. */
  receive(self: Citizen, line: ChatTurn, peers: readonly Citizen[], now: number, working = false): boolean {
    this.ensureFresh(now);
    const id = line.actorId;
    const to = addressedTo(self, line, peers);
    if (self.id === id || to === 'other') return false;
    const dist = distance(self.pos, line.pos);
    if (line.isDirectQuestion || line.kind === 'human') {
      if (!line.isDirectQuestion && !(dist <= CHAT_PROXIMITY_RADIUS_M)) return false;
      // Human/direct interaction interrupts work without imposing a pair cooldown.
      this.clearSession();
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
      this.session = this.createSession(id, line.kind ?? 'agent', now, 'ACTIVE');
    }
    const session = this.session!;
    if (session.state === 'INVITING' && session.partnerId === id) session.state = 'ACTIVE';
    if (session.received >= Math.min(this.maxTurns, MAX_DYADIC_TURNS)) return false;
    session.received += 1;
    session.lastActivityAt = now;
    this.refreshTurns(session);
    this.armIdleTimer(now);
    return true;
  }

  /** Count actual outgoing turns, including the opening greeting. Three exchanges = at most six lines. */
  sent(id: string, text: string, now: number, partnerKind = 'agent') {
    this.ensureFresh(now);
    if (this.activePartnerId(now) && this.session?.partnerId !== id) return;
    if (this.session && this.session.state === 'COOLDOWN') {
      if (this.session.partnerId === id) return;
      this.clearSession();
    }
    const session = this.session ?? (this.session = this.createSession(id, partnerKind, now, 'ACTIVE'));
    if (session.partnerId !== id) return;
    if (session.state === 'INVITING') session.state = 'ACTIVE';
    session.sent += 1;
    session.lastActivityAt = now;
    this.refreshTurns(session);
    if (goodbye.test(text) || session.sent >= Math.min(this.maxTurns, MAX_DYADIC_TURNS)) this.end(now);
    else this.armIdleTimer(now);
  }
}
