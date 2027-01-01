/**
 * Stanford Generative Agents (Smallville) inspired interactive world-object catalog.
 * Curated into 16 high-leverage social, creative, economic, civic, and garden archetypes
 * across 5 cozy micro-arenas (zero indoor bathroom/duplicate-bed clutter, zero DOM).
 */
import type { ChunkKey, PeerId, Vec3 } from '../adapters/index.js';
import type { MicroGeometrySpec, MicroPart, MicroPrimKind } from './microGeometry.js';
import { escapeUntrustedWorldText, type SemanticArtifact } from './v2_1.js';
import { stationForCatalog } from './stations.js';

export const SMALLVILLE_ARENAS = ['cafe', 'plaza', 'studio', 'market', 'garden'] as const;
export type SmallvilleArena = typeof SMALLVILLE_ARENAS[number];

export const ACTIVITY_KINDS = [
  'idle',
  'brew',
  'cook',
  'music',
  'paint',
  'speak',
  'read',
  'craft',
  'trade',
  'garden',
  'rest',
  'vote',
  'lit',
  'off',
] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];

export type SmallvilleEffectHook = 'mic_broadcast' | 'ballot_vote' | 'rest_aura' | 'garden_growth' | 'none';

export interface SmallvilleQuickAction {
  id: string;
  verb: string;
  stateText: string;
  labelEn: string;
  labelZh: string;
}

export interface SmallvilleTemplate {
  id: string;
  nameEn: string;
  nameZh: string;
  arena: SmallvilleArena;
  defaultState: string;
  activityKind: ActivityKind;
  effectHook: SmallvilleEffectHook;
  portable: boolean;
  quickActions: readonly SmallvilleQuickAction[];
  microGeo: MicroGeometrySpec;
}

export interface SmallvillePlacement {
  catalogId: string;
  x: number;
  z: number;
}

export const SYSTEM_SMALLVILLE_PEER: PeerId = '0'.repeat(64);
export const MIC_AMPLIFY_RADIUS_M = 1.8;
export const CAMPFIRE_AURA_RADIUS_M = 3.2;
export const ACTIVE_WINDOW_MS = 90_000;
export const GARDEN_SPROUT_MS = 2 * 60_000;
export const GARDEN_BLOOM_MS = 5 * 60_000;

const p = (
  kind: MicroPrimKind,
  pos: [number, number, number],
  scale: [number, number, number],
  color: number,
  finish: number,
  rot: [number, number, number] = [0, 0, 0],
): MicroPart => ({ kind, pos, rot, scale, color, finish });

const spec = (...parts: MicroPart[]): MicroGeometrySpec => ({ version: 1, parts });

const qa = (id: string, verb: string, stateText: string, labelEn: string, labelZh: string): SmallvilleQuickAction =>
  ({ id, verb, stateText, labelEn, labelZh });

