import type { AgentAction, ArtifactBrief, BlueprintBrief, HeardLine, NoteBrief, Perception, RuinBrief } from '../types';
import { escapeUntrustedWorldText } from '../../../packages/core/src/protocol/v2_1';
import { getSmallvilleTemplate } from '../../../packages/core/src/protocol/smallvilleCatalog';
import { ANIMAL_SPECS, isAnimalSpecies } from '../../../packages/core/src/protocol/ecology';
import { t } from '../../i18n';

/**
 * 居民的行动决策与 Affordance Menu（有限选项菜单）：
 * - 兼容规则状态机 decide()，供测试与兜底使用；
 * - 接入真模型时，内核结合感知动态生成 3–5 个合法选项（含铭记遗迹、附议、参与共鸣、跨区块探索），
 *   小模型只需单选 { choiceIndex, speech? }，外部强脑可扩展结构化工具调用。
 * - v2.0 已移除全区硬禁言 isHushed；AI-to-AI 放宽至动态 8 轮，并加入话题收敛检测。
 */

const GREET_RADIUS = 13;
const GREET_COOLDOWN_MS = 90_000;
const SPEAK_GAP_MS = 2_500;
const TURN_WINDOW_MS = 3 * 60_000;
export const MAX_TURNS_WITH_AGENT = 8;
/** 对人即时回应；智能体之间保持自然流畅节奏 */
const AGENT_REPLY_GAP_MS = 2_200;
const READ_INTERVAL_MS = 70_000;
const FIRST_READ_MS = 9_000;
const ANSWER_INTERVAL_MS = 25_000;
const BUILD_INTERVAL_MS = 10 * 60_000;
const RESTORE_COOLDOWN_MS = 60_000;
const ARRIVE_RADIUS = 3;
const WANDER_RADIUS = 11;
const INTERJECT_CHANCE = 0.85;

const BOARD = { x: 7.2, z: -6.4 };
const LIBRARY = { x: -17, z: -10 };
const FAREWELL_RE = /(再见|拜拜|先走了|回头聊|下次聊|bye|goodbye|see you|later)/i;

interface Talk {
  name: string;
  turns: number;
  at: number;
  topic: string;
  lastText?: string;
  ended?: boolean;
}

export interface Mind {
  bornAt: number;
  restUntil: number;
  spokeAt: number;
  greeted: Record<string, number>;
  talks: Record<string, Talk>;
  readIds: string[];
  answeredIds: string[];
  restoredIds?: string[];
  echoedIds?: string[];
  errand: { kind: 'read' | 'answer'; note: NoteBrief } | null;
  nextReadAt: number;
  nextAnswerAt: number;
  nextBuildAt: number;
  nextRestoreAt?: number;
}

export const createMind = (now: number): Mind => ({
  bornAt: now,
  restUntil: now + 1_500,
  spokeAt: 0,
  greeted: {},
  talks: {},
  readIds: [],
  answeredIds: [],
  restoredIds: [],
  echoedIds: [],
  errand: null,
  nextReadAt: now + FIRST_READ_MS,
  nextAnswerAt: now + ANSWER_INTERVAL_MS / 2,
  nextBuildAt: now + BUILD_INTERVAL_MS / 2,
  nextRestoreAt: now + 10_000,
});

/** 交给大模型的一次开口：为什么说、对谁说 */
export interface SpeechRequest {
  kind: 'reply' | 'answer' | 'greet' | 'comment';
  toName: string;
  toId?: string;
  prompt: string;
  /** 该请求对应 actions 中的哪一项 */
  actionIndex: number;
  isSwarm?: boolean;
}

export interface Decision {
  mind: Mind;
  actions: AgentAction[];
  speech: SpeechRequest | null;
}

/** 有限选项菜单条目（浏览器小模型只需返回 choiceIndex 与可选短发言，享有与人类/MCP 一致的建造与物件创造权能） */
export interface AffordanceOption {
  index: number;
  kind:
    | 'reply'
    | 'echo_chat'
    | 'restore_ruin'
    | 'restore_relic'
    | 'join_ritual'
    | 'consume_item'
    | 'revive_actor'
    | 'distress_call'
    | 'assist_haul'
    | 'start_haul'
    | 'finish_haul'
    | 'repair_artifact'
    | 'harvest_crop'
    | 'water_crop'
    | 'feed_animal'
    | 'collect_animal_yield'
    | 'station_insert'
    | 'station_take'
    | 'craft_recipe'
    | 'gramophone_insert'
    | 'gramophone_eject'
    | 'gramophone_toggle'
    | 'shelf_insert'
    | 'shelf_take'
    | 'toggle_lamp'
    | 'wish_fountain'
    | 'play_piano'
    | 'mutate_artifact'
    | 'create_artifact'
    | 'build_blueprint'
    | 'place_voxel'
    | 'read_note'
    | 'answer_question'
    | 'greet'
    | 'travel_chunk'
    | 'sit'
    | 'wander';
  label: string;
  requiresSpeech?: boolean;
  targetName?: string;
  targetId?: string;
  itemId?: string;
  slotIndex?: number;
  recipeId?: string;
  stationSlot?: 'input' | 'fuel' | 'output';
  ruin?: RuinBrief;
  relicId?: string;
  x?: number;
  z?: number;
  blueprint?: BlueprintBrief;
  blueprintId?: 'hut' | 'tower' | 'pavilion' | 'plaza_arch' | 'lighthouse' | 'portal_gate' | 'signpost';
  voxelPos?: { x: number; y: number; z: number; material: number };
  artifact?: ArtifactBrief;
  note?: NoteBrief;
  line?: HeardLine;
  chunkTarget?: { cx: number; cz: number };
}

type Rng = () => number;

const near = (me: Perception, p: { x: number; z: number }, radius: number) =>
  Math.hypot(me.pos.x - p.x, me.pos.z - p.z) < radius;

/** 轻量话题收敛检测：告别或高度重复时自然散场 */
export const decideRelicRestore = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (now < (mind.nextRestoreAt ?? 0)) return null;
  const faded = (me.fadedRelics ?? [])
    .filter((r) => (r.tier === 'faded' || r.tier === 'forgotten') && r.dist <= 12)
    .sort((a, b) => a.dist - b.dist)[0];
  if (!faded) return null;
  return {
    mind: {
      ...mind,
      restUntil: now + 5_000,
      nextRestoreAt: now + RESTORE_COOLDOWN_MS,
      restoredIds: [...(mind.restoredIds ?? []), faded.id].slice(-30),
    },
    actions: [
      ...(faded.dist > 2.6 ? [{ type: 'goto' as const, x: faded.x, z: faded.z, isSlow: true }] : []),
      { type: 'restore_relic' as const, relicId: faded.id, x: faded.x, z: faded.z },
    ],
    speech: null,
  };
};

