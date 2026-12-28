import { createAgentController } from '../agent/agentController';
import type { EngineConfig } from '../agent/types';
import { kvSet } from '../crypto/idb';
import { sanitizeName, saveIdentity, type Identity } from '../crypto/identity';
import { createSigner } from '../crypto/signing';
import { createSovereignIdentity, saveSovereignIdentity, type SovereignIdentity } from '../crypto/sovereign';
import { createAoiManager, type AoiChange } from '../net/aoiManager';
import { serveModeToScheduler, type ServeMode } from '../net/policy';
import type { RelayConfig } from '../net/relays';
import { probeReach } from '../net/reach';
import type { TurnServer } from '../net/turn';
import { createTransport, type AuthedLink } from '../net/transport';
import type { ReputationState } from '../net/reputation';
import { actorIdFor, isActorOn, createMovementValidator, createRateLimiter, isValidTransit, RATE_RULES } from '../net/validator';
import { actors, applyTransform, createActor, interpolateRemotes, toPacket, type ActorRuntime } from '../state/actors';
import { pushArc } from '../state/arcs';
import { hasLiveModel, patchIfChanged, patchTown, pushChat, showToast, useTownStore, type ChatEntry } from '../state/useTownStore';
import type { PreferenceChange } from '../state/preferences';
import { packMemorySlice, parseMemorySlice } from '../state/memorySlice';
import { clarityAt, clarityStep, garble } from '../state/hearing';
import { requiredOf } from '../state/overlays';
import { pushRipple } from '../state/ripples';
import { createYjsWorld, type Restoration } from '../state/yjsWorld';
import { computeMetabolicSnapshot, mutateArtifactIfAllowed, recordWitnessReceipt, transferArtifactIfAllowed, validateAndCreateArtifact, type WitnessReceipt } from '../../packages/core/src/protocol/v2_1';
import { BLUEPRINT_SPECS, blueprintCells } from '../../packages/core/src/protocol/blueprints';
import type { AgentCard, ArtifactAccessRule, ArtifactParentKind, BeckonIntent, BulletinNote, ChatPayload, ChunkKey, EphemeralTransformPacket, LinkPayload, MetabolicSnapshot, PeerId, PortalTransit, SignedEnvelope, Vec3 } from '../types/protocol';
import {
  ACTOR_TIMEOUT_MS,
  BUBBLE_MS,
  CHUNK_SIZE,
  chunkAt,
  chunkCenter,
  MAX_BELL_TEXT,
  MAX_CHAT_LENGTH,
  PROXIMITY_RADIUS,
  TRANSFORM_HZ, RITUAL_RADIUS } from '../types/world';
import { LANDMARKS, portalArrival } from '../world/layout';
import { seedBuildingArtifacts } from '../world/townBuildings';
import { createArchaeology } from './archaeology';
import { createBackpack } from './backpack';
import { createBuilder, TOWN_CHUNK } from './builder';
import { createMason } from './mason';
import { createExchange } from './exchange';
import { createFirstSeen } from './firstSeen';
import { createMaterials } from './materials';
import { createDelegation, type StoredDelegation } from './delegation';
import { createMemoryKeeper } from './memoryKeeper';
import { createBody } from './body';
import type { MoveTarget } from './movement';
import { seatNear } from './seats';
import { createAutopilot, RESUME_MS } from './autopilot';
import { playEffect } from './sounds';
import { castsResident, castsSelf, cleanCasting, saveCasting, type Casting } from '../state/cast';
import { createMutualAid } from './mutualAid';
import { createNatives, type NativeDraft } from './natives';
import { createNativeStage } from './nativeStage';
import { cleanRental, saveRental } from '../state/rental';
import { stageOf } from '../state/decay';
import type { ComputeRentalConfig, NativeId } from '../../packages/core/src/protocol/v2_2';
import { createOwnDevices, type StoredDevices } from './ownDevices';
import { arrivalOf, effectivePortals, gateNear, isTownAnchor } from './portals';
import { createPostcards } from './postcards';
import { charactersWithin, findNearby } from './proximity';
import { createQuizPool } from './quizPool';
import { createRecital } from './recital';
import { createRitual } from './ritual';
import { createSocial, type StoredMutes } from './social';
import { createTuring, type Guess } from './turing';
import { createVoice } from './voice';
import { createZone } from './zone';
import { t } from '../i18n';

const STATS_MS = 500;
const RITUAL_TICK_MS = 200;
const MAX_STEP_S = 0.1;
/** 本人、一位居民、两位帮手，报时人另带一对小精灵 */
const MAX_ACTORS_PER_PEER = 6;
const ANTI_ENTROPY_MS = 20_000;
const PORTAL_COOLDOWN_MS = 5_000;
/** 先让已签名的传送事件抵达，再发送新坐标 */
const PORTAL_LEAD_MS = 200;
const TALK_RADIUS = 8;
const BECKON_MS = 2_500;
const IDLE_TALK_RULE = { limit: RATE_RULES.chat.limit - 2, windowMs: RATE_RULES.chat.windowMs };
const BECKON_COOLDOWN_MS = 3_000;
const NATIVE_STEP_MS = 2_000;
/** 真人在这个距离内开口，身边的原住民会听进去 */
const NATIVE_EARSHOT_M = 8;
const REDEEMED_KEY = 'tabtown-native-redeemed';
const RITUAL_HAIL_M = 12;
/** 走到线索附近即视为找到；久未抵达则指引线自行消散 */
const LEAD_REACHED_M = 4;
const LEAD_TTL_MS = 5 * 60_000;
/** 同一位旅人的光波间隔，防止有人反复灌入数据刷屏 */
const RIPPLE_COOLDOWN_MS = 30_000;
/** 等新区块从 IndexedDB 载入后再与见闻比对 */
const CHUNK_SETTLE_MS = 1_500;
export const SEEDING_KEY = 'is-seeding';

export interface StoredTownState {
  mutes: StoredMutes;
  reputation: Partial<ReputationState>;
  isSeeding: boolean;
  delegation: StoredDelegation;
  devices: StoredDevices;
  /** 本次标签页会话的随机标识 */
  device: string;
  turn: readonly TurnServer[];
  materials: unknown;
  claims: unknown;
  sovereign?: SovereignIdentity | null;
}