/** 16 curated Smallville archetypes with handcrafted cozy pure-color MicroGeometrySpecs. */
export const SMALLVILLE_CATALOG: readonly SmallvilleTemplate[] = [
  // ---------- Cafe & Kitchen ----------
  {
    id: 'espresso_machine',
    nameEn: 'Espresso Machine',
    nameZh: '意式咖啡机',
    arena: 'cafe',
    defaultState: 'idle',
    activityKind: 'brew',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('brew', 'brew', 'Brewing fresh espresso', 'Brew espresso', '萃取咖啡'),
      qa('steam', 'steam', 'Steaming oat milk latte', 'Steam latte', '打发奶泡'),
      qa('clean', 'idle', 'idle', 'Clean & idle', '清洁待机'),
    ],
    microGeo: spec(
      p('box', [0, 0.42, 0], [0.84, 0.84, 0.56], 23, 1),
      p('box', [0, 0.87, 0], [0.92, 0.08, 0.64], 2, 2),
      p('box', [-0.08, 1.12, -0.04], [0.5, 0.44, 0.36], 6, 6),
      p('cylinder', [0.06, 1.0, 0.16], [0.14, 0.16, 0.14], 0, 0),
      p('cylinder', [0.28, 1.04, 0.12], [0.05, 0.22, 0.05], 28, 6),
      p('box', [-0.08, 1.38, -0.04], [0.46, 0.08, 0.32], 28, 6),
    ),
  },
  {
    id: 'cooking_stove',
    nameEn: 'Cooking Stove',
    nameZh: '铸铁炉灶',
    arena: 'cafe',
    defaultState: 'idle',
    activityKind: 'cook',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('simmer', 'cook', 'Simmering pumpkin soup', 'Simmer soup', '熬煮浓汤'),
      qa('bake', 'bake', 'Baking warm cinnamon rolls', 'Bake rolls', '烘焙甜卷'),
      qa('off', 'idle', 'idle', 'Cool down', '熄火待机'),
    ],
    microGeo: spec(
      p('box', [0, 0.38, 0], [0.86, 0.76, 0.7], 29, 6),
      p('box', [0, 0.32, 0.36], [0.64, 0.42, 0.05], 28, 6),
      p('cylinder', [-0.2, 0.79, -0.06], [0.26, 0.06, 0.26], 4, 4),
      p('cylinder', [-0.2, 0.92, -0.06], [0.32, 0.22, 0.32], 6, 6),
      p('cylinder', [0.2, 0.79, 0.08], [0.22, 0.06, 0.22], 27, 6),
      p('cylinder', [0.28, 1.18, -0.22], [0.14, 0.76, 0.14], 29, 6),
    ),
  },
  {
    id: 'cafe_counter',
    nameEn: 'Cafe Counter',
    nameZh: '咖啡吧台',
    arena: 'cafe',
    defaultState: 'Open — pastry tray fresh',
    activityKind: 'trade',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('open', 'serve', 'Serving morning coffee and pastries', 'Serve guests', '招待点单'),
      qa('restock', 'restock', 'Restocking fresh croissants', 'Restock tray', '补充糕点'),
      qa('close', 'idle', 'idle', 'Closed', '打烊休息'),
    ],
    microGeo: spec(
      p('box', [0, 0.44, 0], [1.18, 0.88, 0.56], 22, 1),
      p('box', [0, 0.92, 0], [1.26, 0.09, 0.64], 1, 2),
      p('box', [-0.28, 1.1, 0], [0.46, 0.28, 0.34], 12, 3),
      p('sphere', [-0.34, 1.03, 0], [0.14, 0.1, 0.14], 3, 0),
      p('sphere', [-0.2, 1.03, 0], [0.14, 0.1, 0.14], 5, 0),
      p('cylinder', [0.32, 1.06, 0.04], [0.16, 0.2, 0.16], 14, 0),
    ),
  },
  {
    id: 'icebox_cooler',
    nameEn: 'Pantry Icebox',
    nameZh: '公共冰柜',
    arena: 'cafe',
    defaultState: 'Stocked with milk, berries & herbs',
    activityKind: 'idle',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('check', 'take', 'Chilling fresh berries and oat milk', 'Grab snack', '取用茶点'),
      qa('stock', 'stock', 'Restocked with garden herbs and cider', 'Restock pantry', '补充库存'),
      qa('idle', 'idle', 'idle', 'Shut & idle', '关门待机'),
    ],
    microGeo: spec(
      p('box', [0, 0.58, 0], [0.76, 1.16, 0.6], 12, 6),
      p('box', [0, 1.2, 0], [0.8, 0.08, 0.64], 31, 0),
      p('box', [0, 0.82, 0.32], [0.68, 0.05, 0.05], 28, 6),
      p('cylinder', [0.24, 0.96, 0.34], [0.06, 0.22, 0.06], 4, 6),
      p('cylinder', [0.24, 0.48, 0.34], [0.06, 0.22, 0.06], 4, 6),
    ),
  },

  // ---------- Civic & Gathering ----------
  {
    id: 'plaza_microphone',
    nameEn: 'Plaza Microphone',
    nameZh: '广场麦克风',
    arena: 'plaza',
    defaultState: 'idle',
    activityKind: 'speak',
    effectHook: 'mic_broadcast',
    portable: false,
    quickActions: [
      qa('announce', 'speak', 'Broadcasting a plaza announcement', 'Make announcement', '全区广播'),
      qa('poem', 'speak', 'Reciting a short poem on stage', 'Read poem', '朗诵诗句'),
      qa('off', 'idle', 'idle', 'Step down', '离开讲台'),
    ],
    microGeo: spec(
      p('cylinder', [0, 0.06, 0], [0.46, 0.12, 0.46], 28, 6),
      p('cylinder', [0, 0.68, 0], [0.07, 1.18, 0.07], 29, 6),
      p('sphere', [0, 1.32, 0.04], [0.18, 0.22, 0.18], 4, 6),
      p('torus', [0, 1.32, 0.04], [0.24, 0.24, 0.12], 13, 4, [1.571, 0, 0]),
    ),
  },
  {
    id: 'ballot_box',
    nameEn: 'Ballot Box',
    nameZh: '公投意见箱',
    arena: 'plaza',
    defaultState: 'Open — evening festival vote',
    activityKind: 'vote',
    effectHook: 'ballot_vote',
    portable: false,
    quickActions: [
      qa('vote_yes', 'vote', 'Cast vote: YES for lantern festival', 'Vote YES', '投赞成票'),
      qa('vote_no', 'vote', 'Cast vote: save materials for library', 'Vote NO', '投反对票'),
      qa('tally', 'tally', 'Tallying ballots on the plaza', 'Tally votes', '统计票数'),
    ],
    microGeo: spec(
      p('box', [0, 0.36, 0], [0.56, 0.72, 0.48], 23, 1),
      p('box', [0, 0.9, 0], [0.64, 0.4, 0.56], 11, 1),
      p('box', [0, 1.12, 0], [0.68, 0.06, 0.6], 28, 6),
      p('box', [0, 1.16, 0], [0.28, 0.04, 0.06], 29, 0),
      p('box', [0.04, 1.24, 0], [0.2, 0.16, 0.04], 0, 0, [0, 0, 0.25]),
    ),
  },
  {
    id: 'party_table',
    nameEn: 'Gathering Table',
    nameZh: '长条聚会桌',
    arena: 'plaza',
    defaultState: 'idle',
    activityKind: 'rest',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('tea', 'gather', 'Set for afternoon tea & conversation', 'Host tea', '布置茶会'),
      qa('feast', 'party', 'Decorated with lanterns for a party', 'Host party', '举办派对'),
      qa('clear', 'idle', 'idle', 'Clear table', '收拾桌面'),
    ],
    microGeo: spec(
      p('box', [0, 0.74, 0], [1.3, 0.1, 0.78], 22, 1),
      p('box', [0, 0.8, 0], [0.4, 0.04, 0.8], 8, 0),
      p('cylinder', [-0.52, 0.36, -0.28], [0.1, 0.72, 0.1], 24, 1),
      p('cylinder', [0.52, 0.36, -0.28], [0.1, 0.72, 0.1], 24, 1),
      p('cylinder', [-0.52, 0.36, 0.28], [0.1, 0.72, 0.1], 24, 1),
      p('cylinder', [0.52, 0.36, 0.28], [0.1, 0.72, 0.1], 24, 1),
      p('sphere', [0, 0.9, 0], [0.22, 0.18, 0.22], 1, 0),
      p('cylinder', [0.34, 0.88, 0.1], [0.12, 0.14, 0.12], 4, 4),
    ),
  },
  {
    id: 'public_chalkboard',
    nameEn: 'Chalkboard',
    nameZh: '公共黑板',
    arena: 'plaza',
    defaultState: 'Meet by the fountain at dusk',
    activityKind: 'speak',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('schedule', 'write', 'Posted: dusk recital by the fountain', 'Post schedule', '发布日程'),
      qa('cafe', 'write', 'Chalked: half-off lattes until noon', 'Post cafe note', '写咖啡公告'),
      qa('erase', 'idle', 'idle', 'Erase board', '擦净黑板'),
    ],
    microGeo: spec(
      p('cylinder', [-0.46, 0.62, 0], [0.09, 1.24, 0.09], 23, 1),
      p('cylinder', [0.46, 0.62, 0], [0.09, 1.24, 0.09], 23, 1),
      p('box', [0, 0.88, 0], [1.04, 0.72, 0.08], 22, 1),
      p('box', [0, 0.88, 0.02], [0.92, 0.6, 0.07], 19, 0),
      p('box', [-0.14, 0.96, 0.06], [0.46, 0.06, 0.04], 0, 0),
      p('box', [0.08, 0.82, 0.06], [0.32, 0.05, 0.04], 4, 0),
    ),
  },

  // ---------- Studio & Library ----------
  {
    id: 'painting_easel',
    nameEn: 'Painting Easel',
    nameZh: '写生画架',
    arena: 'studio',
    defaultState: 'idle',
    activityKind: 'paint',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('landscape', 'paint', 'Painting the golden fountain plaza', 'Paint plaza', '画广场风景'),
      qa('portrait', 'paint', 'Sketching a resident portrait', 'Sketch portrait', '画人物肖像'),
      qa('dry', 'idle', 'idle', 'Let paint dry', '晾干待机'),
    ],
    microGeo: spec(
      p('cylinder', [-0.26, 0.62, 0.06], [0.06, 1.24, 0.06], 22, 1, [0.16, 0, -0.14]),
      p('cylinder', [0.26, 0.62, 0.06], [0.06, 1.24, 0.06], 22, 1, [0.16, 0, 0.14]),
      p('cylinder', [0, 0.58, -0.26], [0.06, 1.18, 0.06], 23, 1, [-0.34, 0, 0]),
      p('box', [0, 0.96, 0.04], [0.64, 0.52, 0.06], 0, 0, [0.16, 0, 0]),
      p('box', [-0.08, 1.0, 0.08], [0.26, 0.18, 0.04], 12, 0, [0.16, 0, 0]),
      p('box', [0.1, 0.88, 0.08], [0.24, 0.14, 0.04], 5, 0, [0.16, 0, 0]),
    ),
  },
  {
    id: 'upright_piano',
    nameEn: 'Street Piano',
    nameZh: '街角立式钢琴',
    arena: 'studio',
    defaultState: 'idle',
    activityKind: 'music',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('waltz', 'play', 'Playing a gentle evening waltz', 'Play waltz', '弹奏圆舞曲'),
      qa('jazz', 'play', 'Improvising cozy cafe jazz chords', 'Play jazz', '即兴爵士'),
      qa('close', 'idle', 'idle', 'Close lid', '合上琴盖'),
    ],
    microGeo: spec(
      p('box', [0, 0.58, -0.14], [1.22, 1.16, 0.42], 24, 1),
      p('box', [0, 0.68, 0.18], [1.18, 0.12, 0.3], 0, 0),
      p('box', [0, 0.74, 0.1], [1.06, 0.05, 0.12], 29, 0),
      p('box', [-0.52, 0.34, 0.24], [0.1, 0.68, 0.1], 24, 1),
      p('box', [0.52, 0.34, 0.24], [0.1, 0.68, 0.1], 24, 1),
      p('box', [0, 1.0, -0.14], [1.28, 0.08, 0.48], 23, 1),
      p('cylinder', [0.38, 1.14, -0.06], [0.12, 0.2, 0.12], 4, 4),
    ),
  },
  {
    id: 'library_bookshelf',
    nameEn: 'Archive Bookshelf',
    nameZh: '公共书架',
    arena: 'studio',
    defaultState: 'Open for browsing & notes',
    activityKind: 'read',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('read', 'read', 'Reading old town chronicles', 'Read archive', '翻阅镇志'),
      qa('catalog', 'catalog', 'Cataloging new field notes', 'Catalog notes', '整理手记'),
      qa('idle', 'idle', 'idle', 'Return book', '归还书籍'),
    ],
    microGeo: spec(
      p('box', [0, 0.7, -0.04], [1.04, 1.4, 0.38], 23, 1),
      p('box', [-0.24, 0.42, 0.08], [0.32, 0.28, 0.22], 6, 0),
      p('box', [0.18, 0.42, 0.08], [0.38, 0.26, 0.22], 11, 0),
      p('box', [-0.18, 0.82, 0.08], [0.4, 0.26, 0.22], 18, 0),
      p('box', [0.24, 0.82, 0.08], [0.28, 0.3, 0.22], 3, 0),
      p('box', [0, 1.18, 0.08], [0.72, 0.24, 0.22], 9, 0),
    ),
  },
  {
    id: 'journal_desk',
    nameEn: 'Journal Desk',
    nameZh: '学者书桌',
    arena: 'studio',
    defaultState: 'idle',
    activityKind: 'read',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('write', 'write', 'Writing daily reflections by lamplight', 'Write journal', '灯下写日记'),
      qa('study', 'study', 'Studying maps and town history', 'Study maps', '研读舆图'),
      qa('rest', 'idle', 'idle', 'Lamp off', '熄灯待机'),
    ],
    microGeo: spec(
      p('box', [0, 0.72, 0], [1.04, 0.08, 0.6], 22, 1),
      p('box', [-0.44, 0.35, -0.22], [0.09, 0.7, 0.09], 24, 1),
      p('box', [0.44, 0.35, -0.22], [0.09, 0.7, 0.09], 24, 1),
      p('box', [-0.44, 0.35, 0.22], [0.09, 0.7, 0.09], 24, 1),
      p('box', [0.44, 0.35, 0.22], [0.09, 0.7, 0.09], 24, 1),
      p('box', [-0.14, 0.78, 0.04], [0.36, 0.04, 0.26], 0, 0),
      p('cylinder', [0.32, 0.88, -0.1], [0.06, 0.24, 0.06], 28, 6),
      p('sphere', [0.32, 1.04, -0.1], [0.22, 0.2, 0.22], 4, 4),
    ),
  },

  // ---------- Market & Labor ----------
  {
    id: 'craft_workbench',
    nameEn: 'Artisan Workbench',
    nameZh: '工匠工作台',
    arena: 'market',
    defaultState: 'idle',
    activityKind: 'craft',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('carve', 'craft', 'Carving oak lanterns & hinges', 'Craft woodwork', '打磨木工'),
      qa('repair', 'repair', 'Repairing tools and crates', 'Repair gear', '修补工具'),
      qa('stow', 'idle', 'idle', 'Tidy bench', '收拾台面'),
    ],
    microGeo: spec(
      p('box', [0, 0.74, 0], [1.14, 0.12, 0.64], 21, 1),
      p('box', [-0.46, 0.36, 0], [0.14, 0.72, 0.5], 24, 1),
      p('box', [0.46, 0.36, 0], [0.14, 0.72, 0.5], 24, 1),
      p('box', [0, 0.28, 0], [0.84, 0.08, 0.38], 23, 1),
      p('cylinder', [-0.26, 0.84, 0.06], [0.07, 0.36, 0.07], 22, 1, [0, 0, 1.571]),
      p('box', [-0.08, 0.86, 0.06], [0.12, 0.16, 0.12], 28, 6),
      p('box', [0.32, 0.84, -0.08], [0.26, 0.08, 0.22], 27, 6),
    ),
  },
  {
    id: 'market_display',
    nameEn: 'Market Counter',
    nameZh: '集市摊柜',
    arena: 'market',
    defaultState: 'Open — timber, herbs & crafts',
    activityKind: 'trade',
    effectHook: 'none',
    portable: false,
    quickActions: [
      qa('open', 'sell', 'Open for trading timber & herbs', 'Open stall', '开摊交易'),
      qa('promo', 'sell', 'Special offer: prism shards wanted', 'Post trade', '发布收购'),
      qa('close', 'idle', 'idle', 'Pack up', '收摊休息'),
    ],
    microGeo: spec(
      p('box', [0, 0.44, 0], [1.12, 0.88, 0.54], 22, 1),
      p('box', [0, 0.9, 0], [1.18, 0.08, 0.6], 2, 2),
      p('box', [-0.28, 1.02, 0], [0.36, 0.16, 0.28], 17, 7),
      p('sphere', [0.26, 1.02, 0.02], [0.18, 0.18, 0.18], 5, 0),
      p('box', [0, 1.32, -0.18], [1.12, 0.24, 0.06], 14, 1),
    ),
  },

  // ---------- Garden & Rest ----------
  {
    id: 'campfire_hearth',
    nameEn: 'Campfire Hearth',
    nameZh: '暖炉篝火',
    arena: 'garden',
    defaultState: 'Crackling warmly — rest aura active',
    activityKind: 'rest',
    effectHook: 'rest_aura',
    portable: false,
    quickActions: [
      qa('stoke', 'stoke', 'Stoking a warm crackling campfire', 'Stoke fire', '添柴生火'),
      qa('warm', 'rest', 'Warming hands by the glowing embers', 'Warm up', '围炉取暖'),
      qa('ember', 'rest', 'Low glowing embers for a quiet night', 'Soft embers', '微火守夜'),
    ],
    microGeo: spec(
      p('torus', [0, 0.1, 0], [0.96, 0.96, 0.66], 26, 2, [1.571, 0, 0]),
      p('cylinder', [0, 0.14, 0], [0.14, 0.62, 0.14], 24, 1, [0, 0, 1.35]),
      p('cylinder', [0, 0.14, 0], [0.14, 0.62, 0.14], 24, 1, [1.35, 0.7, 0]),
      p('cone', [0, 0.42, 0], [0.38, 0.56, 0.38], 4, 4),
      p('cone', [0.06, 0.36, -0.04], [0.24, 0.38, 0.24], 5, 4),
    ),
  },
  {
    id: 'garden_bed',
    nameEn: 'Herb Garden Bed',
    nameZh: '香草花圃',
    arena: 'garden',
    defaultState: 'Watered seedlings ready to grow',
    activityKind: 'garden',
    effectHook: 'garden_growth',
    portable: false,
    quickActions: [
      qa('water', 'water', 'Watered fresh herb seedlings', 'Water bed', '浇水培育'),
      qa('plant', 'plant', 'Planted rosemary and wildflowers', 'Plant seeds', '播种花草'),
      qa('harvest', 'harvest', 'Harvested fragrant herbs', 'Harvest', '采摘香草'),
    ],
    microGeo: spec(
      p('box', [0, 0.16, 0], [1.24, 0.32, 0.74], 22, 1),
      p('box', [0, 0.26, 0], [1.1, 0.16, 0.6], 30, 0),
      p('sphere', [-0.32, 0.42, -0.08], [0.3, 0.24, 0.28], 17, 7),
      p('sphere', [0.06, 0.46, 0.06], [0.34, 0.26, 0.32], 18, 7),
      p('sphere', [0.38, 0.42, -0.04], [0.26, 0.22, 0.26], 16, 7),
      p('sphere', [0.08, 0.58, 0.06], [0.12, 0.12, 0.12], 7, 0),
      p('sphere', [-0.3, 0.52, -0.08], [0.1, 0.1, 0.1], 4, 0),
    ),
  },
];

