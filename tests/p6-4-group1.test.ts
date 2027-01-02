import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITEM_IDS } from '../packages/core/src/protocol/items';
import { withResolvedPhysics } from '../packages/core/src/protocol/physics';
import { PREFABS } from '../src/types/world';
import type { SemanticArtifact } from '../src/types/protocol';
import { browserItemLabel } from '../src/agent/artifactText';
import { itemName } from '../src/app/itemCopy';
import { artifactLabelHeight, labelHeightForPrefab } from '../src/world/artifactVisuals';
import { labelScreenScale, MAX_LABEL_SCREEN_FRACTION } from '../src/world/textSprite';
import {
  buildLandmarkDirectory,
  createMapProjection,
  groupLandmarkRows,
  landmarkAliasLabel,
  landmarkCategoryLabel,
  landmarkCategoryOf,
  landmarkDisplayName,
  landmarkKindLabel,
  LANDMARK_CATEGORIES,
  type LandmarkDirectoryRow,
} from '../src/state/landmarkDirectory';
import { seedDisplayName } from '../src/state/seedCopy';
import { actorDisplayName } from '../src/app/actorCopy';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('P3-8 localized item names everywhere', () => {
  it('gives every physical item a human name instead of its internal id', () => {
    for (const id of ITEM_IDS) {
      const name = itemName(id);
      expect(name.length, id).toBeGreaterThan(0);
      expect(name, id).not.toBe(id);
    }
    expect(itemName('wheat')).toBe('小麦');
    expect(itemName('timber')).toBe('木柴');
    expect(itemName('bread')).toBe('热面包');
    expect(itemName('disc_relic')).toBe('黑胶唱片');
    expect(browserItemLabel('flour')).toBe('面粉');
    expect(itemName('not_a_real_item')).toBe('物品');
  });

  it('uses English item names in the English UI', async () => {
    vi.stubGlobal('name', 'tests:en');
    vi.resetModules();
    const en = await import('../src/app/itemCopy');
    expect(en.itemName('wheat')).toBe('Wheat');
    expect(en.itemName('timber')).toBe('Timber');
    expect(en.itemName('bread')).toBe('Hot bread');
    expect(en.itemName('lockbox')).toBe('Lockbox');
    expect(en.itemName('flour')).toBe('Flour');
    expect(en.itemName('cooked_meat')).toBe('Cooked Meat');
  });

  it('routes every item-bearing toast through itemName()', () => {
    const town = read('src/app/townClient.ts');
    expect(town).toContain("import { itemName } from './itemCopy'");
    for (const expected of [
      "t('采集到 {0} ×{1}', itemName(hit.itemId),",
      "t('收到物品：{0}', itemName(payload.slot.itemId))",
      "t('种下了 {0}', itemName(seed))",
      "t('收取到 {0} ×{1}', itemName(got.itemId), got.qty)",
      "t('已合成 {0}', itemName(itemId))",
      "t('已合成 {0}', itemName(made.output.itemId))",
      "t('+{0} {1}', y.qty, itemName(y.itemId))",
    ]) {
      expect(town).toContain(expected);
    }
    // No raw item id can slip into a toast template anymore.
    const toastLines = town.split('\n').filter((line) => line.includes('showToast(') && line.includes('itemId'));
    for (const line of toastLines) expect(line, line).toContain('itemName(');
    expect(town).not.toContain('`+${y.qty} ${y.itemId}`');
  });

  it('localizes visible item names in hotbar, containers, station and nearby prompts', () => {
    for (const [file, needles] of [
      ['src/ui/InventoryHotbar.tsx', ['itemName(slot.itemId)']],
      ['src/ui/RecipeBook.tsx', ['itemName(itemId)', 'itemName(id)', 'itemName(selected)']],
      ['src/ui/ContainerModal.tsx', ['itemName(slot.itemId)']],
      ['src/ui/PlayOverlay.tsx', ['itemName(groundItem.slot.itemId)', 'itemName(nearbyId)']],
      ['src/ui/StationModal.tsx', ['itemName(slot.itemId)', 'itemName(cell)']],
    ] as const) {
      const src = read(file);
      for (const needle of needles) expect(src, `${file}: ${needle}`).toContain(needle);
      expect(src, file).not.toMatch(/ITEM_VISUALS\[[^\]]+\]\??\.label/);
    }
    const copy = read('src/agent/artifactText.ts');
    expect(copy).toContain('export const browserItemLabel = (itemId: ItemId): string => itemName(itemId);');
    expect(copy).not.toContain('ITEM_SPECS[itemId].label');
  });
});