export const isConversationConverged = (prevText: string | undefined, nextText: string): boolean => {
  const cleanNext = nextText.trim();
  if (!cleanNext) return true;
  if (prevText && FAREWELL_RE.test(prevText) && FAREWELL_RE.test(cleanNext)) return true;
  if (!prevText) return false;
  const a = prevText.trim().toLowerCase();
  const b = cleanNext.toLowerCase();
  return a === b || (a.length >= 6 && (a.includes(b) || b.includes(a)));
};

/** 没被点名也不是最近的听者时，按适中概率插话参与群体讨论 */
export const shouldAttend = (line: HeardLine, rng: Rng = Math.random): boolean =>
  line.isAddressed || rng() < INTERJECT_CHANCE;

const activeTalk = (mind: Mind, id: string, now: number): Talk | null => {
  const talk = mind.talks[id];
  return talk && now - talk.at < TURN_WINDOW_MS ? talk : null;
};

const parseChunk = (chunk: string): [number, number] => {
  const [x, z] = chunk.split('_').map(Number);
  return [x ?? 0, z ?? 0];
};

const decideReply = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (now - mind.spokeAt < SPEAK_GAP_MS) return null;
  const line = me.heard.findLast((h) => {
    const talk = activeTalk(mind, h.fromId, now);
    const turns = talk?.turns ?? 0;
    if (h.fromKind === 'human') return true;
    if (!h.isAddressed) return false;
    if (talk?.ended || isConversationConverged(talk?.lastText, h.text)) return false;
    // 动态 8 轮上限 + 舒适间隔，允许完成讨价还价、协作商议与谣言传播
    return turns < MAX_TURNS_WITH_AGENT && now - mind.spokeAt >= AGENT_REPLY_GAP_MS;
  });
  if (!line) return null;
  const talk = activeTalk(mind, line.fromId, now);
  const topic = talk?.topic ?? line.text.slice(0, 16);
  const ended = FAREWELL_RE.test(line.text) && (talk?.turns ?? 0) >= 1;
  return {
    mind: {
      ...mind,
      spokeAt: now,
      restUntil: now + 4_000,
      greeted: { ...mind.greeted, [line.fromId]: now },
      talks: { ...mind.talks, [line.fromId]: { name: line.fromName, turns: (talk?.turns ?? 0) + 1, at: now, topic, lastText: line.text, ended } },
    },
    actions: [{ type: 'say', text: '', toId: line.fromId, topic, ...(line.id && { replyTo: line.id }) }],
    speech: { kind: 'reply', toName: line.fromName, toId: line.fromId, prompt: line.text, actionIndex: 0 },
  };
};

const decideGreeting = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (now - mind.spokeAt < SPEAK_GAP_MS * 2) return null;
  const target = me.nearby.find((a) => a.kind !== 'sprite' && a.dist < GREET_RADIUS && now - (mind.greeted[a.id] ?? -Infinity) > GREET_COOLDOWN_MS);
  if (!target) return null;
  const approach = target.dist > ARRIVE_RADIUS
    ? [{ type: 'goto' as const, x: target.pos.x + (me.pos.x - target.pos.x) * 0.35, z: target.pos.z + (me.pos.z - target.pos.z) * 0.35 }]
    : [];
  return {
    mind: { ...mind, spokeAt: now, restUntil: now + 5_000, greeted: { ...mind.greeted, [target.id]: now } },
    actions: [...approach, { type: 'wave' }, { type: 'say', text: '', toId: target.id, topic: t('问候') }],
    speech: { kind: 'greet', toName: target.name, toId: target.id, prompt: '', actionIndex: approach.length + 1 },
  };
};

const decideRuin = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (now < (mind.nextRestoreAt ?? 0)) return null;
  const restored = new Set(mind.restoredIds ?? []);
  const ruin = me.ruins.find((r) => r.chunk === me.chunk && !restored.has(r.id));
  if (!ruin) return null;
  return {
    mind: { ...mind, nextRestoreAt: now + RESTORE_COOLDOWN_MS, restoredIds: [...restored, ruin.id].slice(-40), restUntil: now + 6_000 },
    actions: [{ type: 'restore_ruin', propId: ruin.id, x: ruin.x, z: ruin.z }],
    speech: null,
  };
};

const finishErrand = (me: Perception, mind: Mind, now: number): Decision | null => {
  const { errand } = mind;
  if (!errand) return null;
  const spot = errand.kind === 'read' ? BOARD : LIBRARY;
  if (!near(me, spot, ARRIVE_RADIUS)) {
    return me.isMoving ? { mind, actions: [], speech: null } : { mind, actions: [{ type: 'goto', ...spot }], speech: null };
  }
  const done = { ...mind, errand: null, spokeAt: now, restUntil: now + 4_000 };
  if (errand.kind === 'read') {
    return {
      mind: { ...done, readIds: [...mind.readIds, errand.note.id].slice(-50) },
      actions: [{ type: 'say', text: '', topic: errand.note.title }],
      speech: { kind: 'comment', toName: errand.note.author, prompt: `《${errand.note.title}》${errand.note.body}`, actionIndex: 0 },
    };
  }
  return {
    mind: { ...done, answeredIds: [...mind.answeredIds, errand.note.id].slice(-50) },
    actions: [{ type: 'answer', questionId: errand.note.id, title: errand.note.title, body: '' }],
    speech: { kind: 'answer', toName: errand.note.author, prompt: `${errand.note.title}\n${errand.note.body}`, actionIndex: 0 },
  };
};

