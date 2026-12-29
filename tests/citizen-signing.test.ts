import { describe, expect, test } from 'vitest';
import { actorIdFor, isLinkPayload, speaksFor } from '../src/net/validator';

const OWNER = 'a'.repeat(64);
const CITIZEN = 'b'.repeat(64);
const chat = (actorId: string) => ({ type: 'chat', actorId, channel: 'proximity', text: '早', pos: { x: 0, y: 0, z: 0 } }) as const;

describe('公民名义的消息用公民的密钥签', () => {
  test('居民的发言只有公民签名时对方才收', () => {
    const payload = chat(actorIdFor(CITIZEN, 'self'));

    expect(isLinkPayload(payload, OWNER)).toBe(false);
    expect(isLinkPayload(payload, CITIZEN)).toBe(true);
    expect(speaksFor(payload, CITIZEN)).toBe(true);
  });

  test('主人自己的发言与不带角色的消息不归公民签', () => {
    expect(speaksFor(chat(actorIdFor(OWNER, 'self')), CITIZEN)).toBe(false);
    expect(speaksFor({ type: 'service_vouch' }, CITIZEN)).toBe(false);
  });
});