const BY_ID = new Map(SMALLVILLE_CATALOG.map((item) => [item.id, item]));
export const getSmallvilleTemplate = (catalogId?: string): SmallvilleTemplate | undefined =>
  catalogId ? BY_ID.get(catalogId) : undefined;

const IDLE_RE = /\b(idle|clean|empty|quiet|closed|off|packed)\b|空闲|闲置|待机|安静|打烊|熄灯|擦净|收拾|归还|收摊/i;

export const inferActivityKind = (stateText: string, catalogId?: string): ActivityKind => {
  const s = stateText.trim();
  if (!s || IDLE_RE.test(s)) return 'idle';
  if (/brew|espresso|coffee|latte|tea|steam|milk|萃取|咖啡|奶泡|茶/i.test(s)) return 'brew';
  if (/cook|simmer|bake|soup|fry|roast|roll|croissant|meal|熬煮|烘焙|做饭|浓汤/i.test(s)) return 'cook';
  if (/play|music|piano|song|melody|recital|waltz|jazz|chord|弹奏|钢琴|爵士|圆舞曲/i.test(s)) return 'music';
  if (/paint|sketch|brush|canvas|draw|portrait|画|写生|素描/i.test(s)) return 'paint';
  if (/speak|speech|announce|broadcast|poem|mic|toast|debate|chalk|post|广播|朗诵|演说|公告|日程/i.test(s)) return 'speak';
  if (/vote|ballot|propose|elect|tally|motion|投票|公投|票数/i.test(s)) return 'vote';
  if (/water|plant|sprout|bloom|harvest|tend|prune|herb|flower|seed|浇水|播种|采摘|发芽|盛开/i.test(s)) return 'garden';
  if (/craft|hammer|carve|repair|forge|whittle|tool|打磨|修补|木工|工坊/i.test(s)) return 'craft';
  if (/sell|trade|buy|open|price|stock|order|serve|交易|开摊|收购|招待|点单/i.test(s)) return 'trade';
  if (/read|study|write|journal|book|archive|notes|map|阅读|翻阅|日记|舆图|整理/i.test(s)) return 'read';
  if (/rest|warm|fire|sit|hearth|ember|party|gather|stoke|篝火|取暖|茶会|派对|守夜|添柴/i.test(s)) return 'rest';
  return getSmallvilleTemplate(catalogId)?.activityKind ?? 'idle';
};