describe('P3-1 restrained labels, localized seed names, localized NPC names', () => {
  it('translates system seed names while leaving custom player names untouched', () => {
    expect(seedDisplayName('Lamp')).toBe('路灯');
    expect(seedDisplayName('Bench')).toBe('长椅');
    expect(seedDisplayName('Stall')).toBe('摊位');
    expect(seedDisplayName('Fence')).toBe('栅栏');
    expect(seedDisplayName('Portal Arch')).toBe('传送门拱门');
    expect(seedDisplayName('Canteen')).toBe('公共食堂');
    expect(seedDisplayName('Archive Desk')).toBe('档案桌');
    expect(seedDisplayName('Espresso Machine')).toBe('意式咖啡机');
    expect(seedDisplayName('Street Piano')).toBe('街角立式钢琴');
    expect(seedDisplayName('2号住宅')).toBe('2号住宅');
    expect(seedDisplayName('Cottage #2')).toBe('2号住宅');
    expect(seedDisplayName('我的秘密基地')).toBeNull();
    expect(seedDisplayName('')).toBeNull();
    expect(seedDisplayName(null)).toBeNull();
  });

  it('uses English seed/NPC names in the English UI (cross-locale broadcast safe)', async () => {
    vi.stubGlobal('name', 'tests:en');
    vi.resetModules();
    const enSeed = await import('../src/state/seedCopy');
    const enActor = await import('../src/app/actorCopy');
    const enLandmarks = await import('../src/state/landmarkDirectory');
    expect(enSeed.seedDisplayName('Lamp')).toBe('Street lamp');
    expect(enSeed.seedDisplayName('Bench')).toBe('Bench');
    expect(enSeed.seedDisplayName('Stall')).toBe('Stall');
    expect(enSeed.seedDisplayName('Portal Arch')).toBe('Portal Arch');
    expect(enSeed.seedDisplayName('公共食堂')).toBe('Community Canteen');
    expect(enSeed.seedDisplayName('意式咖啡机')).toBe('Espresso Machine');
    expect(enSeed.seedDisplayName('Cottage #3')).toBe('Cottage #3');
    expect(enSeed.seedDisplayName('3号住宅')).toBe('Cottage #3');
    expect(enActor.actorDisplayName('整理机')).toBe('Tidier');
    expect(enActor.actorDisplayName('记忆灯')).toBe('Memory Lantern');
    expect(enActor.actorDisplayName('阿灯')).toBe('Wick');
    expect(enActor.actorDisplayName('Wick')).toBe('Wick');
    expect(enActor.actorDisplayName('My Custom Name')).toBe('My Custom Name');
    expect(enLandmarks.landmarkDisplayName({ canonicalName: 'Portal Arch', kind: 'portal_arch', source: 'seed' })).toBe('Portal Arch');
    expect(enLandmarks.landmarkDisplayName({ canonicalName: '档案桌', kind: 'archive_desk', source: 'seed' })).toBe('Archive desk');
    expect(enLandmarks.landmarkDisplayName({ canonicalName: null, kind: 'pond', source: 'natural' })).toBe('Pond');
  });

  it('keeps NPC and seed display localization wired into every visible surface', () => {
    expect(actorDisplayName('整理机')).toBe('整理机');
    expect(actorDisplayName('阿灯')).toBe('阿灯');
    expect(actorDisplayName('Totally Custom')).toBe('Totally Custom');
    expect(read('src/world/ActorMesh.tsx')).toContain('actorDisplayName(actor.name)');
    expect(read('src/ui/ActorCard.tsx')).toContain('actorDisplayName(actor.name)');
    expect(read('src/ui/ChatPanel.tsx')).toContain('actorDisplayName(m.name)');
    expect(read('src/ui/PlayOverlay.tsx')).toContain('actorDisplayName(');
    expect(read('src/ui/ArtifactStage.tsx')).toContain('actorDisplayName(selfName)');
    expect(read('src/world/ArtifactsLayer.tsx')).toContain('actorDisplayName(artifact.lastActorName)');
  });

  it('anchors prefab labels at collider height + 0.3m for every prefab', () => {
    const make = (prefabId: keyof typeof PREFABS): SemanticArtifact => withResolvedPhysics({
      artifactId: `seed_${prefabId}`, name: prefabId, propKind: prefabId, parentKind: 'chunk_ground', parentId: '0_0',
      pos: { x: 0, y: 0, z: 0 }, creatorPeerId: 'a'.repeat(64), holderPeerId: 'a'.repeat(64),
      stateText: '', accessRule: 'public', portable: false, createdAt: 0, lastMutatedAt: 0, lastWitnessedAt: 0,
      recentWitnesses: [], historyTail: [],
    } as SemanticArtifact);
    for (const prefabId of Object.keys(PREFABS) as Array<keyof typeof PREFABS>) {
      expect(labelHeightForPrefab(prefabId), prefabId).toBeCloseTo(artifactLabelHeight(make(prefabId)), 5);
    }
    expect(labelHeightForPrefab('lamp')).toBeCloseTo(3.7);
    expect(labelHeightForPrefab('bench')).toBeCloseTo(1.15);
    expect(labelHeightForPrefab('stall')).toBeCloseTo(2.9);
    expect(labelHeightForPrefab('signpost')).toBeCloseTo(2.15);
    expect(labelHeightForPrefab('unknown-prefab')).toBe(1.9);
  });

  it('shows persistent overhead labels only for player-custom names, plus hover/selection/blueprints', () => {
    const layer = read('src/world/ArtifactPropsLayer.tsx');
    expect(layer).toContain('custom: seedText === null');
    expect(layer).toContain("const selected = !!selectedId && info.artifactId === selectedId;");
    expect(layer).toContain("if (!info.custom && look !== 'blueprint' && prop.id !== hoveredId && !selected) continue;");
    expect(layer).toContain('label.fitToCamera(camera)');
    expect(layer).toContain('height: artifactLabelHeight(artifact)');
    expect(layer).toContain('seedDisplayName(row.label)');
    expect(layer).toContain('HOVER_RADIUS_M');
    expect(layer).toContain("text={look === 'blueprint' ? t('{0}（待共鸣）', info.text) : info.text}");
  });

  it('caps near labels to a small share of the viewport while leaving distant labels full size', () => {
    expect(MAX_LABEL_SCREEN_FRACTION).toBeGreaterThan(0);
    expect(MAX_LABEL_SCREEN_FRACTION).toBeLessThanOrEqual(0.1);
    const close = labelScreenScale(0.45, 3, 24);
    expect(close).toBeLessThan(0.35);
    expect(close).toBeGreaterThan(0.05);
    expect(labelScreenScale(0.45, 50, 24)).toBe(1);
    // Identical geometry with a wider FOV / farther camera never grows larger than base.
    expect(labelScreenScale(0.45, 8, 58)).toBeLessThanOrEqual(1);
    expect(labelScreenScale(0.45, 0, 24)).toBe(1);
    expect(labelScreenScale(0.45, Number.NaN, 24)).toBe(1);
    expect(labelScreenScale(0, 3, 24)).toBe(1);
    // Projection of a 0.45m label at 3m / 24° stays ≤ 7.5% of viewport height.
    const visibleHeight = 2 * 3 * Math.tan((24 * Math.PI) / 360);
    expect((0.45 * close) / visibleHeight).toBeCloseTo(MAX_LABEL_SCREEN_FRACTION, 6);
  });
});

