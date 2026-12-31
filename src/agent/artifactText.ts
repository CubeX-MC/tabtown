import type { ProductionCopy } from '../../packages/core/src/protocol/production';
import { ITEM_SPECS, type ItemId } from '../../packages/core/src/protocol/items';
import type { AffordanceKind, AffordanceLabels } from '../../packages/core/src/agent/affordances';
import { t } from '../i18n';

/**
 * Browser-localized copy for the shared deterministic artifact kernel and its
 * arrived-artifact menu. Chinese source strings live in `t(...)` keys and are
 * translated through `src/i18n/en.ts`; core defaults stay language-neutral English.
 */
const ITEM_LABELS: Partial<Record<ItemId, string>> = {
  flour: t('面粉'),
  bread: t('热面包'),
  wheat: t('小麦'),
  timber: t('木柴'),
  stick: t('树枝'),
  charcoal: t('木炭'),
  raw_meat: t('生肉'),
  cooked_meat: t('熟肉'),
  egg: t('鸡蛋'),
  cooked_egg: t('熟蛋'),
};

export const browserItemLabel = (itemId: ItemId): string => ITEM_LABELS[itemId] ?? ITEM_SPECS[itemId].label;

export const browserArtifactCopy = (): ProductionCopy => ({
  itemLabel: browserItemLabel,
  state: {
    dismantled: t('这件东西已经拆掉了'),
    needsTraits: (traits) => t('需要 Trait：{0}', traits),
    coolingDown: (seconds) => t('炉灶冷却中（还需 {0} 秒）', seconds),
    surfaceOccupied: (item, qty) => t('台面已有 {0} x{1}，请先取走', item, qty),
    surfaceFull: (item, qty) => t('台面已满（{0} x{1}），请先取走', item, qty),
    needsFlour: (qty, have) => t('需要 面粉 x{0}（当前背包: {1}）', qty, have),
    smelterBusy: (item) => t('炉灶正在加工 {0}，请先取走或等待完成', item),
    needsFuel: (have) => t('需要 燃料 x1（当前背包: {0}）；可用：木柴/树枝/木炭', have),
    chamberOccupied: (item, qty) => t('炉膛已有 {0} x{1}，请先取走', item, qty),
    chamberFull: t('炉膛燃料已满'),
    nothingToTake: t('台面上没有可取出的产物'),
    backpackFull: (item, qty) => t('背包已满，无法取走 {0} x{1}', item, qty),
    needStorable: (have) => t('需要 可存入的物品 x1（当前背包: {0}）', have),
    containerFull: (total, capacity) => t('容器已满（{0}/{1}）', total, capacity),
    containerSlotsFull: t('容器格子已满'),
    containerEmpty: t('容器是空的'),
    needMessage: t('需要一句留言内容'),
    batchChanged: t('这批产物已经被取走或更新了'),
    unknownAction: t('未知动作'),
  },
  cost: {
    flour: (qty) => t('面粉 x{0}', qty),
    stack: (label, qty) => t('{0} x{1}', label, qty),
    none: t('无'),
    item: t('物品 x1'),
    message: t('一句留言'),
  },
  yield: {
    warm: t('暖和片刻'),
    read: t('读取当前留言'),
    fuel: t('炉火更旺'),
    store: t('存入容器'),
    take: (item, qty) => t('{0} x{1}', item, qty),
    message: t('写入告示牌'),
  },
  stateText: {
    baked: (item, qty) => t('刚出炉 {0} x{1}（台面）', item, qty),
    surfaceCleared: t('台面已清空，可取用新产物'),
    fuelAdded: (label) => t('添入 {0} x1 到炉膛', label),
    stored: (label) => t('储物：{0} x1', label),
    withdrew: (label, qty) => t('取出：{0} x{1}', label, qty),
    message: (text) => t('留言：{0}', text),
  },
  receipt: {
    baked: (item, qty) => t('成功烤出 {0} x{1}，已放置于台面', item, qty),
    took: (item, qty) => t('取走 {0} x{1}，已放入背包', item, qty),
    fuelAdded: (label) => t('添入 {0} x1，炉火更旺了', label),
    stored: (label, artifactName) => t('已将 {0} x1 存入 {1}', label, artifactName),
    withdrew: (label, qty) => t('取走 {0} x{1}，已放入背包', label, qty),
    messageLeft: (artifactName) => t('已把留言写在 {0} 上', artifactName),
    messageRead: (text) => t('读到留言：“{0}”', text),
    warmed: (artifactName) => t('在 {0} 旁暖和了一会儿', artifactName),
  },
});

type BrowserArtifactLabels = Pick<
  AffordanceLabels,
  'distressCall' | 'leaveArtifact' | 'artifactAction' | 'approachArtifact' | 'tooFar' | 'mutateCost' | 'mutateYield'
>;

export const browserArtifactAffordanceLabels = (): BrowserArtifactLabels => ({
  distressCall: t('发送求救信号（倒地）'),
  leaveArtifact: (name) => t('离开 {0}（退出交互）', name),
  artifactAction: (action: AffordanceKind, name: string) => {
    switch (action) {
      case 'bake_bread': return t('烘烤面包（消耗 面粉 x1 → 热面包 x1）');
      case 'warm_up': return t('在 {0} 旁取暖', name);
      case 'add_fuel': return t('向 {0} 添柴', name);
      case 'take_output': return t('取走台面产物');
      case 'store_item': return t('向 {0} 存入物品', name);
      case 'take_item': return t('从 {0} 取出物品', name);
      case 'read_sign': return t('阅读 {0} 的留言', name);
      case 'leave_message': return t('在 {0} 上留言', name);
      default: return t('操作 {0}', name);
    }
  },
  approachArtifact: (name, tags, costM) => t('前往 {0}（可：{1}，路程 {2}m）', name, tags.join('、'), costM),
  tooFar: (name, radius) => t('too_far: {0} 需要先靠近到 {1}m 内', name, radius),
  mutateCost: t('互动'),
  mutateYield: t('更新物件状态'),
});
