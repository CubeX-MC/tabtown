import type { AgentController } from '../agent/agentController';
import type { ProxyRequest } from '../agent/types';
import { readRoomStorage, writeRoomStorage } from '../state/roomStorage';
import { isStartupWriteClosed } from '../crypto/writeGate';
import { createReputation, type ReputationState } from '../net/reputation';
import { actorIdFor } from '../net/validator';
import type { AuthedLink, Transport } from '../net/transport';
import { MAX_PROMPT } from '../net/validator';
import { actors } from '../state/actors';
import type { ChunkKey, LinkPayload, PeerId, ServiceKind, SignedEnvelope } from '../types/protocol';
import { t } from '../i18n';

/** 算力互助：代理对话、群体提问、感谢回执。不涉及任何代币，只有签名的“谢谢”。 */

const STORE_KEY = 'reputation';
const SAVE_DEBOUNCE_MS = 1_000;
const REQUEST_TTL_MS = 60_000;
const SEED_VOUCH_GAP_MS = 10 * 60_000;
const MAX_SWARM = 4;
const SWARM_PREFIX = 'swarm:';
export const SUMMON_PROMPT = '/summon';

export const loadReputation = async (roomId?: string): Promise<Partial<ReputationState>> => {
  const stored = await readRoomStorage<Partial<ReputationState>>(STORE_KEY, roomId);
  return stored && Array.isArray(stored.vouches) ? stored : {};
};

export interface MutualAidDeps {
  peerId: PeerId;
  selfActorId: string;
  transport: () => Transport;
  agents: () => AgentController;
  chunk: () => ChunkKey;
  isMuted: (id: PeerId) => boolean;
  isHosting: () => boolean;
  /** 按主人选定的策略排队；null 表示谢绝 */
  priorityOf: (id: PeerId, hasClaim?: boolean) => number | null;
  /** P1-16: true when the hosted resident's inference queue is full. */
  isBusy?: (targetActorId: string) => boolean;
  /** Room namespace for locally persisted reputation (defaults to the public town). */
  roomId?: string;
  /** Local fail-safe receipt when a proxy request never receives a reply/decline within 60s. */
  onProxyTimeout?: (requestId: string, provider: PeerId) => void;
}

type ProxyChat = Extract<LinkPayload, { type: 'proxy_chat_request' }>;

