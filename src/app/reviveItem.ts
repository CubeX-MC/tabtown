import { ITEM_SPECS, type ActorInventory, type ItemId } from '../../packages/core/src/protocol/items';
import { t } from '../i18n';

const canRevive = (itemId: ItemId): boolean => ITEM_SPECS[itemId].canRevive === true;

/** 救人用哪件：手里拿的能救就用它，否则从背包里找，绷带优先。不要求手持。 */
export const pickReviveItem = (inventory: ActorInventory): ItemId | undefined => {
  const held = inventory.slots[inventory.heldSlot];
  if (held?.kind === 'item' && canRevive(held.itemId)) return held.itemId;
  const packed = inventory.slots.flatMap((s) => (s?.kind === 'item' && canRevive(s.itemId) ? [s.itemId] : []));
  return packed.includes('bandage') ? 'bandage' : packed[0];
};

/** `validateRevive` 的每种拒绝原因对应一句可照做的指引。 */
export const reviveFailureText = (error: string): string => {
  switch (error) {
    case 'too_far': return t('离得太远，走到倒下的人身边再救');
    case 'invalid_revive_item': return t('需要 1 个绷带或熟食才能救助，可按 E 打开背包制作');
    case 'rescuer_downed': return t('你自己也倒下了，先呼救或爬回广场');
    case 'target_not_downed': return t('对方已经站起来了');
    case 'self_revive': return t('不能救自己，按 H 呼救');
    default: return t('这次没能救起来，靠近后再试一次');
  }
};
