import { describe, expect, test } from 'vitest';
import { actorIdFor, createEnvelopeGate, createMovementValidator, createRateLimiter, isBulletinNote, isLinkPayload, isPlacedProp, isWorldLogEntry, parseTransform } from '../src/net/validator';
import type { LinkPayload } from '../src/types/protocol';
import { makeNote, makeProp, newSigner } from './helpers';

const signer = newSigner(); const me = signer.peerId; const other = newSigner().peerId;
const actorId = actorIdFor(me, 'self');
const chat = (patch = {}) => ({ type: 'chat', actorId, channel: 'proximity', text: '你好', pos: { x: 0, y: 0, z: 0 }, ...patch });
const packet = (patch = {}) => ({ type: 'transform', actorId, ownerPeerId: me, kind: 'human', displayName: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 }, rotY: 0, anim: 'idle', ts: 1, ...patch });

describe('载荷校验', () => {
  test('各类合法载荷通过', () => {
    const ok: unknown[] = [chat(), chat({ replyToEventId: 'e1' }),
      { type: 'agent_thought_arc', fromActorId: actorId, toActorId: 'x', topic: '话题' },
      { type: 'mute_signal', targetPeerId: other, muted: true },
      { type: 'arbiter_heartbeat', chunk: '0_0', worldTimeSeconds: 1, weather: 'rain' },
      { type: 'hello', from: 'a', to: 'b', chunk: '0_0', interest: ['0_0'] },
      { type: 'interest', chunk: '-1_2', interest: [] },
      { type: 'portal_jump', actorId, to: '3_3' }, { type: 'actor_leave', actorId },
      { type: 'crdt_state_vector', chunk: '0_0', vector: 'AA==' }, { type: 'crdt_update', chunk: '0_0', update: 'AA==' }];
    for (const p of ok) expect(isLinkPayload(p, me), JSON.stringify(p)).toBe(true);
  });
  test('冒名、超长、越界与未知类型被拒', () => {
    const bad: unknown[] = [null, { type: 'constructor' }, { type: '__proto__' }, chat({ actorId: actorIdFor(other, 'self') }), chat({ text: '' }), chat({ text: 'x'.repeat(281) }),
      chat({ pos: { x: 1e9, y: 0, z: 0 } }), chat({ pos: { x: NaN, y: 0, z: 0 } }), { type: 'mute_signal', targetPeerId: me, muted: true },
      { type: 'arbiter_heartbeat', chunk: '99_0', worldTimeSeconds: 1, weather: 'rain' }, { type: 'arbiter_heartbeat', chunk: '0_0', worldTimeSeconds: -1, weather: 'rain' },
      { type: 'interest', chunk: '0_0', interest: Array(10).fill('0_0') }, { type: 'crdt_update', chunk: '0_0', update: 'x'.repeat(3_000_001) }];
    for (const p of bad) expect(isLinkPayload(p, me)).toBe(false);
  });
  test('瞬态包只接受自己的角色', () => {
    expect(parseTransform(packet(), me)).not.toBeNull();
    for (const p of [null, packet({ ownerPeerId: other }), packet({ actorId: actorIdFor(other, 'self') }), packet({ anim: 'fly' }), packet({ displayName: '' }), packet({ rotY: Infinity })]) expect(parseTransform(p, me)).toBeNull();
  });
  test('持久化记录形状', () => {
    expect(isPlacedProp(makeProp(me))).toBe(true);
    expect(isPlacedProp(makeProp(me, { colorHex: 'red' }))).toBe(false);
    expect(isPlacedProp({ ...makeProp(me), prefabId: 'toString' })).toBe(false);
    expect(isBulletinNote(makeNote(me))).toBe(true);
    expect(isBulletinNote(makeNote(me, { body: 'x'.repeat(801) }))).toBe(false);
    expect(isWorldLogEntry({ id: 'a', text: 't', authorPeerId: me, createdAt: 1 })).toBe(true);
    expect(isWorldLogEntry(null)).toBe(false);
  });
});

test('滑动窗口限频，过期后恢复，可按前缀清除', () => {
  let t = 0; const l = createRateLimiter(() => t); const rule = { limit: 2, windowMs: 100 };
  expect([l.allow('a|x', rule), l.allow('a|x', rule), l.allow('a|x', rule), l.allow('b', rule)]).toEqual([true, true, false, true]);
  t = 101; expect(l.allow('a|x', rule)).toBe(true); l.allow('a|x', rule); l.forget('a');
  expect(l.allow('a|x', rule)).toBe(true);
});

describe('移动校验', () => {
  test('正常行走通过，瞬移被拒', () => {
    let t = 0; const m = createMovementValidator(() => t);
    expect(m.accept('a', { x: 0, y: 0, z: 0 })).toBe(true); t = 100;
    expect(m.accept('a', { x: 0.6, y: 0, z: 0 })).toBe(true);
    expect(m.accept('a', { x: 60, y: 0, z: 0 })).toBe(false);
  });
  test('传送只放行一次且须落在目的地附近、限时有效', () => {
    let t = 0; const m = createMovementValidator(() => t); const at = (x: number) => ({ x, y: 0, z: 0 });
    m.accept('a', at(0)); m.allowTeleport('a', at(200));
    expect(m.accept('a', at(100))).toBe(false); expect(m.accept('a', at(203))).toBe(true); expect(m.accept('a', at(0))).toBe(false);
    m.allowTeleport('a', at(0)); t = 6000; expect(m.accept('a', at(-300))).toBe(false);
    m.forget('a'); expect(m.accept('a', at(-300))).toBe(true);
  });
});

describe('信封关卡', () => {
  const env = () => signer.sign(chat() as LinkPayload);
  const reason = (v: { ok: boolean; reason?: string }) => v.reason;
  test('合法信封通过一次，重放被拒，允许乱序', () => {
    const gate = createEnvelopeGate(); const [a, b] = [env(), env()];
    expect(gate(b, me).ok).toBe(true); expect(gate(a, me).ok).toBe(true); expect(reason(gate(a, me))).toBe('replay');
  });
  test('逐项拒绝原因', () => {
    const gate = createEnvelopeGate(); const e = env();
    expect(reason(gate('x', null))).toBe('shape');
    expect(reason(gate(e, other))).toBe('sender');
    expect(reason(createEnvelopeGate(() => Date.now() + 3.6e6)(e, me))).toBe('clock');
    expect(reason(gate({ ...e, payload: { type: 'x' } }, me))).toBe('payload');
    expect(reason(gate({ ...e, payload: chat({ text: '改' }) }, me))).toBe('signature');
    expect(gate(e, me).ok).toBe(true); // 伪造品不会占用真实序号
  });
});