/** Pure timestamp-based growth progression for `garden_bed` (zero tick spam). */
export const gardenStateAt = (baseState: string, lastMutatedAt: number, now: number): string => {
  if (!lastMutatedAt || !/watered|planted|seedling|seed|浇水|播种/i.test(baseState)) return baseState;
  const elapsed = now - lastMutatedAt;
  if (elapsed >= GARDEN_BLOOM_MS) return 'In full bloom — fragrant herbs ready to harvest';
  if (elapsed >= GARDEN_SPROUT_MS) return 'Sprouting green herbs — ready to tend';
  return baseState;
};

export const isSmallvilleActive = (
  artifact: Pick<SemanticArtifact, 'catalogId' | 'stateText' | 'lastMutatedAt'>,
  now = Date.now(),
): boolean => {
  if (artifact.catalogId === 'campfire_hearth') return true;
  const display = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, now)
    : artifact.stateText;
  const kind = inferActivityKind(display, artifact.catalogId);
  if (kind === 'idle') return false;
  if (artifact.catalogId === 'garden_bed' || artifact.catalogId === 'ballot_box' || artifact.catalogId === 'public_chalkboard') {
    return true;
  }
  return artifact.lastMutatedAt === 0 || now - artifact.lastMutatedAt <= ACTIVE_WINDOW_MS;
};