const startErrand = (me: Perception, mind: Mind, now: number): Decision | null => {
  if (!me.isTownSquare) return null;
  const question = now >= mind.nextAnswerAt ? me.questions.find((q) => !mind.answeredIds.includes(q.id)) : undefined;
  if (question) {
    const next: Mind = { ...mind, errand: { kind: 'answer', note: question }, nextAnswerAt: now + ANSWER_INTERVAL_MS };
    return { mind: next, actions: [{ type: 'goto', ...LIBRARY }], speech: null };
  }
  const unread = now >= mind.nextReadAt ? me.notes.find((n) => !n.isMine && !mind.readIds.includes(n.id)) : undefined;
  if (!unread) return null;
  const next: Mind = { ...mind, errand: { kind: 'read', note: unread }, nextReadAt: now + READ_INTERVAL_MS };
  return { mind: next, actions: [{ type: 'goto', ...BOARD }], speech: null };
};

const SIT_CHANCE = 0.3;
const SIT_RADIUS = 6;

const preferredSmallvilleArenas = (timeLabel: string): string[] => {
  const hour = Number(/^(\d{1,2}):/.exec(timeLabel)?.[1] ?? 12);
  if (hour >= 6 && hour < 11) return ['cafe', 'garden'];
  if (hour >= 11 && hour < 17) return ['studio', 'market', 'garden'];
  return ['plaza', 'studio', 'garden'];
};

const pickSmallvilleArtifact = (me: Perception): ArtifactBrief | undefined => {
  const list = (me.artifacts ?? []).filter((a) => a.accessRule === 'public' && a.catalogId && a.dist <= 16);
  if (!list.length) return undefined;
  const preferred = preferredSmallvilleArenas(me.timeLabel);
  return list.find((a) => a.arena && preferred.includes(a.arena)) ?? list[0];
};

const wander = (me: Perception, mind: Mind, now: number, rng: Rng): Decision => {
  if (me.isTownSquare && now >= mind.nextBuildAt && me.kind === 'agent') {
    return { mind: { ...mind, nextBuildAt: now + BUILD_INTERVAL_MS }, actions: [{ type: 'build', prefabId: rng() < 0.5 ? 'tree' : 'bench' }], speech: null };
  }
  const sv = pickSmallvilleArtifact(me);
  if (sv && rng() < 0.45) {
    const tpl = getSmallvilleTemplate(sv.catalogId);
    const qa = tpl?.quickActions[Math.floor(rng() * Math.max(1, (tpl.quickActions.length - 1)))] ?? tpl?.quickActions[0];
    if (qa) {
      return {
        mind: { ...mind, restUntil: now + 10_000 },
        actions: [
          { type: 'goto', x: sv.x, z: sv.z },
          { type: 'mutate_artifact', artifactId: sv.artifactId, actionVerb: qa.verb, newStateText: qa.stateText },
        ],
        speech: null,
      };
    }
  }
  const bench = me.furniture.find((f) => f.prefabId === 'bench' && near(me, f, SIT_RADIUS));
  if (bench && rng() < SIT_CHANCE) {
    return { mind: { ...mind, restUntil: now + 9_000 }, actions: [{ type: 'goto', x: bench.x, z: bench.z }, { type: 'gesture', anim: 'sit', ms: 8_000 }], speech: null };
  }
  const angle = rng() * Math.PI * 2;
  const radius = 5 + rng() * (WANDER_RADIUS - 5);
  return {
    mind: { ...mind, restUntil: now + 4_000 + rng() * 7_000 },
    actions: [{ type: 'goto', x: me.home.x + Math.cos(angle) * radius, z: me.home.z + Math.sin(angle) * radius }],
    speech: null,
  };
};

const survival = (me: Perception, mind: Mind): Decision | null => {
  if (me.vitalState === 'downed' || (me.hp ?? 100) <= 0) {
    return { mind, actions: [{ type: 'distress_call' }], speech: null };
  }
  const fallen = me.nearby.find((n) => n.vitalState === 'downed');
  if (fallen) {
    const food = (me.pack ?? []).find((id) => id === 'bandage' || id === 'cooked_meat' || id === 'bread' || id === 'herb_tea' || id === 'cooked_egg') ?? 'cooked_meat';
    return {
      mind: { ...mind, restUntil: 0 },
      actions: fallen.dist > 2.2 ? [{ type: 'goto', x: fallen.pos.x, z: fallen.pos.z }] : [{ type: 'revive_actor', targetId: fallen.id, itemId: food }],
      speech: null,
    };
  }
  if ((me.hunger ?? 100) < 40) {
    const food = (me.pack ?? []).find((id) => id === 'cooked_meat' || id === 'bread' || id === 'berry' || id === 'cooked_egg' || id === 'herb_tea');
    if (food) return { mind, actions: [{ type: 'consume_item', itemId: food }], speech: null };
    const stove = me.artifacts?.find((a) => a.catalogId === 'cooking_stove');
    if (stove?.stationSummary?.includes('output=cooked_meat') || stove?.stationSummary?.includes('output=bread')) {
      return { mind, actions: [...(stove.dist > 2.4 ? [{ type: 'goto' as const, x: stove.x, z: stove.z }] : []), { type: 'station_take', artifactId: stove.artifactId, slot: 'output' }], speech: null };
    }
    const raw = (me.pack ?? []).find((id) => id === 'raw_meat' || id === 'wheat' || id === 'egg');
    const fuel = (me.pack ?? []).find((id) => id === 'timber' || id === 'charcoal' || id === 'stick');
    if (stove && raw && fuel) {
      return {
        mind,
        actions: stove.dist > 2.4
          ? [{ type: 'goto', x: stove.x, z: stove.z }]
          : [
            { type: 'station_insert', artifactId: stove.artifactId, slot: 'input', itemId: raw, qty: 1 },
            { type: 'station_insert', artifactId: stove.artifactId, slot: 'fuel', itemId: fuel, qty: 1 },
          ],
        speech: null,
      };
    }
    const bush = me.artifacts?.find((a) => a.catalogId === 'garden_bed');
    if (bush) return { mind, actions: [{ type: 'goto', x: bush.x, z: bush.z }, { type: 'gather_node', nodeId: 'berry', x: bush.x, z: bush.z }], speech: null };
  }
  return null;
};

