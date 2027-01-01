import { getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import type { SemanticLandmark } from '../../packages/core/src/protocol/landmarks';
import { lang, t } from '../i18n';
import { seedDisplayName } from './seedCopy';

export interface LandmarkDirectoryRow {
  id: string;
  kind: string;
  source: SemanticLandmark['source'];
  canonicalName: string | null;
  aliasNames: string[];
  aliases: Array<{ by: string; name: string }>;
  status: SemanticLandmark['status'];
  isDestroyed: boolean;
  x: number;
  z: number;
  ruinX?: number;
  ruinZ?: number;
}

/** Pure browser directory projection: surfaces aliases and preserved destroyed tombstones. */
export const buildLandmarkDirectory = (
  landmarks: readonly SemanticLandmark[],
  opts: { includeDestroyed?: boolean } = {},
): LandmarkDirectoryRow[] => {
  const includeDestroyed = opts.includeDestroyed ?? true;
  const rows: LandmarkDirectoryRow[] = [];
  for (const lm of landmarks) {
    const isDestroyed = lm.status === 'destroyed';
    if (isDestroyed && !includeDestroyed) continue;
    const aliases = Object.entries(lm.aliases)
      .filter(([, name]) => typeof name === 'string' && name.trim().length > 0)
      .map(([by, name]) => ({ by, name }));
    rows.push({
      id: lm.id,
      kind: lm.kind,
      source: lm.source,
      canonicalName: lm.canonical_name,
      aliasNames: aliases.map((a) => a.name),
      aliases,
      status: lm.status,
      isDestroyed,
      x: Math.round(lm.pos.x * 10) / 10,
      z: Math.round(lm.pos.z * 10) / 10,
      ...(isDestroyed && lm.ruin_pos ? { ruinX: Math.round(lm.ruin_pos.x * 10) / 10, ruinZ: Math.round(lm.ruin_pos.z * 10) / 10 } : {}),
    });
  }
  return rows.sort((a, b) =>
    Number(a.isDestroyed) - Number(b.isDestroyed) ||
    Number(a.canonicalName === null) - Number(b.canonicalName === null) ||
    a.kind.localeCompare(b.kind) ||
    a.id.localeCompare(b.id));
};

// ---------- P3-2: map categories, localized kind names, grouping & projection ----------

export type LandmarkCategory = 'all' | 'buildings' | 'portals' | 'facilities' | 'nature' | 'other';
export type LandmarkCategoryId = Exclude<LandmarkCategory, 'all'>;

export const LANDMARK_CATEGORIES: readonly { id: LandmarkCategory; label: () => string }[] = [
  { id: 'all', label: () => t('全部') },
  { id: 'buildings', label: () => t('建筑') },
  { id: 'portals', label: () => t('传送门') },
  { id: 'facilities', label: () => t('设施') },
  { id: 'nature', label: () => t('自然奇观') },
  { id: 'other', label: () => t('其他') },
];

/** Category swatches shared by the map dots and legend. */
export const LANDMARK_CATEGORY_COLORS: Readonly<Record<LandmarkCategoryId, string>> = {
  buildings: '#c8553d',
  portals: '#35706f',
  facilities: '#a06a10',
  nature: '#4f8a5f',
  other: '#6d6257',
};

const BUILDING_KINDS = new Set(['library', 'cafe', 'market', 'workshop', 'canteen', 'town_hall', 'hall', 'house', 'cottage', 'clinic']);
const PORTAL_KINDS = new Set(['portal_arch', 'portal_gate', 'portal']);
const NATURE_KINDS = new Set(['pond', 'monolith', 'ruins', 'arch', 'ribs', 'windmill', 'elder', 'elder_tree', 'spire', 'pavilion', 'oasis', 'tree']);
const FACILITY_KINDS = new Set([
  'archive_desk', 'gramophone', 'lectern', 'bookshelf', 'library_bookshelf',
  'fountain', 'board', 'bell', 'notebox', 'stall', 'turing_stall',
  'lighthouse', 'knowledge_pavilion', 'sculpture', 'native_cradle',
  'workbench', 'craft_workbench', 'journal_desk', 'cafe_counter', 'icebox_cooler',
  'market_display', 'public_chalkboard', 'painting_easel', 'upright_piano', 'piano',
  'cooking_stove', 'espresso_machine', 'ballot_box', 'party_table', 'campfire_hearth', 'garden_bed', 'plaza_microphone',
]);

/** Maps a raw landmark kind to a category. Natural-sourced records always count as nature. */
export const landmarkCategoryOf = (row: Pick<LandmarkDirectoryRow, 'kind' | 'source'>): LandmarkCategoryId => {
  const kind = row.kind.trim().toLowerCase();
  if (PORTAL_KINDS.has(kind)) return 'portals';
  if (BUILDING_KINDS.has(kind)) return 'buildings';
  if (row.source === 'natural' || NATURE_KINDS.has(kind)) return 'nature';
  if (getSmallvilleTemplate(kind) || FACILITY_KINDS.has(kind)) return 'facilities';
  return 'other';
};

export const landmarkCategoryLabel = (category: LandmarkCategory): string => {
  const match = LANDMARK_CATEGORIES.find((c) => c.id === category);
  return match ? match.label() : t('其他');
};

/**
 * Human label for a landmark's internal type. Smallville catalog kinds use their
 * authored ZH/EN names; everything else maps to a `t()` key. Raw internal ids
 * such as `archive_desk` must never leak to player-visible copy.
 */
export const landmarkKindLabel = (kind: string): string => {
  const normalized = kind.trim().toLowerCase();
  const tpl = getSmallvilleTemplate(kind);
  if (tpl) return lang === 'en' ? tpl.nameEn : tpl.nameZh;
  const label = LANDMARK_KIND_KEYS[normalized];
  if (label) return label();
  return t('地标');
};

const LANDMARK_KIND_KEYS: Readonly<Record<string, () => string>> = {
  // buildings
  library: () => t('图书馆'),
  cafe: () => t('花房咖啡馆'),
  market: () => t('独立市集'),
  workshop: () => t('工坊'),
  canteen: () => t('公共食堂'),
  town_hall: () => t('议事厅'),
  hall: () => t('议事厅'),
  house: () => t('住宅'),
  cottage: () => t('小屋'),
  clinic: () => t('诊所'),
  // portals
  portal_arch: () => t('传送门拱门'),
  portal_gate: () => t('传送门'),
  portal: () => t('传送门'),
  // plaza / stations
  archive_desk: () => t('档案桌'),
  gramophone: () => t('留声机'),
  lectern: () => t('讲台'),
  bookshelf: () => t('书架'),
  library_bookshelf: () => t('书架'),
  fountain: () => t('喷泉'),
  board: () => t('布告板'),
  bell: () => t('共鸣钟'),
  notebox: () => t('音符盒'),
  stall: () => t('摊位'),
  turing_stall: () => t('摊位'),
  lighthouse: () => t('灯塔'),
  knowledge_pavilion: () => t('知识亭'),
  sculpture: () => t('雕塑'),
  native_cradle: () => t('原住民摇篮'),
  tree: () => t('树'),
  bench: () => t('长椅'),
  lamp: () => t('路灯'),
  fence: () => t('栅栏'),
  // natural wonders
  pond: () => t('池塘'),
  monolith: () => t('独石'),
  ruins: () => t('遗迹'),
  arch: () => t('天然石拱'),
  ribs: () => t('巨骨拱廊'),
  windmill: () => t('风车'),
  elder: () => t('古树'),
  elder_tree: () => t('古树'),
  spire: () => t('晶塔'),
  pavilion: () => t('凉亭'),
  oasis: () => t('绿洲'),
};

/** Localized display name: custom canonical names stay verbatim, seed defaults go through t(). */
export const landmarkDisplayName = (row: Pick<LandmarkDirectoryRow, 'canonicalName' | 'kind' | 'source'>): string => {
  if (row.canonicalName) return seedDisplayName(row.canonicalName) ?? row.canonicalName;
  return landmarkKindLabel(row.kind) || (row.source === 'natural' ? t('未命名奇观') : t('未命名地标'));
};

/** Display-only localization for alias names (custom names pass through). */
export const landmarkAliasLabel = (name: string): string => seedDisplayName(name) ?? name;

export interface LandmarkGroup {
  key: string;
  name: string;
  category: LandmarkCategoryId;
  /** Nearest-first members (active records before destroyed ruins). */
  members: LandmarkDirectoryRow[];
  /** Nearest active record, or the nearest ruin for an all-destroyed group. */
  nearest: LandmarkDirectoryRow;
  distanceM: number;
  activeCount: number;
  destroyedCount: number;
}

const effectiveDistance = (row: LandmarkDirectoryRow, player: { x: number; z: number }): number => {
  const x = row.isDestroyed && row.ruinX !== undefined ? row.ruinX : row.x;
  const z = row.isDestroyed && row.ruinZ !== undefined ? row.ruinZ : row.z;
  return Math.hypot(x - player.x, z - player.z);
};

export const landmarkDistanceM = (row: LandmarkDirectoryRow, player: { x: number; z: number }): number => effectiveDistance(row, player);

/**
 * Merge same-name landmarks (e.g. several `Portal Arch` / 公共食堂 entries) into one
 * group, always surfacing the nearest active record as the group representative.
 * Groups are ordered by distance with standing groups before destroyed-only ones.
 */
export const groupLandmarkRows = (
  rows: readonly LandmarkDirectoryRow[],
  player: { x: number; z: number },
  category: LandmarkCategory = 'all',
): LandmarkGroup[] => {
  const buckets = new Map<string, LandmarkDirectoryRow[]>();
  for (const row of rows) {
    const rowCategory = landmarkCategoryOf(row);
    if (category !== 'all' && rowCategory !== category) continue;
    const name = landmarkDisplayName(row);
    const key = `${rowCategory}:${name.toLocaleLowerCase()}`;
    const list = buckets.get(key);
    if (list) list.push(row);
    else buckets.set(key, [row]);
  }
  const groups: LandmarkGroup[] = [];
  for (const [key, members] of buckets) {
    members.sort((a, b) =>
      Number(a.isDestroyed) - Number(b.isDestroyed) ||
      effectiveDistance(a, player) - effectiveDistance(b, player) ||
      a.id.localeCompare(b.id));
    const firstActive = members.find((m) => !m.isDestroyed);
    const nearest = firstActive ?? members[0]!;
    groups.push({
      key,
      name: landmarkDisplayName(nearest),
      category: landmarkCategoryOf(nearest),
      members,
      nearest,
      distanceM: effectiveDistance(nearest, player),
      activeCount: members.filter((m) => !m.isDestroyed).length,
      destroyedCount: members.filter((m) => m.isDestroyed).length,
    });
  }
  return groups.sort((a, b) =>
    Number(a.activeCount === 0) - Number(b.activeCount === 0) ||
    a.distanceM - b.distanceM ||
    a.name.localeCompare(b.name) ||
    a.key.localeCompare(b.key));
};

export interface MapProjection {
  width: number;
  height: number;
  /** World metres -> SVG units (uniform scale, so the map never distorts). */
  project: (x: number, z: number) => { x: number; y: number };
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Fit landmarks + player into a 2D top-down minimap with north (-Z) at the top. */
export const createMapProjection = (
  points: readonly { x: number; z: number }[],
  width = 420,
  height = 230,
  padding = 20,
): MapProjection => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) {
    minX = -10; maxX = 10; minZ = -10; maxZ = 10;
  }
  // Keep tiny/town-scale maps readable instead of zooming into one point.
  const spanX = Math.max(12, maxX - minX);
  const spanZ = Math.max(12, maxZ - minZ);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const usableW = Math.max(1, width - padding * 2);
  const usableH = Math.max(1, height - padding * 2);
  const scale = Math.min(usableW / spanX, usableH / spanZ);
  return {
    width,
    height,
    minX: cx - spanX / 2,
    maxX: cx + spanX / 2,
    minZ: cz - spanZ / 2,
    maxZ: cz + spanZ / 2,
    project: (x, z) => ({
      x: width / 2 + (x - cx) * scale,
      y: height / 2 + (z - cz) * scale,
    }),
  };
};