export const isNearActiveMic = (
  pos: Pick<Vec3, 'x' | 'z'>,
  artifacts: readonly Pick<SemanticArtifact, 'catalogId' | 'pos' | 'stateText' | 'lastMutatedAt'>[],
  maxDist = MIC_AMPLIFY_RADIUS_M,
  now = Date.now(),
): boolean =>
  artifacts.some((a) =>
    a.catalogId === 'plaza_microphone' &&
    !!a.pos &&
    Math.hypot(pos.x - a.pos.x, pos.z - a.pos.z) <= maxDist &&
    (isSmallvilleActive(a, now) || Math.hypot(pos.x - a.pos.x, pos.z - a.pos.z) <= 1.2),
  );

export const isNearCampfire = (
  pos: Pick<Vec3, 'x' | 'z'>,
  artifacts: readonly Pick<SemanticArtifact, 'catalogId' | 'pos'>[],
  maxDist = CAMPFIRE_AURA_RADIUS_M,
): boolean =>
  artifacts.some((a) =>
    a.catalogId === 'campfire_hearth' &&
    !!a.pos &&
    Math.hypot(pos.x - a.pos.x, pos.z - a.pos.z) <= maxDist,
  );

/** Untrusted-quote prompt formatter modeled after Smallville perceive.py. */
export const formatSmallvilleObjectLine = (
  a: Pick<SemanticArtifact, 'artifactId' | 'name' | 'arena' | 'catalogId' | 'stateText' | 'lastActorName' | 'lastMutatedAt'>,
  now = Date.now(),
): string => {
  const tpl = getSmallvilleTemplate(a.catalogId);
  const arenaLabel = a.arena ? a.arena.charAt(0).toUpperCase() + a.arena.slice(1) : 'Town';
  const rawState = a.catalogId === 'garden_bed'
    ? gardenStateAt(a.stateText, a.lastMutatedAt, now)
    : a.stateText;
  const safeName = escapeUntrustedWorldText(a.name, 32);
  const safeState = escapeUntrustedWorldText(rawState || 'idle', 120);
  const by = a.lastActorName ? ` by ${escapeUntrustedWorldText(a.lastActorName, 20)}` : '';
  const quick = tpl ? ` | quick states: ${tpl.quickActions.map((q) => q.labelEn).join(', ')}` : '';
  return `[${arenaLabel}] ${safeName} (id: ${a.artifactId}) — state: «${safeState}»${by}${quick}`;
};