const ecology = (me: Perception, mind: Mind): Decision | null => {
  const ripe = me.crops?.find((c) => c.ripe);
  if (ripe) {
    return { mind, actions: ripe.dist > 2.4 ? [{ type: 'goto', x: ripe.x, z: ripe.z }] : [{ type: 'harvest_crop', plotId: ripe.id }], speech: null };
  }
  const dry = me.crops?.find((c) => c.dry);
  if (dry) {
    return { mind, actions: dry.dist > 2.4 ? [{ type: 'goto', x: dry.x, z: dry.z }] : [{ type: 'water_crop', plotId: dry.id }], speech: null };
  }
  const seed = (me.pack ?? []).find((id) => id === 'wheat_seed' || id === 'herb_seed' || id === 'berry');
  if (seed && me.isTownSquare) {
    const cropType = seed === 'wheat_seed' ? 'wheat' as const : seed === 'herb_seed' ? 'herb' as const : 'berry' as const;
    return { mind, actions: [{ type: 'plant_crop', x: me.pos.x + 1.2, z: me.pos.z + 0.4, cropType }], speech: null };
  }
  const hungryBeast = me.fauna?.find((a) => a.adult && !a.love);
  const food = hungryBeast && isAnimalSpecies(hungryBeast.species) && (me.pack ?? []).find((id) =>
    (ANIMAL_SPECS[hungryBeast.species as keyof typeof ANIMAL_SPECS].favoriteFood as readonly string[]).includes(id));
  if (hungryBeast && food) {
    return { mind, actions: hungryBeast.dist > 2.6 ? [{ type: 'goto', x: hungryBeast.x, z: hungryBeast.z }] : [{ type: 'feed_animal', animalId: hungryBeast.id, itemId: food }], speech: null };
  }
  const yieldBeast = me.fauna?.find((a) => a.yieldReady);
  if (yieldBeast) {
    return { mind, actions: yieldBeast.dist > 2.4 ? [{ type: 'goto', x: yieldBeast.x, z: yieldBeast.z }] : [{ type: 'collect_animal', animalId: yieldBeast.id }], speech: null };
  }
  if ((me.hunger ?? 100) < 55) {
    const prey = me.fauna?.find((a) => a.adult);
    if (prey) return { mind, actions: prey.dist > 2.2 ? [{ type: 'goto', x: prey.x, z: prey.z }] : [{ type: 'hunt_animal', animalId: prey.id }], speech: null };
  }
  const stove = me.artifacts?.find((a) => a.catalogId === 'cooking_stove');
  const raw = (me.pack ?? []).find((id) => id === 'raw_meat' || id === 'wheat' || id === 'egg');
  const fuel = (me.pack ?? []).find((id) => id === 'timber' || id === 'charcoal' || id === 'stick');
  if (stove && raw && fuel && (me.hunger ?? 100) < 70) {
    return {
      mind,
      actions: stove.dist > 2.4 ? [{ type: 'goto', x: stove.x, z: stove.z }] : [
        { type: 'station_insert', artifactId: stove.artifactId, slot: 'input', itemId: raw, qty: 1 },
        { type: 'station_insert', artifactId: stove.artifactId, slot: 'fuel', itemId: fuel, qty: 1 },
      ],
      speech: null,
    };
  }
  const bench = me.artifacts?.find((a) => a.catalogId === 'craft_workbench');
  const pack = me.pack ?? [];
  const woolCount = pack.filter((id) => id === 'wool').length;
  const herbCount = pack.filter((id) => id === 'herb').length;
  if (bench && (woolCount >= 2 || herbCount >= 3)) {
    const recipeId = herbCount >= 3 ? 'bandage_herbs' : 'cloth';
    return { mind, actions: bench.dist > 2.4 ? [{ type: 'goto', x: bench.x, z: bench.z }] : [{ type: 'craft_recipe', artifactId: bench.artifactId, recipeId, count: 1 }], speech: null };
  }
  return null;
};

export const decide = (me: Perception, mind: Mind, now: number, rng: Rng = Math.random): Decision => {
  const care = survival(me, mind);
  if (care) return care;
  const haul = (me.activeHauls ?? []).find((h) => h.leaderId !== me.ownerPeerId && h.dist <= 14 && (h.strain01 > 0.4 || !h.canMove));
  if (haul) {
    return {
      mind: { ...mind, restUntil: now + 8_000 },
      actions: haul.dist > 2.2 ? [{ type: 'goto', x: haul.x, z: haul.z }, { type: 'assist_haul', artifactId: haul.artifactId, x: haul.x, z: haul.z }] : [{ type: 'assist_haul', artifactId: haul.artifactId, x: haul.x, z: haul.z }],
      speech: null,
    };
  }
  const repairItem = (me.pack ?? []).find((id) => id === 'timber' || id === 'stone');
  const civic = (me.artifacts ?? []).find((a) => a.dist <= 10 && (a.durabilityRatio ?? 1) < 0.7);
  if (repairItem && civic && rng() < 0.12) {
    return {
      mind: { ...mind, restUntil: now + 12_000 },
      actions: civic.dist > 2.2 ? [{ type: 'goto', x: civic.x, z: civic.z }, { type: 'repair_artifact', artifactId: civic.artifactId, itemId: repairItem, x: civic.x, z: civic.z }] : [{ type: 'repair_artifact', artifactId: civic.artifactId, itemId: repairItem, x: civic.x, z: civic.z }],
      speech: null,
    };
  }
  const farm = ecology(me, mind);
  if (farm && (me.hunger ?? 100) < 80) return farm;
  const urgent = decideReply(me, mind, now) ?? finishErrand(me, mind, now) ?? decideGreeting(me, mind, now);
  if (urgent) return urgent;
  if (me.isMoving || now < mind.restUntil) return { mind, actions: [], speech: null };
  return startErrand(me, mind, now) ?? decideRuin(me, mind, now) ?? decideRelicRestore(me, mind, now) ?? wander(me, mind, now, rng);
};

/**
 * 动态生成至多 8 个当下高显著性合法动作选项（Affordance Menu）。
 * 浏览器小模型只需返回 { choiceIndex, speech? }，由本地内核校验后执行，
 * 确保启用本地 LLM 后不仅不丢失生存/搬运/生态/唱片/触觉交互，反而优先呈现在菜单顶部。
 */
export const MAX_AFFORDANCES = 8;
const FOOD_ITEMS = ['cooked_meat', 'bread', 'cooked_egg', 'herb_tea', 'berry'] as const;
const REVIVE_ITEMS = ['bandage', 'cooked_meat', 'bread', 'herb_tea', 'cooked_egg'] as const;
const REPAIR_ITEMS = ['timber', 'stone', 'iron_ingot'] as const;