export const createMutualAid = (initial: Partial<ReputationState>, deps: MutualAidDeps) => {
  const { peerId, transport, agents } = deps;
  const reputation = createReputation(
    {
      self: peerId,
      isMuted: deps.isMuted,
      presenceMs: (id) => {
        const link = transport().linkOf(id);
        return link ? Date.now() - link.connectedAt : 0;
      },
    },
    initial,
  );
  const pending = new Map<string, { provider: PeerId; at: number; timer: ReturnType<typeof setTimeout> }>();
  const seedThanks = new Map<string, number>();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const save = () => {
    clearTimeout(saveTimer);
    if (isStartupWriteClosed('reputation')) return;
    saveTimer = setTimeout(() => {
      writeRoomStorage(STORE_KEY, deps.roomId, reputation.snapshot()).catch((err: unknown) => console.warn('[aid] 信誉保存失败', err));
    }, SAVE_DEBOUNCE_MS);
  };

  const vouch = (provider: PeerId, serviceKind: ServiceKind, chunk: ChunkKey = deps.chunk()) => {
    if (provider === peerId || deps.isMuted(provider)) return;
    const env = transport().broadcast({ type: 'service_vouch', providerPeerId: provider, serviceKind, chunk });
    reputation.record({ voucher: peerId, provider, kind: serviceKind, seq: env.seq, at: env.timestamp });
    save();
  };

  const expect = (requestId: string, provider: PeerId) => {
    const now = Date.now();
    for (const [id, p] of pending) {
      if (now - p.at > REQUEST_TTL_MS) {
        clearTimeout(p.timer);
        pending.delete(id);
      }
    }
    const previous = pending.get(requestId);
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => {
      const current = pending.get(requestId);
      if (!current || current.timer !== timer) return;
      pending.delete(requestId);
      deps.onProxyTimeout?.(requestId, current.provider);
    }, REQUEST_TTL_MS);
    (timer as { unref?: () => void }).unref?.();
    pending.set(requestId, { provider, at: now, timer });
  };

  const ask = (targetActorId: string, promptText: string, requestId: string): boolean => {
    const target = actors.get(targetActorId);
    if (!target) return false;
    if (agents().hosts(targetActorId)) {
      const request: ProxyRequest = {
        requestId, fromId: deps.selfActorId, fromName: actors.get(deps.selfActorId)?.name ?? t('主人'),
        prompt: promptText, isSwarm: requestId.startsWith(SWARM_PREFIX), priority: Number.MAX_SAFE_INTEGER,
      };
      return agents().serve(targetActorId, request);
    }
    const link = transport().linkOfActor(targetActorId);
    if (!link) return false;
    expect(requestId, link.peerId);
    transport().send(link, { type: 'proxy_chat_request', targetAgentActorId: targetActorId, promptText, requestId });
    return true;
  };

  /** Clear every real-timer fail-safe and pending reputation save on room teardown. */
  const dispose = () => {
    for (const request of pending.values()) clearTimeout(request.timer);
    pending.clear();
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
    }
  };

  return {
    reputation,
    save,
    vouch,
    /** 同一人对同一区块的做种，10 分钟内只致谢一次 */
    thankSeeder: (provider: PeerId, chunk: ChunkKey) => {
      const key = `${provider}|${chunk}`;
      if (Date.now() - (seedThanks.get(key) ?? -Infinity) < SEED_VOUCH_GAP_MS) return;
      seedThanks.set(key, Date.now());
      vouch(provider, 'chunk_seed', chunk);
    },
    askAgent: (targetActorId: string, text: string) => ask(targetActorId, text.trim().slice(0, MAX_PROMPT), crypto.randomUUID()),
    /** 群体提问：同一问题发给身边多位智能体，返回实际送达的数量 */
    askSwarm: (targetActorIds: readonly string[], text: string): number => {
      const id = crypto.randomUUID().slice(0, 13);
      const prompt = text.trim().slice(0, MAX_PROMPT);
      return targetActorIds.slice(0, MAX_SWARM).filter((target, i) => ask(target, prompt, `${SWARM_PREFIX}${id}:${i}`)).length;
    },
    summon: (targetActorId: string): boolean => {
      if (agents().hosts(targetActorId)) {
        agents().summon(targetActorId, deps.selfActorId);
        return true;
      }
      return ask(targetActorId, SUMMON_PROMPT, crypto.randomUUID());
    },
    onRequest: (payload: ProxyChat, link: AuthedLink) => {
      const askerId = actorIdFor(link.peerId, 'self', link.device);
      // P1-16: every refusal carries a concrete reason (busy / not_hosted / untrusted / failed).
      const decline = (reason: 'failed' | 'busy' | 'not_hosted' | 'untrusted') => transport().send(link, {
        type: 'proxy_decline', requestId: payload.requestId, reason,
      });
      const hosted = agents().hosts(payload.targetAgentActorId);
      if (payload.promptText === SUMMON_PROMPT) {
        if (!hosted) return void decline('not_hosted');
        if (deps.priorityOf(link.peerId) === null) return void decline('untrusted');
        if (agents().summon(payload.targetAgentActorId, askerId)) {
          transport().send(link, { type: 'proxy_ack', requestId: payload.requestId });
        } else {
          decline('failed');
        }
        return;
      }
      if (!hosted) return void decline('not_hosted');
      const priority = deps.priorityOf(link.peerId);
      if (priority === null) return void decline('untrusted');
      if (deps.isBusy?.(payload.targetAgentActorId)) return void decline('busy');
      const served = agents().serve(payload.targetAgentActorId, {
        requestId: payload.requestId, fromId: askerId, fromName: actors.get(askerId)?.name ?? t('远处的人'), prompt: payload.promptText,
        isSwarm: payload.requestId.startsWith(SWARM_PREFIX), priority,
      });
      if (!served) decline('failed');
    },
    expect,
    /** 凭函而来的推理：由本机此刻在场的居民作答，没有就临时请一位 */
    serveClaim: (link: AuthedLink, requestId: string, prompt: string): boolean => {
      const speaker = agents().speaker();
      const priority = deps.priorityOf(link.peerId, true);
      if (!speaker || priority === null) return false;
      const fromId = actorIdFor(link.peerId, 'self', link.device);
      return agents().serve(speaker, { requestId, fromId, fromName: actors.get(fromId)?.name ?? t('远处的人'), prompt, isSwarm: false, priority });
    },
    /** 我补给了对方缺失的世界数据 */
    onSeeded: (receiver: PeerId) => {
      reputation.noteServed(receiver);
      save();
    },
    /** 我方完成了一次代理推理 */
    onServed: (request: ProxyRequest) => {
      const asker = transport().linkOfActor(request.fromId);
      if (!asker) return;
      reputation.noteServed(asker.peerId);
      save();
    },
    /** 模型没答出来：告诉提问的人，不拿套话充数 */
    onFailed: ({ fromId, requestId }: ProxyRequest) => {
      const asker = transport().linkOfActor(fromId);
      if (asker) transport().send(asker, { type: 'proxy_decline', requestId, reason: 'failed' });
    },
    /** 收到的聊天若正是我请求的答复，自动签发回执。居民用自己的密钥发言，回执记在接待它的主人名下 */
    onReply: (sender: PeerId, replyTo: string | undefined): boolean => {
      const request = replyTo ? pending.get(replyTo) : undefined;
      if (!replyTo || !request) return false;
      const host = transport().linkOf(request.provider);
      if (request.provider !== sender && !host?.sovereignGates?.has(sender)) return false;
      clearTimeout(request.timer);
      pending.delete(replyTo);
      vouch(request.provider, replyTo.startsWith(SWARM_PREFIX) ? 'swarm_query' : 'proxy_inference');
      return true;
    },
    /** 对方按自己的策略谢绝；返回是否确实是我发出的请求 */
    onDecline: (sender: PeerId, requestId: string): boolean => {
      const request = pending.get(requestId);
      if (!request || request.provider !== sender) return false;
      clearTimeout(request.timer);
      pending.delete(requestId);
      return true;
    },
    /** P1-16: the other side acknowledged a summon/request (e.g. accepted walking over). */
    onAck: (sender: PeerId, requestId: string): boolean => {
      const request = pending.get(requestId);
      if (!request || request.provider !== sender) return false;
      clearTimeout(request.timer);
      pending.delete(requestId);
      return true;
    },
    onVouch: (env: SignedEnvelope<LinkPayload>) => {
      const { payload, senderPeerId, seq, timestamp } = env;
      if (payload.type !== 'service_vouch') return;
      if (reputation.record({ voucher: senderPeerId, provider: payload.providerPeerId, kind: payload.serviceKind, seq, at: timestamp })) save();
    },
    dispose,
  };
};