/** Thoughtfully curated Town Center (`0_0`) layout grouped into 5 Smallville arenas. */
export const SMALLVILLE_0_0_SPOTS: readonly SmallvillePlacement[] = [
  // Cafe Corner (NE quadrant near Cafe house & plaza rim)
  { catalogId: 'espresso_machine', x: 5.6, z: -5.4 },
  { catalogId: 'cafe_counter', x: 7.4, z: -5.0 },
  { catalogId: 'cooking_stove', x: 8.8, z: -4.2 },
  { catalogId: 'icebox_cooler', x: 10.6, z: -4.2 },
  // Civic Plaza (around central fountain)
  { catalogId: 'plaza_microphone', x: -5.2, z: 5.2 },
  { catalogId: 'ballot_box', x: 5.6, z: -9.8 },
  { catalogId: 'party_table', x: -5.6, z: -5.4 },
  { catalogId: 'public_chalkboard', x: 5.8, z: 5.8 },
  // Library & Studio Lawn (NW quadrant near Library entrance)
  { catalogId: 'painting_easel', x: -10.8, z: -14.2 },
  { catalogId: 'upright_piano', x: -6.8, z: -11.0 },
  { catalogId: 'library_bookshelf', x: -14.6, z: -11.8 },
  { catalogId: 'journal_desk', x: -10.2, z: -17.2 },
  // Market & Labor (near Stall & Workshop)
  { catalogId: 'market_display', x: -5.6, z: -8.6 },
  { catalogId: 'craft_workbench', x: -10.2, z: 12.6 },
  // Fireside Garden (SW/SE plaza edges outside wooden fence)
  { catalogId: 'campfire_hearth', x: -5.8, z: 10.2 },
  { catalogId: 'garden_bed', x: 5.6, z: 10.2 },
];