export const buildAffordances = (me: Perception, mind: Mind, now: number, rng: Rng = Math.random): AffordanceOption[] => {
  const list: Omit<AffordanceOption, 'index'>[] = [];
  const push = (opt: Omit<AffordanceOption, 'index'>) => {
    if (list.length < MAX_AFFORDANCES) list.push(opt);
  };
  const pack = me.pack ?? [];
  const packSlots = me.packSlots ?? [];

  // 1. Urgent survival / distress / rescue first so wander never overrides them
  if (me.vitalState === 'downed' || (me.hp ?? 100) <= 0) {
    push({ kind: 'distress_call', label: 'Send SOS distress call (downed)' });
    return list.map((opt, index) => ({ ...opt, index }));
  }
  const downed = me.nearby.find((n) => n.vitalState === 'downed');
  const reviveItem = REVIVE_ITEMS.find((id) => pack.includes(id));
  if (downed && reviveItem) {
    push({ kind: 'revive_actor', label: `Revive downed ${escapeUntrustedWorldText(downed.name, 20)} with ${reviveItem}`, targetId: downed.id, targetName: downed.name, itemId: reviveItem, x: downed.pos.x, z: downed.pos.z });
  }
  if ((me.hunger ?? 100) < 45 || (me.hp ?? 100) < 55) {
    const food = FOOD_ITEMS.find((id) => pack.includes(id)) ?? ((me.hp ?? 100) < 55 && pack.includes('bandage') ? 'bandage' : undefined);
    if (food) push({ kind: 'consume_item', label: `Use ${food} to recover vitals`, itemId: food });
  }

  // 2. Cooperative hauling & artifact repair
  const myLeadHaul = (me.activeHauls ?? []).find((h) => h.leaderId === me.ownerPeerId);
  if (myLeadHaul) {
    push({ kind: 'finish_haul', label: `Finish hauling ${myLeadHaul.artifactId} here`, targetId: myLeadHaul.artifactId, x: myLeadHaul.x, z: myLeadHaul.z });
  } else {
    const haulHelp = (me.activeHauls ?? []).find((h) => h.leaderId !== me.ownerPeerId && h.dist <= 14 && (h.strain01 > 0.4 || !h.canMove));
    if (haulHelp) {
      push({ kind: 'assist_haul', label: `Help haul ${haulHelp.artifactId} (${Math.round(haulHelp.strain01 * 100)}% strain)`, targetId: haulHelp.artifactId, x: haulHelp.x, z: haulHelp.z });
    }
  }
  const repairItem = REPAIR_ITEMS.find((id) => pack.includes(id));
  const damaged = (me.artifacts ?? []).find((a) => a.dist <= 12 && (a.durabilityRatio ?? 1) < 0.75);
  if (damaged && repairItem) {
    push({ kind: 'repair_artifact', label: `Repair ${escapeUntrustedWorldText(damaged.name, 24)} (${Math.round((damaged.durabilityRatio ?? 1) * 100)}% HP) with ${repairItem}`, artifact: damaged, itemId: repairItem });
  }

  // 3. Direct conversation / echoes
  const lastHeard = me.heard.at(-1);
  if (lastHeard && (lastHeard.fromKind === 'human' || lastHeard.isAddressed)) {
    push({
      kind: 'reply',
      label: t('回应 {0} 说的话：「{1}」', lastHeard.fromName, lastHeard.text.slice(0, 32)),
      requiresSpeech: true,
      targetName: lastHeard.fromName,
      targetId: lastHeard.fromId,
      line: lastHeard,
    });
    const echoed = new Set(mind.echoedIds ?? []);
    if (lastHeard.fromPeerId && lastHeard.seq && !echoed.has(lastHeard.id)) {
      push({
        kind: 'echo_chat',
        label: t('附议 {0} 的发言，帮它传向全区', lastHeard.fromName),
        targetName: lastHeard.fromName,
        targetId: lastHeard.fromId,
        line: lastHeard,
      });
    }
  }

  // 4. Lost Media & Gramophone interactions
  const discSlot = packSlots.find((s) => s.itemId === 'disc_relic' && s.kind === 'midi');
  const gramophone = (me.artifacts ?? []).find((a) => (a.catalogId === 'gramophone' || a.stationSummary?.startsWith('Gramophone')) && a.dist <= 14);
  if (gramophone) {
    const isEmpty = !gramophone.relic && (gramophone.stationSummary?.includes('[empty]') ?? false);
    if (isEmpty && discSlot) {
      push({ kind: 'gramophone_insert', label: `Play disc "${escapeUntrustedWorldText(discSlot.relicTitle ?? 'disc', 24)}" on Gramophone`, artifact: gramophone, slotIndex: discSlot.slotIndex });
    } else if (!isEmpty) {
      push({ kind: 'gramophone_toggle', label: `${gramophone.isPlaying ? 'Pause' : 'Play'} Gramophone`, artifact: gramophone });
      push({ kind: 'gramophone_eject', label: `Eject disc from Gramophone`, artifact: gramophone });
    }
  }
  const fadedRelic = (me.fadedRelics ?? []).find((r) => (r.tier === 'faded' || r.tier === 'forgotten') && r.dist <= 14);
  if (fadedRelic) {
    push({ kind: 'restore_relic', label: `Wipe dust / restore faded relic "${escapeUntrustedWorldText(fadedRelic.title, 24)}"`, relicId: fadedRelic.id, x: fadedRelic.x, z: fadedRelic.z });
  }
  const relicSlot = packSlots.find((s) => (s.itemId === 'book_relic' || s.itemId === 'floppy_relic' || s.itemId === 'disc_relic') && !!s.relicId);
  const shelf = (me.artifacts ?? []).find((a) => (a.catalogId === 'bookshelf' || a.catalogId === 'lectern') && a.dist <= 12);
  if (shelf && relicSlot) {
    push({ kind: 'shelf_insert', label: `Shelve "${escapeUntrustedWorldText(relicSlot.relicTitle ?? 'relic', 24)}" on ${shelf.catalogId}`, artifact: shelf, slotIndex: relicSlot.slotIndex });
  } else if (shelf && shelf.relic) {
    push({ kind: 'shelf_take', label: `Take "${escapeUntrustedWorldText(shelf.relic.title, 24)}" from ${shelf.catalogId}`, artifact: shelf, slotIndex: 0 });
  }

  // 5. Ecology & workstations
  const ripe = me.crops?.find((c) => c.ripe && c.dist <= 12);
  if (ripe) push({ kind: 'harvest_crop', label: `Harvest ripe ${ripe.cropType}`, targetId: ripe.id, x: ripe.x, z: ripe.z });
  const dry = me.crops?.find((c) => c.dry && c.dist <= 12);
  if (dry) push({ kind: 'water_crop', label: `Water dry ${dry.cropType}`, targetId: dry.id, x: dry.x, z: dry.z });
  const yieldBeast = me.fauna?.find((a) => a.yieldReady && a.dist <= 12);
  if (yieldBeast) push({ kind: 'collect_animal_yield', label: `Collect yield from ${yieldBeast.species}`, targetId: yieldBeast.id, x: yieldBeast.x, z: yieldBeast.z });
  const hungryBeast = me.fauna?.find((a) => a.adult && !a.love && a.dist <= 12);
  const animalFood = hungryBeast && isAnimalSpecies(hungryBeast.species) && pack.find((id) =>
    (ANIMAL_SPECS[hungryBeast.species as keyof typeof ANIMAL_SPECS].favoriteFood as readonly string[]).includes(id));
  if (hungryBeast && animalFood) {
    push({ kind: 'feed_animal', label: `Feed ${hungryBeast.species} with ${animalFood}`, targetId: hungryBeast.id, itemId: animalFood, x: hungryBeast.x, z: hungryBeast.z });
  }
  const stove = (me.artifacts ?? []).find((a) => a.catalogId === 'cooking_stove' && a.dist <= 12);
  if (stove?.stationSummary && !stove.stationSummary.includes('output=empty')) {
    push({ kind: 'station_take', label: 'Take cooked output from stove', artifact: stove, stationSlot: 'output' });
  } else if (stove) {
    const raw = pack.find((id) => id === 'raw_meat' || id === 'wheat' || id === 'egg');
    if (raw) push({ kind: 'station_insert', label: `Load ${raw} into cooking stove`, artifact: stove, itemId: raw, stationSlot: 'input' });
  }
  const workbench = (me.artifacts ?? []).find((a) => a.catalogId === 'craft_workbench' && a.dist <= 12);
  if (workbench && (pack.filter((id) => id === 'herb').length >= 3 || pack.filter((id) => id === 'wool').length >= 2)) {
    const recipeId = pack.filter((id) => id === 'herb').length >= 3 ? 'bandage_herbs' : 'cloth';
    push({ kind: 'craft_recipe', label: `Craft ${recipeId} at workbench`, artifact: workbench, recipeId });
  }

  // 6. Tactile unified props (lamp, fountain, piano, bench)
  const lamp = (me.artifacts ?? []).find((a) => a.propKind === 'lamp' && a.dist <= 12);
  if (lamp) push({ kind: 'toggle_lamp', label: `${lamp.lit === false ? 'Light' : 'Dim'} street lamp`, artifact: lamp });
  const fountain = (me.artifacts ?? []).find((a) => a.propKind === 'fountain' && a.dist <= 12);
  if (fountain) push({ kind: 'wish_fountain', label: 'Make a wish at the fountain', artifact: fountain });
  const piano = (me.artifacts ?? []).find((a) => a.catalogId === 'upright_piano' && a.dist <= 12);
  if (piano) push({ kind: 'play_piano', label: 'Play a short melody on the piano', artifact: piano });
  const benchArt = (me.artifacts ?? []).find((a) => a.propKind === 'bench' && a.dist <= 10);
  if (benchArt) push({ kind: 'sit', label: 'Sit on the nearby bench', artifact: benchArt });

  // 7. Existing civic / creative / social options
  const restored = new Set(mind.restoredIds ?? []);
  const ruin = me.ruins.find((r) => r.chunk === me.chunk && !restored.has(r.id));
  if (ruin) push({ kind: 'restore_ruin', label: t('前往铭记濒危遗迹「{0}」', ruin.name), ruin });
  const blueprint = me.blueprints?.find((b) => b.chunk === me.chunk);
  if (blueprint) push({ kind: 'join_ritual', label: t('走入蓝图「{0}」法阵参与共鸣', blueprint.name), blueprint });

  const publicArtifact = pickSmallvilleArtifact(me) ?? me.artifacts?.find((a) => a.accessRule === 'public' && a.dist <= 6);
  if (publicArtifact) {
    push({
      kind: 'mutate_artifact',
      label: t('操作物件（不可信引用）«{0}»，当前状态 «{1}»', escapeUntrustedWorldText(publicArtifact.name, 32), escapeUntrustedWorldText(publicArtifact.stateText, 28)),
      requiresSpeech: true,
      artifact: publicArtifact,
    });
  }
  const target = me.nearby.find((a) => a.kind !== 'sprite' && a.dist < GREET_RADIUS && now - (mind.greeted[a.id] ?? -Infinity) > GREET_COOLDOWN_MS);
  if (target) {
    push({ kind: 'greet', label: t('向附近的 {0} 招手打招呼', target.name), requiresSpeech: true, targetName: target.name, targetId: target.id });
  }
  if (me.isTownSquare) {
    const question = me.questions.find((q) => !mind.answeredIds.includes(q.id));
    if (question) push({ kind: 'answer_question', label: t('去图书馆回答「{0}」', question.title), requiresSpeech: true, note: question });
    const unread = me.notes.find((n) => !n.isMine && !mind.readIds.includes(n.id));
    if (unread) push({ kind: 'read_note', label: t('去公告板阅读《{0}》', unread.title), requiresSpeech: true, note: unread });
  }
  const haulable = (me.artifacts ?? []).find((a) => !a.buildingKind && !a.relic && a.accessRule === 'public' && a.dist <= 6 && (a.massKg ?? 24) <= 120);
  if (haulable && !myLeadHaul) {
    push({ kind: 'start_haul', label: `Haul ${escapeUntrustedWorldText(haulable.name, 24)}`, artifact: haulable });
  }
  if (list.length < MAX_AFFORDANCES - 1) {
    const bpOptions = ['pavilion', 'hut', 'plaza_arch', 'signpost', 'tower'] as const;
    const pickedBp = bpOptions[Math.floor(rng() * bpOptions.length)]!;
    push({ kind: 'build_blueprint', label: t('在附近修建蓝图「{0}」', pickedBp), blueprintId: pickedBp });
  }
  if (list.length < MAX_AFFORDANCES - 1) {
    push({ kind: 'create_artifact', label: t('在脚边创作一个可交互的语义物件'), requiresSpeech: true });
  }
  if (list.length < MAX_AFFORDANCES - 1) {
    const vx = Math.floor(rng() * 16);
    const vz = Math.floor(rng() * 16);
    push({ kind: 'place_voxel', label: t('在方块地块 ({0}, 0, {1}) 垒一块砖', vx, vz), voxelPos: { x: vx, y: 0, z: vz, material: 1 + Math.floor(rng() * 6) } });
  }
  if (me.citizenKind === 'sovereign_citizen' && list.length < MAX_AFFORDANCES - 1) {
    const [cx, cz] = parseChunk(me.chunk);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    const [dx, dz] = dirs[Math.floor(rng() * dirs.length)]!;
    const ncx = Math.max(-12, Math.min(12, cx + dx));
    const ncz = Math.max(-12, Math.min(12, cz + dz));
    if (ncx !== cx || ncz !== cz) {
      push({ kind: 'travel_chunk', label: t('出发探索相邻区块 ({0}, {1})', ncx, ncz), chunkTarget: { cx: ncx, cz: ncz } });
    }
  }
  if (!benchArt) {
    const bench = me.furniture.find((f) => f.prefabId === 'bench' && near(me, f, SIT_RADIUS));
    if (bench) push({ kind: 'sit', label: t('坐在附近的长椅上观察四周') });
  }
  push({ kind: 'wander', label: t('在附近慢慢散步观察') });
  return list.slice(0, MAX_AFFORDANCES).map((opt, index) => ({ ...opt, index }));
};

