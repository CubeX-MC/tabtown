import { actors } from '../state/actors';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

/** 点中正在说话的人：打开聊天，并写上对方的名字 */
export const beginReply = (actorId: string): void => {
  const actor = actors.get(actorId);
  if (!actor || actor.kind === 'sprite') return;
  if (useTownStore.getState().isAfk) {
    showToast(t('收回控制后才能回复'));
    return;
  }
  const touch = typeof window !== 'undefined' && window.innerWidth <= 768;
  patchTown({ replyToName: actor.name, inspectedId: null, ...(touch && { isChatSheetOpen: true }) });
};
