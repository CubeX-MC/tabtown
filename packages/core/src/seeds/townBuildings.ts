import { chunkCenter, parseChunkKey, SYSTEM_PEER, TOWN_SEED } from '../protocol/world.js';
import type { ArtifactAccessRule, SemanticArtifact } from '../protocol/v2_1.js';
import type { ChunkKey } from '../adapters/index.js';
import { layoutOf, type LayoutItem } from './layout.js';
import { choose, hashSeed, mulberry32 } from './random.js';
import { BoundedLruCache, MAX_CHUNK_CACHE_ENTRIES } from './boundedCache.js';

/**
 * 建筑语义与程序化外观注册表（100% 原创实现）：
 * - 为每个区块（中心小镇 + 所有荒野区块）确定性地生成具名建筑角色、材质、屋顶色、雨棚/旗帜/老虎窗；
 * - 将建筑直接绑定到通用 `SemanticArtifact` 槽位（`parentKind: 'prop'`），
 *   使得“图书馆借阅簿 / 咖啡馆菜单 / 工坊锻造台 / 镇公所议事簿 / 诊所记录 / 住宅信箱”等全部复用单一原语，
 *   AI 与人类可在 2D 掀顶透视或 Inspector 中直接查看与改写状态。
 */

export type BuildingRole =
  | 'hall'
  | 'library'
  | 'market'
  | 'cafe'
  | 'canteen'
  | 'workshop'
  | 'clinic'
  | 'house';

export type WallStyle = 'stucco' | 'brick' | 'timber' | 'stone';

export interface BuildingArtifactSpec {
  slot: string;
  name: string;
  initialState: string;
  accessRule: ArtifactAccessRule;
  /** 相对于建筑中心 (sx, sy) 的室内像素偏移 */
  ox: number;
  oy: number;
}

export interface BuildingMeta {
  id: string;
  chunk: ChunkKey;
  role: BuildingRole;
  name: string;
  /** 与 layout.items 中的建筑索引对应 */
  itemIndex: number;
  x: number;
  z: number;
  w: number;
  d: number;
  wallStyle: WallStyle;
  wallColor: string;
  roofColor: string;
  awningColor?: string;
  hasFlag?: boolean;
  hasDormers?: boolean;
  hasChimney?: boolean;
  artifacts: BuildingArtifactSpec[];
}

export interface DistrictLabel {
  name: string;
  x: number;
  z: number;
}

/** Maps a Chinese source string to display text; the browser passes its i18n `t`. */
export type Translate = (key: string, ...args: readonly unknown[]) => string;

/** Canonical Chinese source text, used wherever no UI locale exists (daemon, MCP). */
export const sourceText: Translate = (key, ...args) =>
  key.replace(/\{(\d)\}/g, (whole, i: string) => (Number(i) < args.length ? String(args[Number(i)]) : whole));

const ROLE_ROOF_COLORS: Record<BuildingRole, readonly string[]> = {
  hall: ['#4d6278', '#3f5369'],
  library: ['#4c694d', '#496378'],
  market: ['#b25f3d', '#a65436'],
  cafe: ['#8a4f6d', '#9e5c6b'],
  canteen: ['#9c4a3c', '#a8513f'],
  workshop: ['#69594b', '#5d534a'],
  clinic: ['#7b8c9c', '#6a7f91'],
  house: ['#a64f3e', '#56704b', '#4d657d', '#6e5275', '#9c713c', '#6b5748'],
};

const ROLE_WALL_STYLES: Record<BuildingRole, readonly WallStyle[]> = {
  hall: ['stone'],
  library: ['stone', 'timber'],
  market: ['timber', 'brick'],
  cafe: ['stucco'],
  canteen: ['brick'],
  workshop: ['timber'],
  clinic: ['stucco'],
  house: ['stucco', 'brick', 'timber', 'stone'],
};

const ROLE_WALL_COLORS: Record<WallStyle, readonly string[]> = {
  stucco: ['#e5dac4', '#dfd2ba', '#d8cab4'],
  brick: ['#b56e57', '#a86552', '#c27b61'],
  timber: ['#b89167', '#a88159', '#9c7550'],
  stone: ['#bdb6aa', '#b0a99d', '#c7c1b6'],
};

const roleName = (t: Translate, role: BuildingRole, houseIdx: number): string => {
  switch (role) {
    case 'hall': return t('议事厅');
    case 'library': return t('图书馆');
    case 'market': return t('独立市集');
    case 'cafe': return t('花房咖啡馆');
    case 'canteen': return t('公共食堂');
    case 'workshop': return t('工坊');
    case 'clinic': return t('诊所');
    case 'house': return t('{0}号住宅', houseIdx);
  }
};

