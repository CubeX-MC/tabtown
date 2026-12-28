import type { ReactNode } from 'react';
import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { patchTown, useTownStore, type Panel } from '../state/useTownStore';
import { Icon, type IconName } from './Icon';

const togglePanel = (panel: Panel) => patchTown((s) => ({ panel: s.panel === panel ? 'none' : panel }));
export const toggleMesh = () => patchTown((s) => ({ isMeshVisible: !s.isMeshVisible }));
export const toggleBuild = () => patchTown((s) => ({ isBuilding: !s.isBuilding }));
export const togglePoseMenu = () => patchTown((s) => ({ isPoseMenuOpen: !s.isPoseMenuOpen }));

interface ToolProps { icon: IconName; name: string; hint: string; hotkey?: string; isOn?: boolean; isQuiet?: boolean; onUse: () => void; children?: ReactNode }
/** 常用的带文字，少用的只留图标；悬停都能看到说明和快捷键 */
const Tool = ({ icon, name, hint, hotkey, isOn, isQuiet = false, onUse, children }: ToolProps) => (
  <button type="button" className={isQuiet ? 'tool quiet' : 'tool'} aria-label={name} aria-pressed={isOn} title={`${isQuiet ? `${name}：` : ''}${hint}`}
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
    <nav className="toolbar card" aria-label="工具">
      <Tool icon="build" name="建造" hint="摆放物件、搭方块" hotkey="B" isOn={isBuilding} onUse={toggleBuild} />
      <Tool icon="pose" name="动作" hint="坐下、躺下、跳舞……" hotkey="X" isOn={isPosing} onUse={togglePoseMenu} />
      <Tool icon="spar" name="切磋" hint="亮出架势，只和同样亮出架势的人过招" hotkey="F" isOn={isSparring} onUse={town.spar.toggle} />
      <Tool icon="avatar" name={isAfk ? '收回控制' : '托管给分身'} hint="离开时让分身替你逛小镇" isOn={isAfk} onUse={() => town.setAfk(!isAfk)} />
      <i className="divider" />
      <Tool isQuiet icon="beckon" name="招手" hint="招呼附近的人过来（G）" onUse={town.beckon} />
      <Tool isQuiet icon="mesh" name="连接透视" hint="显示节点之间的真实连接（Tab）" isOn={isMeshVisible} onUse={toggleMesh} />
      <Tool isQuiet icon="claims" name="承诺函" hint="签发、兑付与转让承诺" onUse={() => togglePanel('claims')}>{pending > 0 && <b className="badge">{pending}</b>}</Tool>
      <Tool isQuiet icon="debug" name="调试" hint="身份标识与时间快进" isOn={isDebugging} onUse={() => togglePanel('debug')} />
      <Tool isQuiet icon="settings" name="设置" hint="画面、操作、身份、网络" onUse={() => togglePanel('settings')} />
    </nav>
  );
};