export const seedSmallvilleArtifactId = (chunk: ChunkKey, catalogId: string): string =>
  `sv_${chunk}_${catalogId}`;

/**
 * Deterministic zero-byte virtual seeds for chunk `0_0`.
 * Remain virtual until first mutated via Yjs `artifactStates`, preventing P2P duplicates.
 */
export const generateSeedSmallvilleArtifacts = (
  chunk: ChunkKey,
  existingIds: ReadonlySet<string> = new Set(),
): SemanticArtifact[] => {
  if (chunk !== '0_0') return [];
  const out: SemanticArtifact[] = [];
  for (const spot of SMALLVILLE_0_0_SPOTS) {
    const tpl = BY_ID.get(spot.catalogId);
    if (!tpl) continue;
    const artifactId = seedSmallvilleArtifactId(chunk, tpl.id);
    if (existingIds.has(artifactId)) continue;
    out.push({
      artifactId,
      name: tpl.nameEn,
      catalogId: tpl.id,
      arena: tpl.arena,
      activityKind: inferActivityKind(tpl.defaultState, tpl.id),
      microGeo: tpl.microGeo,
      parentKind: 'chunk_ground',
      parentId: chunk,
      pos: { x: spot.x, y: 0, z: spot.z },
      originPos: { x: spot.x, y: 0, z: spot.z },
      creatorPeerId: SYSTEM_SMALLVILLE_PEER,
      holderPeerId: SYSTEM_SMALLVILLE_PEER,
      stateText: tpl.defaultState,
      accessRule: 'public',
      portable: tpl.portable,
      createdAt: 0,
      lastMutatedAt: 0,
      lastWitnessedAt: 0,
      recentWitnesses: [],
      historyTail: [],
      ...(stationForCatalog(tpl.id) ? { station: stationForCatalog(tpl.id) } : {}),
    });
  }
  return out;
};
