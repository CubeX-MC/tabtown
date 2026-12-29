import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentCard } from '../src/app/agentCard';
import { actorIdFor, isLinkPayload } from '../src/net/validator';
import { createActor } from '../src/state/actors';
import { useTownStore } from '../src/state/useTownStore';

const actorOf = (name: string, kind: 'human' | 'agent') =>
  createActor({ id: `id-${name}`, ownerPeerId: 'owner', kind, name, avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
const source = { selfBio: '喜欢听别人聊天', engine: { tier: 0 } } as const;

describe('发给邻居的名片', () => {
  beforeEach(() => {
    useTownStore.setState({ casting: { role: 'both', name: '阿星', persona: '修表匠，爱讲旧零件', look: 'ISTP' } });
  });

  it('不带出主人给居民写的人设与扮演选择', () => {
    const card = buildAgentCard(actorOf('阿星', 'agent'), { ...source, isSelf: false });

    expect(card.bio).toBe('阿星');
    expect(card.displayName).toBe('阿星');
    expect(JSON.stringify(card)).not.toMatch(/修表匠|ISTP|"role"/);
  });

  it('主人自己的角色带自己填的简介，不带居民人设', () => {
    const card = buildAgentCard(actorOf('甲', 'human'), { ...source, isSelf: true });

    expect(card.bio).toBe('喜欢听别人聊天');
    expect(JSON.stringify(card)).not.toContain('修表匠');
  });

  it('自己填的简介超长时截到 140，邻居照样收下名片', () => {
    const owner = 'a'.repeat(64);
    const me = createActor({ id: actorIdFor(owner, 'me'), ownerPeerId: owner, kind: 'human', name: '甲', avatarSeed: 1, pos: { x: 0, y: 0, z: 0 } }, true);
    // 第 140 个位置落在一个表情中间
    const card = buildAgentCard(me, { ...source, isSelf: true, selfBio: `${'修'.repeat(139)}🌱${'表'.repeat(59)}` });

    expect(card.bio).toBe('修'.repeat(139));
    expect(isLinkPayload({ type: 'agent_card', card }, owner)).toBe(true);
  });
});