const artifactsForRole = (t: Translate, role: BuildingRole): BuildingArtifactSpec[] => {
  switch (role) {
    case 'library':
      return [
        { slot: 'ledger', name: t('借阅名录'), initialState: t('书架整齐，暂无外借记录'), accessRule: 'public', ox: -18, oy: -12 },
        { slot: 'notes', name: t('共读手记'), initialState: t('欢迎留下今日读书批注'), accessRule: 'public', ox: 18, oy: -12 },
      ];
    case 'hall':
      return [
        { slot: 'charter', name: t('镇政议事簿'), initialState: t('今日议题：广场维护与公共互助'), accessRule: 'public', ox: 0, oy: -10 },
      ];
    case 'cafe':
      return [
        { slot: 'menu', name: t('手冲菜单'), initialState: t('今日特调：桂花拿铁与肉桂卷'), accessRule: 'public', ox: -14, oy: -10 },
        { slot: 'bell', name: t('吧台留言签'), initialState: t('窗边还有空位，欢迎小坐'), accessRule: 'public', ox: 16, oy: -10 },
      ];
    case 'market':
      return [
        { slot: 'stall', name: t('摊位货单'), initialState: t('待售：木板、石砖与草药茶'), accessRule: 'public', ox: 0, oy: -10 },
      ];
    case 'canteen':
      return [
        { slot: 'soup', name: t('今日菜单'), initialState: t('南瓜浓汤与烤面包已出炉'), accessRule: 'public', ox: 0, oy: -10 },
      ];
    case 'workshop':
      return [
        { slot: 'bench', name: t('工作台'), initialState: t('工具摆放整齐，等待开工'), accessRule: 'public', ox: -10, oy: -10 },
      ];
    case 'clinic':
      return [
        { slot: 'log', name: t('值班簿'), initialState: t('药柜充足，暂无人问诊'), accessRule: 'public', ox: 0, oy: -10 },
      ];
    case 'house':
      return [
        { slot: 'mailbox', name: t('门牌信箱'), initialState: t('信箱里暂时没有新信件'), accessRule: 'public', ox: 0, oy: -8 },
      ];
  }
};

const TOWN_ROLES: readonly BuildingRole[] = ['cafe', 'market', 'workshop', 'canteen', 'hall'];
const OUTER_ROLES: readonly BuildingRole[] = ['hall', 'market', 'cafe', 'workshop', 'canteen', 'clinic', 'house', 'house', 'house'];

const buildMetaForItem = (
  t: Translate,
  chunk: ChunkKey,
  item: LayoutItem,
  itemIndex: number,
  role: BuildingRole,
  houseIdx: number,
  rng: () => number,
): BuildingMeta => {
  const id = `${chunk}:b${itemIndex}:${role}`;
  const wallStyle = choose(rng, ROLE_WALL_STYLES[role]);
  const wallColor = choose(rng, ROLE_WALL_COLORS[wallStyle]);
  const roofColor = choose(rng, ROLE_ROOF_COLORS[role]);
  const awningColor = role === 'cafe' ? '#4a7a5c' : role === 'market' ? '#b8503c' : role === 'canteen' ? '#7a5846' : undefined;
  return {
    id,
    chunk,
    role,
    name: roleName(t, role, houseIdx),
    itemIndex,
    x: item.x,
    z: item.z,
    w: item.size[0],
    d: item.size[2],
    wallStyle,
    wallColor,
    roofColor,
    ...(awningColor ? { awningColor } : {}),
    hasFlag: role === 'hall',
    hasDormers: role === 'house' ? rng() > 0.45 : role === 'cafe' || role === 'clinic',
    hasChimney: role === 'house' || role === 'canteen' || role === 'workshop',
    artifacts: artifactsForRole(t, role),
  };
};

/** 建筑注册表按语言各建一份；artifactId 与语言无关，两端一致。 */
export const createBuildingRegistry = (t: Translate = sourceText) => {
  const metaCache = new BoundedLruCache<ChunkKey, BuildingMeta[]>(MAX_CHUNK_CACHE_ENTRIES);

  /** 返回某区块内所有具名建筑及其外观与语义物件绑定（确定性缓存） */
  const buildingsOfChunk = (chunk: ChunkKey): BuildingMeta[] => {
    const cached = metaCache.get(chunk);
    if (cached) return cached;
    const [cx, cz] = parseChunkKey(chunk);
    const rng = mulberry32(hashSeed(TOWN_SEED, cx, cz, 909));
    const layout = layoutOf(chunk);
    const isTown = chunk === '0_0';
    let houseIdx = 1;
    let townSlot = 0;
    const list: BuildingMeta[] = [];

    layout.items.forEach((item, itemIndex) => {
      if (item.kind !== 'house' && item.kind !== 'library') return;
      let role: BuildingRole;
      if (item.kind === 'library') role = 'library';
      else if (isTown) role = TOWN_ROLES[townSlot++] ?? 'house';
      else role = choose(rng, OUTER_ROLES);
      list.push(buildMetaForItem(t, chunk, item, itemIndex, role, role === 'house' ? houseIdx++ : 0, rng));
    });

    metaCache.set(chunk, list);
    return list;
  };

  /**
   * 为某个区块派生“建筑绑定语义物件”的默认状态（不写入 CRDT，零膨胀；
   * 任一玩家或 AI 改写时才落盘为真实签名 `SemanticArtifact` 记录）。
   */
  const seedBuildingArtifacts = (chunk: ChunkKey, existingIds: ReadonlySet<string>): SemanticArtifact[] => {
    const center = chunkCenter(chunk);
    const out: SemanticArtifact[] = [];
    for (const b of buildingsOfChunk(chunk)) {
      for (const spec of b.artifacts) {
        const artifactId = `bld:${b.id}:${spec.slot}`;
        if (existingIds.has(artifactId)) continue;
        out.push({
          artifactId,
          name: spec.name,
          parentKind: 'prop',
          parentId: b.id,
          pos: { x: center.x + b.x, y: 0, z: center.z + b.z },
          creatorPeerId: SYSTEM_PEER,
          holderPeerId: SYSTEM_PEER,
          stateText: spec.initialState,
          accessRule: spec.accessRule,
          portable: false,
          createdAt: 0,
          lastMutatedAt: 0,
          lastWitnessedAt: Date.now(),
          recentWitnesses: [],
          historyTail: [],
        });
      }
    }
    return out;
  };

  return { buildingsOfChunk, seedBuildingArtifacts };
};

export type BuildingRegistry = ReturnType<typeof createBuildingRegistry>;
