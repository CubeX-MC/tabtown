import { useTown } from '../app/context';
import { t } from '../i18n';
import { patchTown } from '../state/useTownStore';

/** 角色交给分身时顶替聊天输入框：看它在想什么，或者收回控制后自己说 */
export const HostedBar = () => {
  const town = useTown();
  const openMind = () => patchTown({ inspectedId: town.self.id, inspectedArtifactId: null, inspectorTab: 'mind', isChatSheetOpen: false });
  return (
    <div className="hosted-bar" role="status">
      <span>{t('分身正在替你活动')}</span>
      <button type="button" onClick={openMind}>{t('看它在想什么')}</button>
      <button type="button" onClick={() => town.setAfk(false)}>{t('我来说话')}</button>
    </div>
  );
};
