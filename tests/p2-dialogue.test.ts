import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  ConversationManager,
  MAX_CONVERSATION_DISTANCE_M,
  SESSION_IDLE_MS,
  actorIdFor,
  isLinkPayload,
  type PeerId,
} from '../packages/core/src/index';
import { createMutualAid } from '../src/app/mutualAid';

const A = 'a'.repeat(64) as PeerId;
const B = 'b'.repeat(64) as PeerId;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('P2.3 single 1v1 conversation state machine', () => {
  test('transitions IDLE/INVITING/ACTIVE/COOLDOWN with a complete session shape', () => {
    const manager = new ConversationManager();
    expect(manager.getState(1_000)).toBe('IDLE');
    const invited = manager.invite('p1', 'agent', 1_000);
    expect(invited).toMatchObject({
      partnerId: 'p1', partnerKind: 'agent', turns: 0, startedAt: 1_000, lastActivityAt: 1_000, state: 'INVITING',
      sessionId: expect.any(String),
    });
    expect(manager.getState(1_000)).toBe('INVITING');
    expect(manager.invite('p2', 'agent', 1_010)).toBeNull();
    const active = manager.accept(invited!.sessionId, 1_100);
    expect(active).toMatchObject({ state: 'ACTIVE', lastActivityAt: 1_100, partnerId: 'p1' });
    expect(manager.activePartnerId(1_100)).toBe('p1');
    expect(manager.bye(invited!.sessionId, 1_200, 'done')).toMatchObject({ state: 'COOLDOWN' });
    expect(manager.activePartnerId(1_200)).toBeUndefined();
    expect(manager.getState(1_200)).toBe('COOLDOWN');
    manager.dispose();
  });

  test('inbound invite gets busy when another session is active and accept otherwise', () => {
    const manager = new ConversationManager();
    const invited = manager.invite('p1', 'agent', 1_000)!;
    const busy = manager.handleSignal({ signal: 'invite', sessionId: 's2', partnerId: 'p2' }, 1_100, 'self');
    expect(busy.reply).toMatchObject({ signal: 'busy', sessionId: 's2', partnerId: 'p2' });
    expect(manager.current(1_100)?.partnerId).toBe('p1');
    manager.accept(invited.sessionId, 1_200);
    const bye = manager.tick(1_300, { x: 0, z: 0 }, { x: 8.01, z: 0 });
    expect(bye).toMatchObject({ signal: 'bye', sessionId: invited.sessionId, partnerId: 'p1', reason: 'out_of_range' });
    expect(MAX_CONVERSATION_DISTANCE_M).toBe(8);
    expect(manager.getState(1_300)).toBe('COOLDOWN');
    manager.dispose();
  });

  test('real idle timer fires the timeout callback and stops lazy-only timeout handling', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const timeout = vi.fn();
    const manager = new ConversationManager(3, 120_000, { onTimeout: timeout });
    const invited = manager.invite('p1', 'agent', 10_000)!;
    vi.setSystemTime(10_100);
    expect(manager.accept(invited.sessionId, 10_100)).toMatchObject({ state: 'ACTIVE' });
    expect(timeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SESSION_IDLE_MS);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout.mock.calls[0]![0]).toMatchObject({ sessionId: invited.sessionId, partnerId: 'p1', state: 'COOLDOWN' });
    expect(manager.getState(Date.now())).toBe('COOLDOWN');
    manager.dispose();
    vi.advanceTimersByTime(SESSION_IDLE_MS * 4);
    expect(timeout).toHaveBeenCalledTimes(1);
    const disposedTimeout = vi.fn();
    const disposedManager = new ConversationManager(3, 120_000, { onTimeout: disposedTimeout });
    disposedManager.invite('p2', 'agent', Date.now());
    disposedManager.dispose();
    vi.advanceTimersByTime(SESSION_IDLE_MS * 2);
    expect(disposedTimeout).not.toHaveBeenCalled();
  });
});

