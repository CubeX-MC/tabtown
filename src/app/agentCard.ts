// 名片会发给邻居：放进来的每一项都视为公开
import type { EngineConfig } from '../agent/types';
import { serveModeToScheduler } from '../net/policy';
import type { ActorRuntime } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import { MAX_BIO_LENGTH, type AgentCard } from '../types/protocol';

interface CardSource {
  isSelf: boolean;
  /** 主人自己角色的简介 */
  selfBio: string;
  engine: EngineConfig;
}

/** 截到上限内，不把一个表情切成两半 */
const clipBio = (bio: string): string =>
  bio.length <= MAX_BIO_LENGTH ? bio : bio.slice(0, MAX_BIO_LENGTH).replace(/[\uD800-\uDBFF]$/, '');

export const buildAgentCard = (actor: ActorRuntime, { isSelf, selfBio, engine }: CardSource): AgentCard => ({
  peerId: actor.ownerPeerId,
  actorId: actor.id,
  displayName: actor.name,
  citizenKind: actor.kind === 'human' ? 'human' : 'sovereign_citizen',
  runtime: actor.kind === 'human' ? 'human_client' : engine.tier === 3 && engine.backend === 'bridge' ? 'bridge_api' : 'browser_webgpu',
  modelLabel: engine.tier === 0 ? undefined : engine.backend === 'bridge' ? engine.model : engine.modelId,
  // 居民的人设是扮演选择的一部分，只留在本机
  bio: isSelf ? clipBio(selfBio) : actor.name,
  capabilities: engine.tier > 0 ? ['proxy_inference', 'explorer'] : ['explorer'],
  schedulerMode: serveModeToScheduler(useTownStore.getState().serveMode),
  transparency: useTownStore.getState().isTuring ? 'fog' : 'open_mind',
  updatedAt: Date.now(),
});
