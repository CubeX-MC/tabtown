import type { ReactNode } from 'react';
import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { patchTown, useTownStore, type Panel } from '../state/useTownStore';
import { Icon, type IconName } from './Icon';
import { t } from '../i18n';

const togglePanel = (panel: Panel) => patchTown((s) => ({ panel: s.panel === panel ? 'none' : panel }));
export const toggleMesh = () => patchTown((s) => ({ isMeshVisible: !s.isMeshVisible }));
export const toggleBuild = () => patchTown((s) => ({ isBuilding: !s.isBuilding }));
export const togglePoseMenu = () => patchTown((s) => ({ isPoseMenuOpen: !s.isPoseMenuOpen }));

interface ToolProps { icon: IconName; name: string; hint: string; hotkey?: string; isOn?: boolean; isQuiet?: boolean; onUse: () => void; children?: ReactNode }
/** 常用的带文字，少用的只留图标；悬停都能看到说明和快捷键 */
const Tool = ({ icon, name, hint, hotkey, isOn, isQuiet = false, onUse, children }: ToolProps) => (
  <button type="button" className={isQuiet ? 'tool quiet' : 'tool'} aria-label={name} aria-pressed={isOn} title={`${isQuiet ? t('{0}：', name) : ''}${hint}`}
    onClick={() => { playEffect('tap'); onUse(); }}>
    <Icon name={icon} />
    {!isQuiet && <span>{name}</span>}
    {!isQuiet && hotkey && <kbd>{hotkey}</kbd>}
    {children}
  </button>
);

export const Toolbar = () => {
  const town = useTown();
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isAfk = useTownStore((s) => s.isAfk);
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const isPosing = useTownStore((s) => s.isPoseMenuOpen);
  const isSparring = useTownStore((s) => s.hearts !== null);
  const pending = useTownStore((s) => s.exchange.requests.length);
  const isDebugging = useTownStore((s) => s.panel === 'debug');
  return (
    <nav className="toolbar card" aria-label={t('工具')}>
      <Tool icon="build" name={t('建造')} hint={t('摆放物件、搭方块')} hotkey="B" isOn={isBuilding} onUse={toggleBuild} />
      <Tool icon="pose" name={t('动作')} hint={t('坐下、躺下、跳舞……')} hotkey="X" isOn={isPosing} onUse={togglePoseMenu} />
      <Tool icon="spar" name={t('切磋')} hint={t('亮出架势，只和同样亮出架势的人过招')} hotkey="F" isOn={isSparring} onUse={town.spar.toggle} />
      <Tool icon="avatar" name={isAfk ? t('收回控制') : t('托管给分身')} hint={t('离开时让分身替你逛小镇')} isOn={isAfk} onUse={() => town.setAfk(!isAfk)} />
      <i className="divider" />
      <Tool isQuiet icon="beckon" name={t('招手')} hint={t('招呼附近的人过来（G）')} onUse={town.beckon} />
      <Tool isQuiet icon="mesh" name={t('连接透视')} hint={t('显示节点之间的真实连接（Tab）')} isOn={isMeshVisible} onUse={toggleMesh} />
      <Tool isQuiet icon="claims" name={t('承诺函')} hint={t('签发、兑付与转让承诺')} onUse={() => togglePanel('claims')}>{pending > 0 && <b className="badge">{pending}</b>}</Tool>
      <Tool isQuiet icon="debug" name={t('调试')} hint={t('身份标识与时间快进')} isOn={isDebugging} onUse={() => togglePanel('debug')} />
      <Tool isQuiet icon="settings" name={t('设置')} hint={t('画面、操作、身份、网络')} onUse={() => togglePanel('settings')} />
    </nav>
  );
};