describe('P2.3 conv_signal protocol validation', () => {
  const from = actorIdFor(A, 'self');
  const to = actorIdFor(B, 'self');
  const signal = { type: 'conv_signal', signal: 'invite', sessionId: 's1', fromActorId: from, toActorId: to };
  test('accepts valid signed-signal shapes and rejects invalid enum / sender spoofing', () => {
    expect(isLinkPayload(signal, A)).toBe(true);
    expect(isLinkPayload({ ...signal, signal: 'accept', reason: 'ok' }, A)).toBe(true);
    expect(isLinkPayload({ ...signal, signal: 'busy', reason: 'in_session' }, A)).toBe(true);
    expect(isLinkPayload({ ...signal, signal: 'bye', reason: 'out_of_range' }, A)).toBe(true);
    expect(isLinkPayload({ ...signal, signal: 'nope' }, A)).toBe(false);
    expect(isLinkPayload({ ...signal, fromActorId: to }, A)).toBe(false);
    expect(isLinkPayload({ ...signal, sessionId: '' }, A)).toBe(false);
    expect(isLinkPayload({ type: 'proxy_decline', requestId: 'r1', reason: 'busy' }, A)).toBe(true);
  });
});

describe('P2.3 mutual aid declines and real request timeout timers', () => {
  const make = (opts: { hosting?: boolean; hosts?: boolean; serve?: boolean } = {}) => {
    const sent: unknown[] = [];
    const agents = {
      hosts: vi.fn(() => opts.hosts ?? false),
      serve: vi.fn(() => opts.serve ?? false),
      summon: vi.fn(() => true),
    };
    const transport = {
      send: (_link: unknown, payload: unknown) => { sent.push(payload); },
      broadcast: vi.fn(),
      linkOf: vi.fn(() => undefined),
      linkOfActor: vi.fn(() => undefined),
    };
    const onProxyTimeout = vi.fn();
    const aid = createMutualAid({}, {
      peerId: A,
      selfActorId: actorIdFor(A, 'self'),
      transport: () => transport as never,
      agents: () => agents as never,
      chunk: () => '0_0',
      isMuted: () => false,
      isHosting: () => opts.hosting ?? false,
      priorityOf: () => 0,
      onProxyTimeout,
    });
    return { aid, sent, agents, onProxyTimeout };
  };

  test('always replies proxy_decline when nobody hosts the target or serve() returns false', () => {
    const absent = make({ hosting: false, hosts: false });
    const payload = { type: 'proxy_chat_request', targetAgentActorId: 'target', promptText: '你好', requestId: 'r-none' } as const;
    absent.aid.onRequest(payload as never, { peerId: B } as never);
    // P1-16: refusals carry a concrete reason instead of a generic message.
    expect(absent.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r-none', reason: 'not_hosted' });
    expect(absent.agents.serve).not.toHaveBeenCalled();

    const unserved = make({ hosting: true, hosts: true, serve: false });
    unserved.aid.onRequest({ ...payload, requestId: 'r-unserved' } as never, { peerId: B } as never);
    expect(unserved.agents.serve).toHaveBeenCalledOnce();
    expect(unserved.sent).toContainEqual({ type: 'proxy_decline', requestId: 'r-unserved', reason: 'failed' });
  });

  test('60s proxy pending requests time out through a real timer and clear cleanly', () => {
    vi.useFakeTimers();
    const { aid, onProxyTimeout } = make();
    aid.expect('req-timeout', B);
    vi.advanceTimersByTime(59_999);
    expect(onProxyTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onProxyTimeout).toHaveBeenCalledExactlyOnceWith('req-timeout', B);
    expect(aid.onDecline(B, 'req-timeout')).toBe(false);
  });

  test('mutualAid.dispose clears pending 60s timers so teardown cannot fire stale callbacks', () => {
    vi.useFakeTimers();
    const { aid, onProxyTimeout } = make();
    aid.expect('req-disposed', B);
    aid.expect('req-kept', A);
    aid.dispose();
    vi.advanceTimersByTime(120_000);
    expect(onProxyTimeout).not.toHaveBeenCalled();
    expect(aid.onDecline(B, 'req-disposed')).toBe(false);
  });
});