export const createTownClient = (initialIdentity: Identity, relays: RelayConfig, stored: StoredTownState) => {
  let identity = initialIdentity;
  let sovereign: SovereignIdentity | null = stored.sovereign ?? null;
  const sovereignSigner = sovereign ? createSigner(sovereign.secretKeyHex) : null;
  patchTown({ sovereignPeerId: sovereign?.peerId ?? null });
  const signer = createSigner(identity.secretKeyHex);
  const { peerId } = signer;
  const { device } = stored;
  const movement = createMovementValidator();
  const chatLimiter = createRateLimiter();
  const timers: ReturnType<typeof setInterval>[] = [];
  const joystick = { x: 0, y: 0 };
  let nextPortalAt = 0;
  let beckonUntil = 0;
  let leadUntil = 0;
  let isTyping = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let engineConfig: EngineConfig = { tier: 0 };
  let lastSentAt = 0;
  let lastBeat = performance.now();

  const zone = createZone(signer, () => transport, device, {
    beacon: () => natives.all().filter((n) => n.chunk === aoi.current())
      .map((n) => ({ nativeId: n.nativeId, stateVersion: n.stateVersion, sponsorWeight: n.sponsorClaimIds.length })),
    onBeacon: () => natives.discover(),
  });
  const social = createSocial(stored.mutes, {
    peerId, transport: () => transport, currentChunk: () => aoi.current(), reputation: () => aid.reputation, opinion: (id) => delegation.opinion(id),
  });
  const world = createYjsWorld({
    signer,
    links: () => transport.links(),
    send: (link, payload) => transport.send(link, payload),
    onChange: () => syncWorldView(),
    onRestored: (restoration) => onRestored(restoration),
    onServed: (link) => aid.onSeeded(link.peerId),
    onCold: (payload, link) => backpack.onCold(payload, link),
  });
  const aid = createMutualAid(stored.reputation, {
    peerId,
    selfActorId: actorIdFor(peerId, 'self', device),
    priorityOf: (id, hasClaim) => delegation.priority({
      score: aid.reputation.standing(id).score, isTrusted: aid.reputation.isTrusted(id), opinion: delegation.creditOf(id), hasClaim,
    }),
    transport: () => transport,
    agents: () => agents,
    chunk: () => aoi.current(),
    isMuted: social.isMuted,
    isHosting: () => useTownStore.getState().isHosting,
  });
  const backpack = createBackpack({
    world: () => world,
    transport: () => transport,
    peerId,
    isSeeding: () => useTownStore.getState().isSeeding,
    onSeeded: aid.thankSeeder,
    onServed: aid.onSeeded,
    onRuins: (link, digest) => archaeology.onRuins(link, digest),
  });
  backpack.load().catch((err: unknown) => console.warn('[backpack] 读取失败', err));

  const delegation = createDelegation(stored.delegation, {
    peerId, transport: () => transport, displayName: () => identity.displayName,
    stances: () => ({ trusted: aid.reputation.pinned(), muted: social.mutedList() }),
  });

  /** 灯塔 = 邻居们的回执达标，且此刻仍愿意托管智能体或保存备份 */
  const isLighthouse = () => {
    const { isHosting, isSeeding } = useTownStore.getState();
    return (isHosting || isSeeding) && aid.reputation.standing(peerId).isLighthouse;
  };
  const builder = createBuilder(world, peerId, { isLighthouse, isBuiltOver: (x, z, radius) => mason.isBuiltOver(x, z, radius) });

  const syncWorldView = () => {
    const town = world.view(TOWN_CHUNK);
    const visible = (n: BulletinNote) => !social.isHidden(n.authorPeerId);
    const crdtArtifacts = world.allArtifacts().filter((a) => !social.isHidden(a.creatorPeerId));
    const currentArtifacts = useTownStore.getState().artifacts;
    const mergedMap = new Map<string, typeof crdtArtifacts[number]>();
    for (const a of [...crdtArtifacts, ...currentArtifacts]) {
      const prev = mergedMap.get(a.artifactId);
      if (!prev || a.lastMutatedAt >= prev.lastMutatedAt) mergedMap.set(a.artifactId, a);
    }
    const existingIds = new Set(mergedMap.keys());
    for (const chunkKey of aoi.window()) {
      for (const seeded of seedBuildingArtifacts(chunkKey, existingIds)) {
        mergedMap.set(seeded.artifactId, seeded);
      }
    }
    patchTown({
      props: world.allProps().filter((p) => !social.isHidden(p.creatorPeerId)),
      notes: town.notes.filter(visible),
      knowledge: town.knowledge.filter(visible),
      portals: effectivePortals(world.portals().filter((a) => !social.isHidden(a.creatorPeerId))),
      worldLog: world.view(aoi.current()).log.filter((e) => !social.isHidden(e.authorPeerId)),
      artifacts: [...mergedMap.values()],
    });
    mason.sync();
    natives.sync();
    if (aoi.window().includes(TOWN_CHUNK)) exchange.onDisputes(town.disputes);
  };

  const syncActorIds = () => patchIfChanged('actorIds', [...actors.keys()]);

  // ---------- 本地角色 ----------
  const jitter = () => (Math.random() - 0.5) * 6;
  const self = createActor(
    {
      id: actorIdFor(peerId, 'self', device),
      ownerPeerId: peerId,
      kind: 'human',
      name: identity.displayName,
      avatarSeed: identity.avatarSeed,
      pos: { x: LANDMARKS.spawn.x + jitter(), y: 0, z: LANDMARKS.spawn.z + jitter() / 3 },
    },
    true,
  );
  actors.set(self.id, self);
  const body = createBody(self);
  const materials = createMaterials(stored.materials);
  const exchange = createExchange(stored.claims, {
    signer, materials, transport: () => transport, displayName: () => identity.displayName, isHidden: social.isHidden,
    serve: aid.serveClaim, expect: aid.expect, publishDispute: (record) => world.addDispute(TOWN_CHUNK, record),
  });
  const mason = createMason({ world, peerId, self, isHidden: social.isHidden, materials });

  const broadcast = (payload: LinkPayload) => void transport.broadcast(payload);
  /** 独立主权公民的动作用它自己的密钥签名，其余用主人的 */
  const signerFor = (owner: PeerId) => (sovereignSigner?.peerId === owner ? sovereignSigner : signer);
  const keeper = createMemoryKeeper({ world, peerId, self, broadcast, onKept: () => materials.earn('remember') });
  const ritual = createRitual({ world, peerId, broadcast, isHidden: social.isHidden, onLit: (prop, present) => {
    agents.celebrate(prop, present);
    if (Math.hypot(prop.pos.x - self.pos.x, prop.pos.z - self.pos.z) < RITUAL_HAIL_M) materials.earn('ritual');
  } });
  const voice = createVoice({ peerId, broadcast });
  const turing = createTuring();
  const quiz = createQuizPool();
  const recital = createRecital({ self, chunk: () => aoi.current(), broadcast, positionOf: (id) => actors.get(id) });
  const postcards = createPostcards(() => devices.offerSoon());
  const archaeology = createArchaeology({
    self, current: () => aoi.current(), carriedRuins: backpack.ruinCount, hasNeighbors: () => transport.links().some((l) => l.chunk === TOWN_CHUNK),
  });

  const say = (actor: ActorRuntime, text: string) => {
    actor.bubble = text;
    actor.bubbleUntil = Date.now() + BUBBLE_MS;
  };

  // ---------- 世界原住民 ----------
  const stage = createNativeStage((executor) => {
    if (executor === peerId) return self.id;
    const link = transport.linkOf(executor);
    return link ? actorIdFor(executor, 'self', link.device) : null;
  });
  const readRedeemed = (): string[] => {
    try {
      const raw = JSON.parse(localStorage.getItem(REDEEMED_KEY) ?? '[]') as unknown;
      return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : [];
    } catch {
      return [];
    }
  };
  const showNatives = () => patchTown({ natives: natives.all() });
  const natives = createNatives({
    signer,
    transport: () => transport,
    docOf: (chunk) => world.docOf(chunk),
    chunk: () => aoi.current(),
    window: () => aoi.window(),
    displayName: () => identity.displayName,
    position: () => self.pos,
    config: () => useTownStore.getState().rental,
    model: () => {
      const { tier, state } = useTownStore.getState().engine;
      if (!tier || state !== 'ready' || engineConfig.tier === 0) return null;
      return { label: engineConfig.backend === 'bridge' ? engineConfig.model : engineConfig.modelId, tier };
    },
    generate: (messages, maxTokens) => agents.generate(messages, maxTokens),
    trustOf: (id) => (aid.reputation.isTrusted(id) ? 1 : delegation.creditOf(id) > 0 ? 0.5 : 0),
    isLowQuality: (id) => delegation.creditOf(id) < 0,
    hostRuins: () => useTownStore.getState().props
      .filter((p) => p.creatorPeerId === peerId && stageOf(p) !== 'fresh')
      .map((p) => ({ kind: 'prop' as const, id: p.id })),
    isVital: () => useTownStore.getState().metabolicByPeer[peerId]?.tier !== 'faint',
    cradle: () => {
      const inRing = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z) <= RITUAL_RADIUS;
      const prop = useTownStore.getState().props
        .find((p) => p.prefabId === 'native_cradle' && p.activationState !== 'blueprint' && inRing(p.pos, self.pos));
      if (!prop) return null;
      const linked = new Set(transport.links().map((link) => link.peerId));
      const others = [...actors.values()]
        .filter((a) => a.kind !== 'sprite' && linked.has(a.ownerPeerId) && !social.isHidden(a.ownerPeerId) && inRing(a.pos, prop.pos))
        .map((a) => a.ownerPeerId);
      return { id: prop.id, others: [...new Set(others)] };
    },
    onInvite: (cradleInvite) => patchTown({ cradleInvite }),
    onBorn: (name) => showToast(t('三人共鸣，{0} 在这里醒来了', name)),
    reward: (executor) => void exchange.issue({
      to: executor, kind: 'proxy_inference', amount: 1, description: t('为世界原住民提供算力的回报'), isTransferable: true, isOneTime: true, days: 7,
    }),
    onTick: (native, env) => {
      stage.tick(native, env);
      // 原住民替宿主照看旧物：由宿主签名，按自铭记规则计（最多回到风化下限）
      if (env.senderPeerId !== peerId) return;
      for (const action of env.payload.worldActions) if (action.type === 'restore_memory' && action.targetKind === 'prop') keeper.restoreProp(self, action.targetId);
    },
    onChange: showNatives,
    redeemed: readRedeemed(),
    saveRedeemed: (ledger) => {
      try { localStorage.setItem(REDEEMED_KEY, JSON.stringify(ledger)); } catch { /* 隐私模式下只在本次有效 */ }
    },
  });
  const hearNatives = (chat: ChatPayload, speaker: PeerId, kind: string) => {
    for (const native of natives.visible()) {
      if (chat.actorId === native.nativeId) continue;
      const isNamed = chat.text.includes(native.genesisCore.name);
      const isClose = kind === 'human' && Math.hypot(chat.pos.x - native.pos.x, chat.pos.z - native.pos.z) <= NATIVE_EARSHOT_M;
      if (isNamed || isClose) natives.address(native.nativeId, speaker, actors.get(chat.actorId)?.name ?? t('有人'), chat.text);
    }
  };

  // ---------- 远端角色 ----------
  const removeActor = (id: string) => {
    if (!actors.delete(id)) return;
    movement.forget(id);
    syncActorIds();
  };

  const onTransform = (packet: EphemeralTransformPacket, link: AuthedLink) => {
    if (social.isHidden(link.peerId)) return;
    if (!movement.accept(packet.actorId, packet.pos)) return transport.reportViolation(link, 'speed');
    const existing = actors.get(packet.actorId);
    if (existing) {
      applyTransform(existing, packet, Date.now());
      return;
    }
    const owned = [...actors.values()].filter((a) => isActorOn(a.id, link)).length;
    if (owned >= MAX_ACTORS_PER_PEER) return;
    const actor = createActor(
      { ...packet, id: packet.actorId, name: packet.displayName },
      false,
    );
    applyTransform(actor, packet, Date.now());
    actors.set(actor.id, actor);
    syncActorIds();
  };

  /** 拉黑或共识折叠生效时，立即移除其角色与已显示的发言 */
  const purgeHidden = () => {
    for (const actor of [...actors.values()]) {
      if (!actor.isLocal && social.isHidden(actor.ownerPeerId)) removeActor(actor.id);
    }
    const { chat } = useTownStore.getState();
    const visible = chat.filter((c) => c.peerId === peerId || !social.isHidden(c.peerId));
    if (visible.length !== chat.length) patchTown({ chat: visible });
  };

  // ---------- 聊天 ----------
  /** 全区发言在本区块内总是清晰；近场发言随距离渐弱，0 即听不见 */
  const clarityOf = (chat: ChatPayload): number =>
    chat.channel === 'chunk'
      ? Number(chunkAt(chat.pos) === aoi.current())
      : clarityStep(clarityAt(Math.hypot(chat.pos.x - self.pos.x, chat.pos.z - self.pos.z)));

  const receiveChat = (chat: ChatPayload, env: SignedEnvelope<LinkPayload>) => {
    const eventId = `${env.senderPeerId.slice(0, 8)}-${env.seq}`;
    agents.hear(chat, eventId, env.senderPeerId, env.seq); // 分身与居民以自己的位置判断能否听见
    hearNatives(chat, env.senderPeerId, actors.get(chat.actorId)?.kind ?? 'human');
    const isMyAnswer = aid.onReply(env.senderPeerId, chat.replyToEventId);
    const actor = actors.get(chat.actorId);
    if (actor?.kind === 'sprite') return; // 小精灵不会说话
    const entry: ChatEntry = {
      id: eventId,
      seq: env.seq,
      actorId: chat.actorId,
      peerId: env.senderPeerId,
      name: actor?.name ?? t('远处的人'),
      kind: actor?.kind ?? 'human',
      text: chat.text,
      channel: chat.channel,
      at: env.timestamp,
      isSelf: env.senderPeerId === peerId && chat.actorId === self.id,
      pos: chat.pos,
      isAiChatter: !!actor && actor.kind !== 'human' && !chat.replyToEventId,
    };
    // 自己没听清也要记下：别人附议凑满两次后，这句话会传遍全区
    if (chat.channel === 'proximity' && chunkAt(chat.pos) === aoi.current()) voice.record(env.senderPeerId, env.seq, { entry, pos: chat.pos, at: Date.now() });
    const clarity = isMyAnswer ? 1 : clarityOf(chat);
    if (clarity <= 0) return;
    if (chat.isQuizzable && !entry.isSelf && env.senderPeerId !== peerId && clarity === 1 && actor) {
      quiz.offer({ id: eventId, peerId: env.senderPeerId, kind: actor.kind, text: chat.text, names: [...actors.values()].map((a) => a.name) });
    }
    if (actor) say(actor, chat.text); // 头顶气泡由渲染层按实时距离处理
    pushChat({ ...entry, text: garble(chat.text, clarity) });
  };

  const speakAs = (actor: ActorRuntime, rawText: string, channel: ChatPayload['channel'] = 'proximity', replyToEventId?: string) => {
    const text = rawText.trim().slice(0, MAX_CHAT_LENGTH);
    if (!text) return;
    // v2.0：每个 actorId 独立限频桶，托管 AI 与人类主人互不挤占额度
    const bucket = actor.id;
    if (actor !== self && !replyToEventId && !chatLimiter.allow(`idle:${bucket}`, IDLE_TALK_RULE)) return;
    if (!chatLimiter.allow(`chat:${bucket}`, RATE_RULES.chat)) {
      if (actor === self && !agents.isAfk()) showToast(t('说得太快了，歇一会儿再发'));
      return;
    }
    const payload: ChatPayload = { type: 'chat', actorId: actor.id, channel, text, pos: { ...actor.pos }, ...(replyToEventId && { replyToEventId }), ...(useTownStore.getState().isQuizzable && { isQuizzable: true as const }) };
    receiveChat(payload, transport.broadcast(payload));
    say(actor, text);
  };

  /** 向智能体提问只点对点发送，自己的聊天栏里留一行记录 */
  const echoQuestion = (text: string, targetName: string) => {
    say(self, text);
    pushChat({
      id: crypto.randomUUID(), seq: 0, actorId: self.id, peerId, name: self.name, kind: self.kind, text: t('（对{0}）{1}', targetName, text),
      channel: 'proximity', at: Date.now(), isSelf: true,
    });
  };
  const askAgents = (everyone: readonly { id: string; name: string }[], rawText: string) => {
    const text = rawText.trim();
    if (!text || !everyone.length) return;
    // 原住民没有自己的节点：当面说出口，由当值宿主应答
    const native = everyone.find((a) => natives.has(a.id));
    if (native) return speakAs(self, `@${native.name} ${text}`);
    const targets = everyone.filter((t) => actors.get(t.id)?.kind !== 'human' && !natives.has(t.id));
    // 对方是真人时就当面说；迷雾模式下两种情形看起来一样
    if (!targets.length) return speakAs(self, everyone.length > 1 ? text : `${everyone[0]!.name}，${text}`);
    if (!chatLimiter.allow('ask', RATE_RULES.chat)) return showToast(t('问得太快了，歇一会儿再发'));
    const isSwarm = targets.length > 1;
    const sent = isSwarm ? aid.askSwarm(targets.map((t) => t.id), text) : Number(aid.askAgent(targets[0]!.id, text));
    if (!sent) return showToast(t('对方刚刚离开，没有收到你的问题'));
    echoQuestion(text, isSwarm ? t('身边的大家') : targets[0]!.name);
  };

  // ---------- 记忆重现 ----------
  const rippledAt = new Map<PeerId, number>();
  const onRestored = ({ link, chunk, count, isCarrier }: Restoration) => {
    aid.thankSeeder(link.peerId, chunk);
    if (!isCarrier || social.isHidden(link.peerId) || !aoi.window().includes(chunk)) return;
    if (Date.now() - (rippledAt.get(link.peerId) ?? 0) < RIPPLE_COOLDOWN_MS) return;
    rippledAt.set(link.peerId, Date.now());
    const carrier = actors.get(actorIdFor(link.peerId, 'self', link.device));
    const origin = carrier?.pos ?? self.pos;
    pushRipple(origin.x, origin.z);
    showToast(t('旅人 {0} 带回了 {1} 条遗失的街区记忆', carrier?.name ?? t('远方来客'), count));
  };

  // ---------- 网络 ----------
  const onTransit = (payload: PortalTransit) => {
    const anchor = world.portals().find((a) => a.id === payload.portalId && isTownAnchor(a) && a.activationState === 'active' && !social.isHidden(a.creatorPeerId));
    if (isValidTransit(payload, anchor, movement.position(payload.actorId))) movement.allowTeleport(payload.actorId, payload.toPos);
  };
  const onBeckon = (actorId: string, intent: BeckonIntent) => {
    const actor = actors.get(actorId);
    if (actor) agents.onBeckon(intent, actor, ritual.nearestTo(actor.pos, RITUAL_HAIL_M));
  };
  const recordWitnessLink = (witnessPeerId: PeerId, targetPeerId: PeerId, targetPos?: Vec3) => {
    if (witnessPeerId === targetPeerId) return;
    witnessed.set(targetPeerId, recordWitnessReceipt(witnessed.get(targetPeerId) ?? [], { witnessPeerId, kind: 'restore_or_mutate', ts: Date.now() }));
    patchTown((s) => ({
      witnessLinks: [...s.witnessLinks.filter((w) => Date.now() - w.ts < 300_000), { witnessPeerId, targetPeerId, ...(targetPos && { targetPos }), ts: Date.now() }].slice(-48),
    }));
  };
  const witnessed = new Map<PeerId, WitnessReceipt[]>();
  const firstSeen = createFirstSeen(peerId);
  const syncMetabolism = (now: number) => {
    const peerIds = new Set<PeerId>([peerId, ...transport.links().map((l) => l.peerId)]);
    const next: Record<string, MetabolicSnapshot> = {};
    for (const id of peerIds) {
      next[id] = computeMetabolicSnapshot(
        witnessed.get(id) ?? [],
        { weightOf: (wp) => (aid.reputation.isTrusted(wp) ? 1.0 : delegation.creditOf(wp) > 0 ? 0.5 : 0) },
        now,
        firstSeen.of(id, now),
        id,
      );
    }
    patchIfChanged('metabolicByPeer', next);
  };

  const onEvent = (env: SignedEnvelope<LinkPayload>, link: AuthedLink) => {
    const { payload, senderPeerId } = env;
    if (social.isHidden(senderPeerId)) return undefined; // 被隔离者的任何数据都不处理、不转发
    switch (payload.type) {
      case 'chat': return receiveChat(payload, env);
      case 'portal_jump': return void movement.allowTeleport(payload.actorId, portalArrival(payload.to));
      case 'portal_transit': return onTransit(payload);
      case 'service_vouch':
        if (payload.providerPeerId === peerId) materials.earn('thanks');
        return aid.onVouch(env);
      case 'proxy_chat_request': return aid.onRequest(payload, link);
      case 'chunk_digest_gossip': return backpack.hear(payload, link);
      case 'restore_memory': {
        const prop = payload.targetKind === 'prop' ? useTownStore.getState().props.find((p) => p.id === payload.targetId) : undefined;
        if (prop) recordWitnessLink(senderPeerId, prop.creatorPeerId, prop.pos);
        return keeper.onRemote(payload);
      }
      case 'ritual_pulse': return ritual.onPulse(payload);
      case 'bell_broadcast': return voice.onBell(payload, senderPeerId);
      case 'chat_echo':
        recordWitnessLink(senderPeerId, payload.targetPeerId);
        return voice.onEcho(payload, senderPeerId);
      case 'artifact_create': {
        const created = validateAndCreateArtifact({ ...payload.artifact, now: Date.now() }, useTownStore.getState().artifacts);
        if (!created.ok) return undefined;
        return patchTown((s) => ({ artifacts: [...s.artifacts.filter((a) => a.artifactId !== created.artifact.artifactId), created.artifact] }));
      }
      case 'artifact_mutate': {
        const existing = useTownStore.getState().artifacts.find((a) => a.artifactId === payload.artifactId);
        if (!existing) return undefined;
        const propPos = existing.pos ?? (existing.parentKind === 'prop' ? useTownStore.getState().props.find((p) => p.id === existing.parentId)?.pos : undefined);
        const actor = actors.get(actorIdFor(senderPeerId, 'self', link.device));
        const distM = propPos && actor ? Math.hypot(actor.pos.x - propPos.x, actor.pos.z - propPos.z) : 0;
        const res = mutateArtifactIfAllowed(existing, {
          actorPeerId: senderPeerId, actionVerb: payload.actionVerb, newStateText: payload.newStateText,
          distanceM: distM, now: Date.now(), attachedClaim: payload.attachedClaim as never,
          holderPositiveTrust: delegation.trustedBy(existing.holderPeerId),
        });
        if (!res.ok) return undefined;
        if (res.witnessed) recordWitnessLink(senderPeerId, res.artifact.creatorPeerId, propPos);
        return patchTown((s) => ({ artifacts: s.artifacts.map((a) => (a.artifactId === res.artifact.artifactId ? res.artifact : a)) }));
      }
      case 'artifact_transfer': {
        const existing = useTownStore.getState().artifacts.find((a) => a.artifactId === payload.artifactId);
        if (!existing) return undefined;
        const res = transferArtifactIfAllowed(existing, payload.targetKind, payload.targetId, payload.pos, 0, useTownStore.getState().artifacts, Date.now(), senderPeerId);
        if (!res.ok) return undefined;
        return patchTown((s) => ({ artifacts: s.artifacts.map((a) => (a.artifactId === res.artifact.artifactId ? res.artifact : a)) }));
      }
      case 'gesture_beckon': return onBeckon(payload.actorId, payload.intent);
      case 'actor_leave': return removeActor(payload.actorId);
      case 'agent_thought_arc': return pushArc(payload.fromActorId, payload.toActorId, payload.topic);
      case 'arbiter_heartbeat': return zone.onHeartbeat(payload, link);
      case 'mute_signal':
        social.recordSignal(senderPeerId, payload.targetPeerId, payload.muted);
        purgeHidden();
        return syncWorldView();
      case 'self_sync': return devices.receive(payload, link);
      case 'trust_list':
        delegation.onList(env);
        return refreshTrust();
      case 'melody_play': return void recital.onRemote(payload);
      case 'proxy_decline':
        if (aid.onDecline(senderPeerId, payload.requestId)) showToast(payload.reason === 'failed' ? t('对方的模型没能答出来，换个问法再试') : t('对方现在只替自己信任的人推理'));
        return undefined;
      case 'claim_transfer':
      case 'claim_redeem_request':
      case 'claim_redeem_ack': return exchange.onEvent(payload, link);
      case 'agent_card':
        return patchTown((s) => ({ agentCards: { ...s.agentCards, [payload.card.actorId]: payload.card } }));
      case 'thought_trace':
        return patchTown((s) => ({
          thoughtTraces: {
            ...s.thoughtTraces,
            [payload.actorId]: [...(s.thoughtTraces[payload.actorId] ?? []), payload].slice(-30),
          },
        }));
      case 'crdt_state_vector':
      case 'crdt_update': return world.receive(payload, link);
      case 'native_lease_bid':
      case 'native_tick_commit':
      case 'native_claim_redeem':
      case 'native_doc_request':
      case 'native_doc_state': return natives.receive(env as never, link);
      default: return undefined;
    }
  };

  const transport = createTransport(relays, signer, {
    onLinkUp: (link) => {
      world.syncWith(link);
      natives.discover([link]);
      backpack.share([link]);
      delegation.share(link);
      devices.onLinkUp(link);
      if (sovereignSigner) transport.announceCitizen(sovereignSigner, link);
      publishCards();
      social.shareVotes((targetPeerId) => {
        if (targetPeerId !== link.peerId) transport.send(link, { type: 'mute_signal', targetPeerId, muted: true });
      });
    },
    onLinkDown: (link) => {
      if (!transport.linkOf(link.peerId)) backpack.forgetPeer(link.peerId);
      for (const actor of [...actors.values()]) if (!actor.isLocal && isActorOn(actor.id, link)) removeActor(actor.id);
    },
    onInterest: (link) => world.syncWith(link),
    onTransform,
    onEvent,
    onPulse: zone.onPulse,
  }, { device, turn: stored.turn, probe: probeReach });

  // ---------- 我的名单与我的设备 ----------
  /** 名单变化后，立即重算谁可见、谁有分数 */
  const refreshTrust = () => {
    purgeHidden();
    patchIfChanged('peers', social.rows());
    syncWorldView();
  };
  const applyPreference = ({ kind, peerId: id, value }: PreferenceChange) => {
    if (kind === 'follow') delegation.follow(id, value);
    else if (kind === 'trust') {
      aid.reputation.setTrusted(id, value > 0);
      aid.save();
    } else {
      social.setMuted(id, value > 0);
      const link = transport.linkOf(id);
      if (!value && link) world.syncWith(link); // 补回隔离期间忽略的世界改动
    }
    if (kind !== 'follow') delegation.republish();
    refreshTrust();
  };
  const devices = createOwnDevices(stored.devices, {
    peerId, secretKeyHex: identity.secretKeyHex, transport: () => transport, backpack, apply: applyPreference,
    existing: [
      ...stored.mutes.ids.map((id) => ({ kind: 'mute' as const, peerId: id, value: 1 })),
      ...aid.reputation.pinned().map((id) => ({ kind: 'trust' as const, peerId: id, value: 1 })),
    ],
  });
  devices.start();
  const decide = (change: PreferenceChange) => {
    applyPreference(change);
    devices.record(change);
  };

  const isAlone = () => zone.online() === 1;
  const onChunkChange = (change: AoiChange) => {
    backpack.pack(isAlone());
    zone.enter(change.current);
    transport.setInterest(change.current, change.window);
    world.setWindow(change.window);
    patchTown({ chunk: change.current, window: change.window });
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      materials.enter(change.current, change.current === TOWN_CHUNK);
      backpack.enter(change.window);
      backpack.share(transport.links().filter((l) => l.chunk === change.current));
      archaeology.onReturn();
    }, CHUNK_SETTLE_MS);
  };
  const aoi = createAoiManager(onChunkChange);

  const buildLocalCard = (actor: ActorRuntime): AgentCard => ({
    peerId: actor.ownerPeerId,
    actorId: actor.id,
    displayName: actor.name,
    citizenKind: actor.kind === 'human' ? 'human' : 'sovereign_citizen',
    runtime: actor.kind === 'human' ? 'human_client' : engineConfig.tier === 3 && engineConfig.backend === 'bridge' ? 'bridge_api' : 'browser_webgpu',
    modelLabel: engineConfig.tier === 0 ? undefined : engineConfig.backend === 'bridge' ? engineConfig.model : engineConfig.modelId,
    bio: actor === self ? identity.persona : useTownStore.getState().casting.persona || actor.name,
    capabilities: engineConfig.tier > 0 ? ['proxy_inference', 'explorer'] : ['explorer'],
    schedulerMode: serveModeToScheduler(useTownStore.getState().serveMode),
    transparency: useTownStore.getState().isTuring ? 'fog' : 'open_mind',
    updatedAt: Date.now(),
  });
  const publishCards = () => {
    for (const actor of actors.values()) {
      if (!actor.isLocal || actor.kind === 'sprite') continue;
      const card = buildLocalCard(actor);
      patchTown((s) => ({ agentCards: { ...s.agentCards, [card.actorId]: card } }));
      if (sovereignSigner && actor.ownerPeerId === sovereignSigner.peerId) {
        transport.broadcast({ type: 'agent_card', card }, undefined, sovereignSigner);
      } else {
        broadcast({ type: 'agent_card', card });
      }
    }
  };

  // ---------- 智能体 ----------
  const agents = createAgentController({
    peerId,
    ...(sovereign && { sovereignPeerId: sovereign.peerId }),
    device,
    self,
    zone,
    builder,
    chunk: () => aoi.current(),
    persona: () => identity.persona,
    speakAs: (actor, text, replyTo) => speakAs(actor, text, 'proximity', replyTo),
    echoAs: (_actor, targetPeerId, targetSeq) => {
      const target = useTownStore.getState().chat.find((c) => c.peerId === targetPeerId && c.seq === targetSeq);
      if (target) voice.echo(target);
    },
    travelAs: (actor, cx, cz) => {
      const destKey = `${cx}_${cz}` as ChunkKey;
      const dest = chunkCenter(destKey);
      if (actor === self) {
        actor.pos.x = dest.x;
        actor.pos.z = dest.z;
        movement.allowTeleport(actor.id, actor.pos);
        aoi.update(actor.pos);
      } else {
        actor.pos.x = dest.x;
        actor.pos.z = dest.z;
        if (sovereignSigner && actor.ownerPeerId === sovereignSigner.peerId) {
          transport.broadcast({ type: 'agent_card', card: buildLocalCard(actor) }, undefined, sovereignSigner);
        }
      }
    },
    mutateArtifactAs: (actor, artifactId, actionVerb, newStateText) => {
      const existing = useTownStore.getState().artifacts.find((a) => a.artifactId === artifactId);
      if (!existing) return;
      const res = mutateArtifactIfAllowed(existing, {
        actorPeerId: actor.ownerPeerId, actionVerb, newStateText, distanceM: 0, now: Date.now(),
      });
      if (!res.ok) return;
      world.putArtifact(aoi.current(), res.artifact, signerFor(actor.ownerPeerId));
      patchTown((s) => ({ artifacts: s.artifacts.map((a) => (a.artifactId === artifactId ? res.artifact : a)) }));
      if (res.witnessed) recordWitnessLink(actor.ownerPeerId, res.artifact.creatorPeerId, existing.pos);
      transport.broadcast({ type: 'artifact_mutate', artifactId, actionVerb, newStateText, chunk: aoi.current() }, undefined, signerFor(actor.ownerPeerId));
    },
    createArtifactAs: (actor, draft) => {
      const created = validateAndCreateArtifact({
        artifactId: crypto.randomUUID(),
        name: draft.name,
        parentKind: 'chunk_ground',
        parentId: aoi.current(),
        pos: { ...actor.pos },
        creatorPeerId: actor.ownerPeerId,
        stateText: draft.stateText,
        accessRule: draft.accessRule,
        ...(draft.gateIssuerPeerId ? { gateIssuerPeerId: draft.gateIssuerPeerId } : {}),
        portable: Boolean(draft.portable),
        now: Date.now(),
      }, useTownStore.getState().artifacts);
      if (!created.ok) return;
      world.putArtifact(aoi.current(), created.artifact, signerFor(actor.ownerPeerId));
      patchTown((s) => ({ artifacts: [...s.artifacts, created.artifact] }));
      const { recentWitnesses: _rw, historyTail: _ht, ...wire } = created.artifact;
      transport.broadcast({ type: 'artifact_create', artifact: wire, chunk: aoi.current() }, undefined, signerFor(actor.ownerPeerId));
    },
    buildBlueprintAs: (actor, draft) => {
      const spec = BLUEPRINT_SPECS[draft.blueprintId];
      if (!spec) return;
      if (spec.kind === 'prefab') {
        const prefabId = draft.blueprintId === 'lighthouse' || draft.blueprintId === 'portal_gate' || draft.blueprintId === 'signpost' ? draft.blueprintId : 'signpost';
        builder.place(actor, { prefabId, colorHex: spec.defaultColor, rotY: 0, ...(draft.label ? { label: draft.label } : {}) }, draft.x, draft.z);
        return;
      }
      const cells = blueprintCells(draft.blueprintId, draft.palette);
      for (const c of cells.slice(0, 12)) {
        const gx = Math.max(0, Math.min(15, 6 + c.dx));
        const gy = Math.max(0, Math.min(15, c.dy));
        const gz = Math.max(0, Math.min(15, 6 + c.dz));
        mason.placeVoxelAt(aoi.current(), gx, gy, gz, c.material);
      }
    },
    placeVoxelAs: (_actor, x, y, z, material) => {
      mason.placeVoxelAt(aoi.current(), x, y, z, material);
    },
    onThoughtTrace: (actor, trace) => {
      const payload = { type: 'thought_trace' as const, actorId: actor.id, summary: trace.summary, activeGoal: trace.activeGoal, ...(trace.recalledMemoryIds && { recalledMemoryIds: trace.recalledMemoryIds }), ...(trace.choices && { choices: trace.choices }), ts: Date.now() };
      patchTown((s) => ({ thoughtTraces: { ...s.thoughtTraces, [actor.id]: [...(s.thoughtTraces[actor.id] ?? []), payload].slice(-30) } }));
      broadcast(payload);
    },
    onProxyReply: (request) => {
      aid.onServed(request);
      exchange.onServed(request.requestId, true);
    },
    onProxyFailed: (request) => {
      aid.onFailed(request);
      exchange.onServed(request.requestId, false);
    },
    keeper,
    onSnapshot: (highlight) => void postcards.snap(highlight),
    onPostcard: (delivery) => void postcards.deliver(delivery),
    broadcast,
    isHidden: social.isHidden,
    syncActorIds,
    // 页面在后台时 requestAnimationFrame 停摆，由 Worker 心跳接管模拟与保活
    onBeat: () => {
      const now = performance.now();
      if (document.hidden) tick((now - lastBeat) / 1000);
      lastBeat = now;
    },
  });

  // ---------- 模型代玩 ----------
  const setAfk = (isAfk: boolean, isPilot = false) => {
    body.reset();
    agents.setAfk(isAfk, isPilot);
  };
  const autopilot = createAutopilot({
    isWanted: () => castsSelf(useTownStore.getState().casting) && hasLiveModel(),
    isBusy: () => isTyping || useTownStore.getState().isBuilding,
    isAfk: () => agents.isAfk(),
    start: () => {
      setAfk(true, true);
      showToast(t('模型接手了你的角色。移动或说话就能收回'));
    },
    stop: (isResuming) => {
      setAfk(false, true);
      showToast(isResuming ? t('角色还给你了。停手 {0} 秒后模型会接着来', RESUME_MS / 1000) : t('角色还给你了'));
    },
  });
  const setSovereignEnabled = async (enabled: boolean) => {
    sovereign = enabled ? (sovereign ?? createSovereignIdentity()) : null;
    await saveSovereignIdentity(sovereign);
    patchTown({ sovereignPeerId: sovereign?.peerId ?? null });
    showToast(enabled ? t('已启用独立主权身份，刷新后生效') : t('已停用独立主权身份，刷新后生效'));
  };
  /** 模型来扮演谁；只存本机，不广播 */
  const setCasting = (patch: Partial<Casting>) => {
    const { casting } = useTownStore.getState();
    const next = cleanCasting({ ...casting, ...patch }, casting.role);
    saveCasting(next);
    patchTown({ casting: next });
    agents.recast();
    // 部署自己的智能体需要独立密钥；没有就现在生成（刷新后登场）
    if (patch.role && castsResident(next) && !sovereign) void setSovereignEnabled(true);
    if (patch.role && castsSelf(next)) autopilot.engage();
    autopilot.tick();
  };

  // ---------- 模拟主循环 ----------
  const stepSelf = (dt: number, now: number) => {
    if (body.step(dt)) self.anim = 'walk';
    else if (now < beckonUntil) self.anim = 'beckon';
    else self.anim = isTyping ? 'think' : now < self.bubbleUntil ? 'talk' : 'idle';
  };

  const tick = (dtRaw: number) => {
    const now = Date.now();
    const dt = Math.min(dtRaw, MAX_STEP_S);
    if (Math.hypot(body.input.x, body.input.z) > 0.05) autopilot.touch();
    if (!agents.isAfk()) stepSelf(dt, now);
    agents.step(dt, now);
    interpolateRemotes(now);
    aoi.update(self.pos);
    if (now - lastSentAt < 1000 / TRANSFORM_HZ) return;
    lastSentAt = now;
    for (const actor of actors.values()) if (actor.isLocal) transport.sendTransform(toPacket(actor, now));
  };

  const pruneActors = (now: number) => {
    for (const actor of [...actors.values()]) {
      if (!actor.isLocal && now - actor.lastSeen > ACTOR_TIMEOUT_MS) removeActor(actor.id);
    }
  };

  const syncStatus = () => {
    const now = Date.now();
    pruneActors(now);
    patchIfChanged('avatarSeeds', Object.fromEntries([...actors.values()].map((a) => [a.id, a.avatarSeed])));
    purgeHidden();
    zone.update(now);
    patchIfChanged('network', transport.stats());
    patchIfChanged('peers', social.rows());
    patchIfChanged('heatmap', zone.heatmap());
    patchIfChanged('worldTime', Math.floor(zone.clock.seconds()));
    patchIfChanged('weather', zone.clock.weather());
    patchIfChanged('arbiter', zone.arbiter()?.peerId ?? null);
    patchIfChanged('ownDevices', devices.count());
    patchIfChanged('isArbiter', zone.isLeading());
    if (!agents.isAfk()) keeper.tick(now);
    autopilot.tick();
    turing.watch();
    const { lead, isTuring } = useTownStore.getState();
    if (lead && (now > leadUntil || Math.hypot(lead.x - self.pos.x, lead.z - self.pos.z) < LEAD_REACHED_M)) patchTown({ lead: null });
    const { nearby, nearbyId } = findNearby(self, aoi.current(), keeper);
    patchIfChanged('nearby', nearby);
    patchIfChanged('nearbyId', nearbyId);
    patchIfChanged('nearbyAgents', charactersWithin(self, TALK_RADIUS, social.isHidden, isTuring));
    patchIfChanged('standing', {
      score: Math.round(aid.reputation.standing(peerId).score * 10) / 10,
      isLighthouse: isLighthouse(),
      quota: builder.quota(),
      used: builder.usedQuota(aoi.current()),
    });
    syncMetabolism(now);
    if (stage.sync(natives.visible(), social.isHidden, now)) syncActorIds();
  };

  const jump = (announcement: LinkPayload, dest: Vec3): boolean => {
    const now = Date.now();
    if (now < nextPortalAt) return false;
    nextPortalAt = now + PORTAL_COOLDOWN_MS;
    transport.broadcast(announcement);
    setTimeout(() => {
      self.pos.x = dest.x;
      self.pos.z = dest.z;
      body.reset();
    }, PORTAL_LEAD_MS);
    return true;
  };
  const teleport = (to: ChunkKey): boolean =>
    to !== aoi.current() && jump({ type: 'portal_jump', actorId: self.id, to }, portalArrival(to));
  /** 穿过共识传送门：两端坐标取自锚点，接收端会逐项核对 */
  const transit = (): boolean => {
    const gate = gateNear(useTownStore.getState().portals, self.pos);
    if (!gate) return true;
    const payload: PortalTransit = { type: 'portal_transit', actorId: self.id, portalId: gate.anchor.id, fromPos: gate.from, toPos: gate.to };
    return jump(payload, arrivalOf(gate.to));
  };
  const setEngine = (config: EngineConfig) => {
    engineConfig = config;
    agents.setEngine(config);
  };

  /** 招手：附近有蓝图就请人来帮忙，否则只是打个招呼 */
  const beckon = () => {
    const now = Date.now();
    if (now - beckonUntil < BECKON_COOLDOWN_MS - BECKON_MS) return;
    beckonUntil = now + BECKON_MS;
    const prop = ritual.nearestTo(self.pos, RITUAL_HAIL_M);
    const intent: BeckonIntent = prop ? 'help_ritual' : 'follow_me';
    broadcast({ type: 'gesture_beckon', actorId: self.id, pos: { ...self.pos }, intent });
    const answered = agents.onBeckon(intent, self, prop);
    if (prop) showToast(answered ? t('{0} 位居民正赶来帮忙', answered) : t('要 {0} 人同时站进光圈，已向附近的人招手', requiredOf(prop)));
  };

  timers.push(
    setInterval(syncStatus, STATS_MS),
    setInterval(() => {
      void natives.step()
        .then(() => patchIfChanged('rentalStats', natives.stats()))
        .catch((err: unknown) => console.warn('[natives] 出租调度失败', err));
    }, NATIVE_STEP_MS),
    setInterval(() => ritual.tick(Date.now(), self.pos), RITUAL_TICK_MS),
    // 反熵：定期与随机一位邻居对账，修复丢失的更新或彼此无法直连的节点间的差异
    setInterval(() => {
      const links = transport.links();
      const link = links[Math.floor(Math.random() * links.length)];
      if (link) world.syncWith(link);
      backpack.pack(isAlone()); // 定期记录，直接关掉页面也不会丢失见闻
      publishCards();
    }, ANTI_ENTROPY_MS),
  );

  aoi.update(self.pos);
  syncActorIds();
  patchTown({ status: 'ready', identity, isSeeding: stored.isSeeding, turnServers: stored.turn.length });

  return {
    peerId,
    self,
    input: body.input,
    body,
    joystick,
    clock: zone.clock,
    builder,
    mason,
    isHidden: social.isHidden,
    isArbiterActor: (actor: ActorRuntime): boolean => {
      const arbiter = zone.arbiter();
      return !!arbiter && actor.id === actorIdFor(arbiter.peerId, 'self', arbiter.device);
    },
    buildAt: (x: number, z: number, rotY: number) => {
      if (useTownStore.getState().buildPrefab !== 'voxel') return builder.click(self, x, z, rotY);
      const problem = mason.stackAt(x, z);
      if (problem) showToast(problem);
    },
    post: (collection: 'notes' | 'knowledge', draft: Pick<BulletinNote, 'title' | 'body' | 'tags'>) =>
      builder.post(self, collection, draft),
    setMuted: (id: PeerId, isMuted: boolean) => decide({ kind: 'mute', peerId: id, value: Number(isMuted) }),
    teleport: (to: ChunkKey) => {
      if (!teleport(to)) showToast(t('传送门还在充能，请稍候'));
    },
    transit: () => {
      if (!transit()) showToast(t('传送门还在充能，请稍候'));
    },
    ask: (target: { id: string; name: string }, text: string) => askAgents([target], text),
    /** 群体提问：由身边多位智能体各自作答 */
    askSwarm: (text: string) => askAgents(charactersWithin(self, PROXIMITY_RADIUS, social.isHidden, true), text),
    /** 本区块内可召唤的智能体 */
    summonable: () => charactersWithin(self, CHUNK_SIZE, social.isHidden, false),
    summon: (target: { id: string; name: string }) =>
      showToast(aid.summon(target.id) ? t('已请 {0} 过来', target.name) : t('{0} 刚刚离开了', target.name)),
    setTrusted: (id: PeerId, isTrusted: boolean) => decide({ kind: 'trust', peerId: id, value: Number(isTrusted) }),
    /** 参考某人公开的名单；权重 0 即取消，影响立即消失 */
    followList: (id: PeerId, weight: number) => decide({ kind: 'follow', peerId: id, value: weight }),
    setServeMode: (mode: ServeMode) => delegation.setMode(mode),
    exchange,
    nameOf: social.nameOf,
    creditOf: delegation.creditOf,
    /** 记下某人守约或失信；开着公开名单时，参考我的人会跟着受影响 */
    setCredit: delegation.setCredit,
    setPublishingTrust: (isPublishing: boolean) => delegation.setPublishing(isPublishing),
    setSelfSync: devices.setEnabled,
    setSeeding: (isSeeding: boolean) => {
      patchTown({ isSeeding });
      kvSet(SEEDING_KEY, isSeeding).catch((err: unknown) => console.warn('[backpack] 设置保存失败', err));
    },
    packMemory: packMemorySlice,
    /** 载入记忆切片，返回合并的区块数；逐条验签后才会显示 */
    absorbMemory: async (json: string): Promise<number> => {
      const slices = parseMemorySlice(json);
      for (const [chunk, update] of slices) await world.absorb(chunk, update);
      return slices.length;
    },
    /** 渲染上下文丢失：立即卸下占用显卡的模型，把显存让回画面。返回是否真的卸下了模型 */
    releaseGpu: (): boolean => {
      if (engineConfig.tier === 0 || engineConfig.backend !== 'webllm') return false;
      setEngine({ tier: 0 });
      return true;
    },
    tick,
    transport,
    moveTo: (next: MoveTarget) => {
      autopilot.touch();
      body.moveTo(next);
    },
    setAfk: (isAfk: boolean) => {
      if (!isAfk && autopilot.isPiloting()) return autopilot.touch();
      autopilot.touch();
      setAfk(isAfk);
    },
    /** 主人动手了：若正由模型代玩就收回来 */
    touch: autopilot.touch,
    setCasting,
    setRental: (patch: Partial<ComputeRentalConfig>) => {
      const rental = cleanRental({ ...useTownStore.getState().rental, ...patch });
      saveRental(rental);
      patchTown({ rental });
      natives.discover();
    },
    foundNative: (draft: NativeDraft) => natives.found(draft),
    gatherNative: (draft: NativeDraft) => natives.gather(draft),
    answerCradleInvite: (isAccepted: boolean) => {
      if (!isAccepted) return natives.declineInvite();
      showToast(natives.acceptInvite() ?? t('已签名，等其他人点头'));
    },
    sponsorNative: (id: NativeId, ticks: number) => natives.sponsor(id, ticks),
    setEngine,
    beckon,
    /** 在身边的长椅、凳子或床沿坐下 */
    sit: () => {
      autopilot.touch();
      const seat = seatNear(self);
      if (!seat) return showToast(t('旁边没有空座位'));
      body.sitOn(seat);
      playEffect('sit');
    },
    /** 铭记身边正在褪色的东西 */
    remember: () => {
      const prop = keeper.decayingNear(self.pos);
      if (prop) showToast(keeper.restoreProp(self, prop.id) ? t('它重新鲜活了起来') : t('刚刚才照看过，过一会儿再来'));
    },
    rememberNote: keeper.restoreNote,
    /** 敲钟：返回错误说明，成功为 null */
    ringBell: (rawText: string): string | null => {
      const text = rawText.trim().slice(0, MAX_BELL_TEXT);
      if (!text) return t('写一句想让大家听见的话');
      const wait = Math.ceil(voice.cooldownMs() / 1000);
      if (wait > 0) return t('钟声还没散，{0} 秒后再敲', wait);
      voice.ring(self.id, text);
      return null;
    },
    echo: voice.echo,
    playMelody: recital.perform,
    /** 人类与 AI 平权：在前端直接创建 / 操作 / 移交可变语义物件 */
    createArtifact: (draft: { name: string; stateText: string; accessRule: ArtifactAccessRule; portable?: boolean; parentKind?: ArtifactParentKind; parentId?: string; gateIssuerPeerId?: PeerId }): string | null => {
      const parentKind = draft.parentKind ?? 'chunk_ground';
      const parentId = draft.parentId ?? (parentKind === 'chunk_ground' ? aoi.current() : peerId);
      const created = validateAndCreateArtifact({
        artifactId: crypto.randomUUID(),
        name: draft.name,
        parentKind,
        parentId,
        ...(parentKind === 'chunk_ground' ? { pos: { ...self.pos } } : {}),
        creatorPeerId: peerId,
        stateText: draft.stateText,
        accessRule: draft.accessRule,
        ...(draft.gateIssuerPeerId ? { gateIssuerPeerId: draft.gateIssuerPeerId } : {}),
        portable: Boolean(draft.portable),
        now: Date.now(),
      }, useTownStore.getState().artifacts);
      if (!created.ok) return created.error;
      world.putArtifact(aoi.current(), created.artifact);
      patchTown((s) => ({ artifacts: [...s.artifacts, created.artifact], inspectedArtifactId: created.artifact.artifactId }));
      const { recentWitnesses: _rw, historyTail: _ht, ...wire } = created.artifact;
      broadcast({ type: 'artifact_create', artifact: wire, chunk: aoi.current() });
      return null;
    },
    mutateArtifact: (artifactId: string, actionVerb: string, newStateText: string): string | null => {
      const existing = useTownStore.getState().artifacts.find((a) => a.artifactId === artifactId);
      if (!existing) return t('找不到这个物件');
      const spot = existing.pos ?? (existing.parentKind === 'prop' ? useTownStore.getState().props.find((p) => p.id === existing.parentId)?.pos : undefined);
      const distM = spot ? Math.hypot(self.pos.x - spot.x, self.pos.z - spot.z) : 0;
      const attachedClaim = existing.accessRule === 'claim_gated' ? exchange.claimFrom(existing.gateIssuerPeerId) : undefined;
      const res = mutateArtifactIfAllowed(existing, { actorPeerId: peerId, actionVerb, newStateText, distanceM: distM, now: Date.now(), attachedClaim: attachedClaim as never });
      if (!res.ok) return res.error;
      world.putArtifact(aoi.current(), res.artifact, signer, attachedClaim);
      patchTown((s) => ({ artifacts: s.artifacts.map((a) => (a.artifactId === artifactId ? res.artifact : a)) }));
      if (res.witnessed) recordWitnessLink(peerId, res.artifact.creatorPeerId, spot);
      broadcast({ type: 'artifact_mutate', artifactId, actionVerb: res.artifact.lastActionVerb ?? 'update', newStateText: res.artifact.stateText, ...(attachedClaim && { attachedClaim }), chunk: aoi.current() });
      return null;
    },
    setThoughtsPerMinute: (n: number) => agents.setThoughtsPerMinute(n),
    setSovereignEnabled,
    rotateSovereignKey: async () => {
      sovereign = createSovereignIdentity();
      await saveSovereignIdentity(sovereign);
      patchTown({ sovereignPeerId: sovereign.peerId });
      showToast(t('已轮换主权 AI 密钥，刷新后生效'));
    },
    /** 镇上的人同意匿名出题的发言 */
    quizCards: () => quiz.cards(social.isHidden),
    guess: (actorId: string, guess: Guess) => turing.guess(actorId, guess),
    reveal: turing.reveal,
    /** 循着明信片上的线索出发 */
    follow: (pos: Vec3) => {
      leadUntil = Date.now() + LEAD_TTL_MS;
      patchTown({ lead: { ...pos } });
    },
    setTyping: (value: boolean) => {
      if (value) autopilot.touch();
      isTyping = value;
    },
    /** 仅允许近场发言；全区广播须经广场钟楼（ring_bell）或两人附议（chat_echo）放大 */
    say: (text: string, _channel: ChatPayload['channel'] = 'proximity') => speakAs(self, text, 'proximity'),
    setPlannerEnabled: (enabled: boolean) => agents.setPlannerEnabled(enabled),
    updateProfile: async (patch: Partial<Pick<Identity, 'displayName' | 'avatarSeed' | 'persona'>>) => {
      identity = { ...identity, ...patch, displayName: sanitizeName(patch.displayName ?? identity.displayName) };
      self.name = identity.displayName;
      self.avatarSeed = identity.avatarSeed;
      patchTown({ identity });
      await saveIdentity(identity);
    },
    close: async () => {
      timers.forEach(clearInterval);
      clearTimeout(settleTimer);
      agents.close();
      voice.close();
      recital.close();
      mason.close();
      devices.close();
      world.close();
      await transport.close();
      actors.clear();
    },
    debug: () => ({
      peerId,
      selfId: self.id,
      chunk: aoi.current(),
      openDocs: world.openChunks(),
      carried: backpack.carriedChunks(),
      links: transport.links().map((l) => ({ peerId: l.peerId, device: l.device, chunk: l.chunk, fast: l.fast?.readyState })),
      actors: [...actors.values()].map((a) => ({ id: a.id, name: a.name, kind: a.kind, anim: a.anim, pose: a.pose, pos: { ...a.pos }, bubble: a.bubble, emote: Date.now() < a.emoteUntil ? a.emote : null, restingSince: a.restingSince })),
      state: useTownStore.getState(),
    }),
  };
};

export type TownClient = ReturnType<typeof createTownClient>;