describe('P3-2 interactive top-down landmark map helpers', () => {
  const row = (over: Partial<LandmarkDirectoryRow> & Pick<LandmarkDirectoryRow, 'id'>): LandmarkDirectoryRow => ({
    kind: 'portal_arch', source: 'seed', canonicalName: 'Portal Arch', aliasNames: [], aliases: [],
    status: 'active', isDestroyed: false, x: 0, z: 0, ...over,
  });

  it('localizes every internal kind name instead of leaking raw ids', () => {
    expect(landmarkKindLabel('archive_desk')).toBe('档案桌');
    expect(landmarkKindLabel('portal_arch')).toBe('传送门拱门');
    expect(landmarkKindLabel('espresso_machine')).toBe('意式咖啡机');
    expect(landmarkKindLabel('pond')).toBe('池塘');
    expect(landmarkKindLabel('canteen')).toBe('公共食堂');
    expect(landmarkKindLabel('archive_desk')).not.toContain('archive');
    expect(landmarkKindLabel('mystery_internal_kind')).toBe('地标');
    expect(landmarkKindLabel('mystery_internal_kind')).not.toContain('mystery');
    expect(landmarkCategoryOf({ kind: 'portal_arch', source: 'seed' })).toBe('portals');
    expect(landmarkCategoryOf({ kind: 'canteen', source: 'seed' })).toBe('buildings');
    expect(landmarkCategoryOf({ kind: 'archive_desk', source: 'seed' })).toBe('facilities');
    expect(landmarkCategoryOf({ kind: 'pond', source: 'natural' })).toBe('nature');
  });

  it('localizes display names, aliases and house names', () => {
    expect(landmarkDisplayName(row({ id: 'a' }))).toBe('传送门拱门');
    expect(landmarkDisplayName(row({ id: 'b', canonicalName: '我的传送门' }))).toBe('我的传送门');
    expect(landmarkDisplayName(row({ id: 'c', canonicalName: null, kind: 'archive_desk' }))).toBe('档案桌');
    expect(landmarkDisplayName(row({ id: 'd', canonicalName: null, kind: 'pond', source: 'natural' }))).toBe('池塘');
    expect(landmarkDisplayName(row({ id: 'e', canonicalName: 'Espresso Machine', kind: 'espresso_machine' }))).toBe('意式咖啡机');
    expect(landmarkDisplayName(row({ id: 'f', canonicalName: '1号住宅', kind: 'house' }))).toBe('1号住宅');
    expect(landmarkAliasLabel('Portal Arch')).toBe('传送门拱门');
    expect(landmarkAliasLabel('我的别名')).toBe('我的别名');
    expect(LANDMARK_CATEGORIES.map((c) => c.label())).toEqual(['全部', '建筑', '传送门', '设施', '自然奇观', '其他']);
    expect(landmarkCategoryLabel('all')).toBe('全部');
    expect(landmarkCategoryLabel('nature')).toBe('自然奇观');
    // Every mapped kind has a localized human label, never the raw identifier.
    for (const kind of [
      'library', 'cafe', 'market', 'workshop', 'canteen', 'town_hall', 'hall', 'house', 'cottage', 'clinic',
      'portal_arch', 'portal_gate', 'portal', 'archive_desk', 'gramophone', 'lectern', 'bookshelf', 'library_bookshelf',
      'fountain', 'board', 'bell', 'notebox', 'stall', 'turing_stall', 'lighthouse', 'knowledge_pavilion', 'sculpture',
      'native_cradle', 'tree', 'bench', 'lamp', 'fence', 'pond', 'monolith', 'ruins', 'arch', 'ribs', 'windmill',
      'elder', 'elder_tree', 'spire', 'pavilion', 'oasis',
    ]) {
      const label = landmarkKindLabel(kind);
      expect(label.length, kind).toBeGreaterThan(0);
      expect(label, kind).not.toBe(kind);
    }
  });

  it('still projects persisted landmarks with aliases and tombstones (contract unchanged)', () => {
    const rows = buildLandmarkDirectory([
      {
        id: 'lm_a', kind: 'cafe', chunk: '0_0', pos: { x: 1.26, y: 0, z: 2 }, source: 'built',
        canonical_name: '晨光', aliases: { bob: '早咖啡馆', idle: '  ' }, named_by: 'bob', named_at: 10,
        status: 'active', updated_at: 10,
      },
      {
        id: 'lm_b', kind: 'pond', chunk: '1_0', pos: { x: 3, y: 0, z: 4 }, source: 'natural',
        canonical_name: null, aliases: {}, named_by: null, named_at: null, status: 'active', updated_at: 0,
      },
      {
        id: 'lm_c', kind: 'cafe', chunk: '0_0', pos: { x: 5, y: 0, z: 6 }, source: 'built',
        canonical_name: '旧馆', aliases: { alice: '老馆' }, named_by: 'alice', named_at: 9,
        status: 'destroyed', destroyed_at: 20, ruin_pos: { x: 7, y: 0, z: 8 }, updated_at: 20,
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['lm_a', 'lm_b', 'lm_c']);
    expect(rows[0]).toMatchObject({ canonicalName: '晨光', aliasNames: ['早咖啡馆'], x: 1.3, z: 2 });
    expect(rows[2]).toMatchObject({ isDestroyed: true, ruinX: 7, ruinZ: 8 });
    const group = groupLandmarkRows(rows, { x: 0, z: 0 }, 'buildings');
    expect(group.map((g) => g.name)).toEqual(expect.arrayContaining(['旧馆', '晨光']));
    expect(buildLandmarkDirectory([], { includeDestroyed: false })).toEqual([]);
  });

  it('merges same-name landmarks, prefers the nearest active one, and orders groups by distance', () => {
    const rows = [
      row({ id: 'p_far', x: 30, z: 0 }),
      row({ id: 'p_near', x: 3, z: 4 }),
      row({ id: 'p_destroyed', status: 'destroyed', isDestroyed: true, x: 1, z: 0, ruinX: 1, ruinZ: 0 }),
      row({ id: 'canteen', kind: 'canteen', canonicalName: 'Canteen', x: 10, z: 0 }),
      row({ id: 'ruin_only', kind: 'workshop', canonicalName: 'Workshop', status: 'destroyed', isDestroyed: true, x: 45, z: 0, ruinX: 45, ruinZ: 0 }),
      row({ id: 'my_portal', canonicalName: '我的传送门', x: 20, z: 0 }),
    ];
    const groups = groupLandmarkRows(rows, { x: 0, z: 0 });
    const portal = groups.find((g) => g.name === '传送门拱门')!;
    expect(portal.members.map((m) => m.id)).toEqual(['p_near', 'p_far', 'p_destroyed']);
    expect(portal.nearest.id).toBe('p_near');
    expect(portal.distanceM).toBe(5);
    expect(portal.activeCount).toBe(2);
    expect(portal.destroyedCount).toBe(1);
    // The custom-named portal stays in its own group rather than merging with system portals.
    expect(groups.some((g) => g.name === '我的传送门')).toBe(true);
    // Standing groups sort before all-destroyed ones; nearest first among standing groups.
    const activeNames = groups.filter((g) => g.activeCount > 0).map((g) => g.name);
    expect(activeNames.indexOf('传送门拱门')).toBeLessThan(activeNames.indexOf('公共食堂'));
    expect(groups.at(-1)!.name).toBe('工坊');
    expect(groups.at(-1)!.nearest.isDestroyed).toBe(true);
    // Category filter runs before grouping.
    const portals = groupLandmarkRows(rows, { x: 0, z: 0 }, 'portals');
    expect(portals.every((g) => g.category === 'portals')).toBe(true);
    expect(portals.length).toBe(2);
  });

  it('projects world coordinates into a north-up map without distorting aspect', () => {
    const projection = createMapProjection([{ x: -10, z: -10 }, { x: 10, z: 10 }, { x: 0, z: 0 }], 420, 230, 20);
    const north = projection.project(0, -10);
    const south = projection.project(0, 10);
    const west = projection.project(-10, 0);
    const east = projection.project(10, 0);
    expect(north.y).toBeLessThan(south.y);
    expect(west.x).toBeLessThan(east.x);
    expect(east.x - west.x).toBeCloseTo(south.y - north.y, 4);
    expect(projection.project(0, 0)).toEqual({ x: 210, y: 115 });
    const tiny = createMapProjection([{ x: 1, z: 1 }], 420, 230, 20);
    expect(tiny.project(1, 1)).toEqual({ x: 210, y: 115 });
    const empty = createMapProjection([], 420, 230, 20);
    expect(Number.isFinite(empty.project(0, 0).x)).toBe(true);
  });

  it('drives the modal from the grouped directory with localized UI and navigation', () => {
    const modal = read('src/ui/TownMapModal.tsx');
    expect(modal).toContain('groupLandmarkRows(rows, player, category)');
    expect(modal).toContain('createMapProjection(');
    expect(modal).toContain("t('带我去')");
    expect(modal).toContain('town.gotoLandmark(row.id)');
    expect(modal).toContain('LANDMARK_CATEGORIES.map');
    expect(modal).toContain('landmarkKindLabel(row.kind)');
    expect(modal).toContain('data-landmark-group');
    expect(modal).not.toMatch(/\{row\.kind\}|\{group\.kind\}|\{m\.kind\}/);
    expect(modal).not.toContain('row.canonicalName');
    expect(modal).toContain('另有 {0} 处');
    // Directory helper still preserves the alias/tombstone contract.
    const directory = buildLandmarkDirectory([]);
    expect(directory).toEqual([]);
  });
});
