import type { ReactNode } from 'react';
import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { chooseFog, chooseRenderMode, patchTown, useTownStore, type Panel } from '../state/useTownStore';
import { toggleIso25d, toggleObserver } from '../world/controls/keyboard';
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
  const isObserver = useTownStore((s) => s.viewMode === 'observer');
  const isIso25d = useTownStore((s) => s.viewMode === 'iso25d');
  const renderMode = useTownStore((s) => s.renderMode);
  const isTuring = useTownStore((s) => s.isTuring);
  return (
    <nav className="toolbar card" aria-label={t('工具')}>
      <Tool icon="build" name={t('建造')} hint={t('摆放物件、搭方块')} hotkey="B" isOn={isBuilding} onUse={toggleBuild} />
      <Tool icon="pose" name={t('动作')} hint={t('坐下、躺下、跳舞……')} hotkey="X" isOn={isPosing} onUse={togglePoseMenu} />
      <Tool icon="spar" name={t('切磋')} hint={t('亮出架势，只和同样亮出架势的人过招')} hotkey="F" isOn={isSparring} onUse={town.spar.toggle} />
      <Tool icon="avatar" name={isAfk ? t('收回控制') : t('托管给分身')} hint={t('离开时让分身替你逛小镇')} isOn={isAfk} onUse={() => town.setAfk(!isAfk)} />
      <i className="divider" />
      <button type="button" className="tool pill-toggle" aria-pressed={renderMode === 'pixel2d'} title={t('切换斯坦福小镇像素 2D 与 3D 场景')} onClick={() => chooseRenderMode(renderMode === 'pixel2d' ? '3d' : 'pixel2d')}>
        <span>{renderMode === 'pixel2d' ? t('像素2D') : '3D'}</span>
      </button>
      {renderMode === '3d' && (
        <button type="button" className="tool pill-toggle" aria-pressed={isIso25d} title={t('切换 2.5D 等距箱庭与 3D 视角（V）')} onClick={toggleIso25d}>
          <span>2.5D</span>
        </button>
      )}
      <Tool icon="mesh" name={isObserver ? t('回到化身') : t('上帝观测')} hint={t('自由飞翔俯瞰小镇并透视 AI 公民（V / O）')} isOn={isObserver} onUse={toggleObserver} />
      <button type="button" className="tool pill-toggle" aria-pressed={!isTuring} title={t('切换开放观测与图灵迷雾模式')} onClick={() => chooseFog(!isTuring)}>
        <span>{isTuring ? t('图灵迷雾') : t('开放观测')}</span>
      </button>
      <Tool isQuiet icon="beckon" name={t('招手')} hint={t('招呼附近的人过来（G）')} onUse={town.beckon} />
      <Tool isQuiet icon="mesh" name={t('连接透视')} hint={t('显示四层宏观社会态势图（Tab）')} isOn={isMeshVisible} onUse={toggleMesh} />
      <Tool isQuiet icon="claims" name={t('承诺函')} hint={t('签发、兑付与转让承诺')} onUse={() => togglePanel('claims')}>{pending > 0 && <b className="badge">{pending}</b>}</Tool>
      <Tool isQuiet icon="debug" name={t('调试')} hint={t('身份标识与时间快进')} isOn={isDebugging} onUse={() => togglePanel('debug')} />
      <Tool isQuiet icon="settings" name={t('设置')} hint={t('画面、操作、身份、网络')} onUse={() => togglePanel('settings')} />
    </nav>
  );
};