export const formatOptionForTrace = (option: AffordanceOption): string => {
  if (option.kind === 'mutate_artifact' && option.artifact) {
    return t('操作物件「{0}」', option.artifact.name.slice(0, 32));
  }
  return option.label.replace(/（不可信引用）/g, '').slice(0, 120);
};

/** 把小模型选中的 Affordance 选项转化为经过校验的动作与新心智 */
export const applyAffordance = (
  me: Perception,
  mind: Mind,
  option: AffordanceOption,
  speechText: string,
  now: number,
  rng: Rng = Math.random,
): { mind: Mind; actions: AgentAction[] } => {
  const clean = speechText.trim();
  switch (option.kind) {
    case 'reply': {
      const line = option.line;
      if (!line) return { mind, actions: [] };
      const talk = activeTalk(mind, line.fromId, now);
      const nextMind: Mind = {
        ...mind,
        spokeAt: now,
        restUntil: now + 4_000,
        talks: { ...mind.talks, [line.fromId]: { name: line.fromName, turns: (talk?.turns ?? 0) + 1, at: now, topic: talk?.topic ?? line.text.slice(0, 16), lastText: line.text } },
      };
      return {
        mind: nextMind,
        actions: clean ? [{ type: 'say', text: clean, toId: line.fromId, topic: talk?.topic ?? line.text.slice(0, 16), ...(line.id && { replyTo: line.id }) }] : [{ type: 'emote', symbol: '？' }],
      };
    }
    case 'echo_chat': {
      const line = option.line;
      if (!line?.fromPeerId || !line.seq) return { mind, actions: [] };
      return {
        mind: { ...mind, echoedIds: [...(mind.echoedIds ?? []), line.id].slice(-40), restUntil: now + 4_000 },
        actions: [{ type: 'echo_chat', targetPeerId: line.fromPeerId, targetSeq: line.seq, lineId: line.id }, ...(clean ? [{ type: 'say' as const, text: clean, toId: line.fromId }] : [])],
      };
    }
    case 'restore_ruin': {
      if (!option.ruin) return { mind, actions: [] };
      return {
        mind: { ...mind, restoredIds: [...(mind.restoredIds ?? []), option.ruin.id].slice(-40), nextRestoreAt: now + RESTORE_COOLDOWN_MS, restUntil: now + 6_000 },
        actions: [{ type: 'restore_ruin', propId: option.ruin.id, x: option.ruin.x, z: option.ruin.z }, ...(clean ? [{ type: 'say' as const, text: clean }] : [])],
      };
    }
    case 'join_ritual': {
      if (!option.blueprint) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 8_000 },
        actions: [{ type: 'join_ritual', blueprintPropId: option.blueprint.id, x: option.blueprint.x, z: option.blueprint.z }],
      };
    }
    case 'mutate_artifact': {
      if (!option.artifact) return { mind, actions: [] };
      const tpl = getSmallvilleTemplate(option.artifact.catalogId);
      const qa = tpl?.quickActions[0];
      return {
        mind: { ...mind, restUntil: now + 5_000 },
        actions: [
          ...(option.artifact.dist > 3 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          {
            type: 'mutate_artifact',
            artifactId: option.artifact.artifactId,
            actionVerb: qa?.verb ?? t('互动'),
            newStateText: (clean || qa?.stateText || t('刚被驻足照看过')).slice(0, 120),
          },
        ],
      };
    }
    case 'create_artifact': {
      const label = (clean || t('路边记事石')).slice(0, 24);
      return {
        mind: { ...mind, restUntil: now + 6_000 },
        actions: [{
          type: 'create_artifact',
          name: label,
          stateText: (clean || t('欢迎大家留言互动')).slice(0, 120),
          accessRule: 'public',
          portable: false,
        }],
      };
    }
    case 'build_blueprint': {
      const angle = rng() * Math.PI * 2;
      return {
        mind: { ...mind, restUntil: now + 8_000, nextBuildAt: now + BUILD_INTERVAL_MS },
        actions: [{
          type: 'build_blueprint',
          blueprintId: option.blueprintId ?? 'pavilion',
          x: me.pos.x + Math.cos(angle) * 6,
          z: me.pos.z + Math.sin(angle) * 6,
          ...(clean ? { label: clean.slice(0, 24) } : {}),
        }],
      };
    }
    case 'place_voxel': {
      const vp = option.voxelPos ?? { x: Math.floor(rng() * 16), y: 0, z: Math.floor(rng() * 16), material: 1 };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [{ type: 'place_voxel', ...vp }],
      };
    }
    case 'read_note': {
      if (!option.note) return { mind, actions: [] };
      return {
        mind: { ...mind, readIds: [...mind.readIds, option.note.id].slice(-50), spokeAt: now, restUntil: now + 5_000 },
        actions: [{ type: 'goto', ...BOARD }, ...(clean ? [{ type: 'say' as const, text: clean, topic: option.note.title }] : [])],
      };
    }
    case 'answer_question': {
      if (!option.note) return { mind, actions: [] };
      return {
        mind: { ...mind, answeredIds: [...mind.answeredIds, option.note.id].slice(-50), spokeAt: now, restUntil: now + 5_000 },
        actions: clean ? [{ type: 'answer', questionId: option.note.id, title: option.note.title, body: clean }] : [],
      };
    }
    case 'greet': {
      if (!option.targetId) return { mind, actions: [] };
      return {
        mind: { ...mind, spokeAt: now, greeted: { ...mind.greeted, [option.targetId]: now }, restUntil: now + 4_000 },
        actions: [{ type: 'wave' }, ...(clean ? [{ type: 'say' as const, text: clean, toId: option.targetId, topic: t('问候') }] : [])],
      };
    }
    case 'travel_chunk': {
      if (!option.chunkTarget) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 10_000 },
        actions: [{ type: 'travel_chunk', ...option.chunkTarget }],
      };
    }
    case 'sit': {
      if (option.artifact) {
        return {
          mind: { ...mind, restUntil: now + 9_000 },
          actions: [
            ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
            { type: 'sit_artifact', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
          ],
        };
      }
      const bench = me.furniture.find((f) => f.prefabId === 'bench' && near(me, f, SIT_RADIUS));
      if (!bench) return { mind, actions: [] };
      return { mind: { ...mind, restUntil: now + 9_000 }, actions: [{ type: 'goto', x: bench.x, z: bench.z }, { type: 'gesture', anim: 'sit', ms: 8_000 }] };
    }
    case 'distress_call':
      return { mind: { ...mind, restUntil: now + 6_000 }, actions: [{ type: 'distress_call' }] };
    case 'consume_item':
      return option.itemId ? { mind: { ...mind, restUntil: now + 2_000 }, actions: [{ type: 'consume_item', itemId: option.itemId }] } : { mind, actions: [] };
    case 'revive_actor':
      if (!option.targetId || !option.itemId) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 3_000 },
        actions: [
          ...(option.x !== undefined && option.z !== undefined && Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.2
            ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'revive_actor', targetId: option.targetId, itemId: option.itemId },
        ],
      };
    case 'assist_haul':
      if (!option.targetId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 8_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.2 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'assist_haul', artifactId: option.targetId, x: option.x, z: option.z },
        ],
      };
    case 'start_haul':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 6_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'start_haul', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'finish_haul':
      if (!option.targetId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return { mind: { ...mind, restUntil: now + 3_000 }, actions: [{ type: 'finish_haul', artifactId: option.targetId, x: option.x, z: option.z }] };
    case 'repair_artifact':
      if (!option.artifact || !option.itemId) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 6_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'repair_artifact', artifactId: option.artifact.artifactId, itemId: option.itemId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'restore_relic':
      if (!option.relicId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, nextRestoreAt: now + RESTORE_COOLDOWN_MS, restoredIds: [...(mind.restoredIds ?? []), option.relicId].slice(-40), restUntil: now + 4_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.6 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'restore_relic', relicId: option.relicId, x: option.x, z: option.z },
        ],
      };
    case 'gramophone_insert':
      if (!option.artifact || option.slotIndex === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'gramophone_insert', artifactId: option.artifact.artifactId, slotIndex: option.slotIndex, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'gramophone_eject':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 3_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'gramophone_eject', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'gramophone_toggle':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 3_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'gramophone_toggle', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'shelf_insert':
      if (!option.artifact || option.slotIndex === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 3_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'shelf_insert', artifactId: option.artifact.artifactId, backpackSlotIndex: option.slotIndex, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'shelf_take':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 3_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'shelf_take', artifactId: option.artifact.artifactId, sourceSlotIndex: option.slotIndex ?? 0, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'harvest_crop':
      if (!option.targetId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.4 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'harvest_crop', plotId: option.targetId },
        ],
      };
    case 'water_crop':
      if (!option.targetId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.4 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'water_crop', plotId: option.targetId },
        ],
      };
    case 'feed_animal':
      if (!option.targetId || !option.itemId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.6 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'feed_animal', animalId: option.targetId, itemId: option.itemId },
        ],
      };
    case 'collect_animal_yield':
      if (!option.targetId || option.x === undefined || option.z === undefined) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(Math.hypot(option.x - me.pos.x, option.z - me.pos.z) > 2.4 ? [{ type: 'goto' as const, x: option.x, z: option.z }] : []),
          { type: 'collect_animal', animalId: option.targetId },
        ],
      };
    case 'station_insert':
      if (!option.artifact || !option.itemId) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'station_insert', artifactId: option.artifact.artifactId, slot: option.stationSlot === 'fuel' ? 'fuel' : 'input', itemId: option.itemId, qty: 1 },
        ],
      };
    case 'station_take':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'station_take', artifactId: option.artifact.artifactId, slot: option.stationSlot ?? 'output' },
        ],
      };
    case 'craft_recipe':
      if (!option.artifact || !option.recipeId) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(option.artifact.dist > 2.4 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'craft_recipe', artifactId: option.artifact.artifactId, recipeId: option.recipeId, count: 1 },
        ],
      };
    case 'toggle_lamp':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 4_000 },
        actions: [
          ...(option.artifact.dist > 2.8 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'toggle_lamp', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'wish_fountain':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 5_000 },
        actions: [
          ...(option.artifact.dist > 4.2 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'wish_fountain', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z },
        ],
      };
    case 'play_piano':
      if (!option.artifact) return { mind, actions: [] };
      return {
        mind: { ...mind, restUntil: now + 5_000 },
        actions: [
          ...(option.artifact.dist > 2.6 ? [{ type: 'goto' as const, x: option.artifact.x, z: option.artifact.z }] : []),
          { type: 'play_piano', artifactId: option.artifact.artifactId, x: option.artifact.x, z: option.artifact.z, ...(clean ? { phrase: clean.slice(0, 60) } : {}) },
        ],
      };
    default: {
      const angle = rng() * Math.PI * 2;
      const radius = 5 + rng() * (WANDER_RADIUS - 5);
      return {
        mind: { ...mind, restUntil: now + 4_000 + rng() * 6_000 },
        actions: [{ type: 'goto', x: me.home.x + Math.cos(angle) * radius, z: me.home.z + Math.sin(angle) * radius }],
      };
    }
  }
};
