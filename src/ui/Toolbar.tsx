import { useState, type ReactNode } from 'react';
import { useTown } from '../app/context';
import { isAmbienceOn, isSoundOn, playEffect, setAmbienceOn, setSoundOn } from '../app/sounds';
import { castsResident, castsSelf } from '../state/cast';
import { aiStatusSummary, formatAiStatusLabel } from '../state/ux';
import { keyLabel } from '../state/keymap';
import { cycleCameraMode, patchTown, useTownStore, type CameraMode, type Panel } from '../state/useTownStore';
import { Icon, type IconName } from './Icon';
import { t } from '../i18n';

const togglePanel = (panel: Panel) => patchTown((s) => ({ panel: s.panel === panel ? 'none' : panel }));
export const toggleMesh = () => patchTown((s) => ({ isMeshVisible: !s.isMeshVisible }));
export const toggleBuild = () => patchTown((s) => ({ isBuilding: !s.isBuilding }));
export const togglePoseMenu = () => patchTown((s) => ({ isPoseMenuOpen: !s.isPoseMenuOpen }));
export const openAiSettings = () => patchTown({ panel: 'settings', settingsTab: 'ai' });

const useAiSummary = () => {
  const engine = useTownStore((s) => s.engine);
  const engineBackend = useTownStore((s) => s.engineBackend);
  const casting = useTownStore((s) => s.casting);
  const sovereignPeerId = useTownStore((s) => s.sovereignPeerId);
  const rentalEnabled = useTownStore((s) => s.rental.enabled);
  const agentCards = useTownStore((s) => s.agentCards);
  const mcpCount = Object.values(agentCards).filter((c) => /daemon|mcp/i.test(c.runtime ?? '')).length;
  const summary = aiStatusSummary({
    engineState: engine.state,
    engineTier: engine.tier,
    hasBridge: engineBackend === 'bridge',
    standInOn: castsSelf(casting),
    sovereignOn: castsResident(casting) && Boolean(sovereignPeerId),
    rentalOn: rentalEnabled,
    mcpConnectedCount: mcpCount,
  });
  const text = formatAiStatusLabel({
    mode: summary.mode,
    activeRoles: summary.activeRoles,
    enginePhase: engine.phase,
    engineProgress: engine.progress,
  });
  return { ...summary, text };
};

interface ToolProps { icon: IconName; name: string; hint: string; hotkey?: string; isOn?: boolean; isQuiet?: boolean; onUse: () => void; children?: ReactNode }
const Tool = ({ icon, name, hint, hotkey, isOn, isQuiet = false, onUse, children }: ToolProps) => (
  <button type="button" className={isQuiet ? 'tool quiet' : 'tool'} aria-label={name} aria-pressed={isOn} title={`${isQuiet ? t('{0}：', name) : ''}${hint}`}
    onClick={() => { playEffect('tap'); onUse(); }}>
    <Icon name={icon} />
    {!isQuiet && <span>{name}</span>}
    {!isQuiet && hotkey && <kbd>{hotkey}</kbd>}
    {children}
  </button>
);

const cameraModeLabel = (mode: CameraMode): string => {
  switch (mode) {
    case '2.5d': return '2.5D';
    case '3d': return '3D';
    case '1p': return t('第一人称');
    case 'overview': return t('俯瞰');
  }
};

const cameraModeIcon = (mode: CameraMode): IconName => {
  if (mode === '1p') return 'eye';
  if (mode === 'overview') return 'mesh';
  return 'camera';
};

export const Toolbar = () => {
  const town = useTown();
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isAfk = useTownStore((s) => s.isAfk);
  const isMeshVisible = useTownStore((s) => s.isMeshVisible);
  const isPosing = useTownStore((s) => s.isPoseMenuOpen);
  const pending = useTownStore((s) => s.exchange.requests.length);
  const cameraMode = useTownStore((s) => s.cameraMode);
  const isLocked = useTownStore((s) => s.isLocked);
  const directPeers = useTownStore((s) => s.network.directPeers);
  const aliveRelays = useTownStore((s) => s.network.relays.filter((r) => r.alive).length);
  const ai = useAiSummary();
  const [menuOpen, setMenuOpen] = useState(false);
  const [audioOn, setAudioOn] = useState(() => isSoundOn() || isAmbienceOn());
  const toggleAudio = () => {
    const next = !audioOn;
    setSoundOn(next);
    setAmbienceOn(next);
    setAudioOn(next);
    if (next) playEffect('tap');
  };

  return (
    <>
      {/* Desktop Top Toolbar */}
      <nav className="toolbar card desktop-only-bar" aria-label={t('工具')} data-locked={isLocked ? '1' : '0'}>
        <button
          type="button"
          className={`tool ai-status-pill tone-${ai.tone}`}
          data-testid="ai-status-pill"
          title={t('打开智能体与模型设置')}
          onClick={() => {
            playEffect('tap');
            // P1-15: the error pill says “点此重试” and actually retries the last model load.
            if (ai.mode === 'error') town.retryEngine();
            else openAiSettings();
          }}
        >
          <i className={`ai-dot tone-${ai.tone}`} aria-hidden="true" />
          <span>{ai.text}</span>
        </button>
        <i className="divider" />
        <Tool icon="build" name={t('建造')} hint={t('摆放物件、搭方块')} hotkey={keyLabel('build')} isOn={isBuilding} onUse={toggleBuild} />
        <Tool icon="pose" name={t('动作')} hint={t('坐下、躺下、跳舞……')} hotkey={keyLabel('poseMenu')} isOn={isPosing} onUse={togglePoseMenu} />
        <Tool icon="avatar" name={isAfk ? t('收回控制') : t('托管给分身')} hint={t('离开时让分身替你逛小镇')} isOn={isAfk} onUse={() => town.setAfk(!isAfk)} />
        <i className="divider" />
        <button
          type="button"
          className="tool pill-toggle camera-mode-pill"
          data-testid="camera-mode-btn"
          aria-label={t('按 {0} 切换视角', keyLabel('cycleView'))}
          title={t('按 {0} 切换视角', keyLabel('cycleView'))}
          onClick={() => { playEffect('tap'); cycleCameraMode(); }}
        >
          <Icon name={cameraModeIcon(cameraMode)} />
          <span>{cameraModeLabel(cameraMode)}</span>
          <kbd>{keyLabel('cycleView')}</kbd>
        </button>
        <Tool isQuiet icon="beckon" name={t('招手')} hint={t('招呼附近的人过来')} onUse={town.beckon} />
        <Tool isQuiet icon="mesh" name={t('连接透视')} hint={t('显示四层宏观社会态势图（{0}）', keyLabel('meshOverlay'))} isOn={isMeshVisible} onUse={toggleMesh} />
        <Tool isQuiet icon="claims" name={t('承诺函')} hint={t('签发、兑付与转让承诺')} onUse={() => togglePanel('claims')}>{pending > 0 && <b className="badge">{pending}</b>}</Tool>
        <button type="button" className="tool pill-toggle" aria-label={t('小镇日报')} title={t('只读小镇日报与状态检查点')} onClick={() => patchTown((s) => ({ isChronicleOpen: !s.isChronicleOpen }))}>
          <span>{t('日报')}</span>
        </button>
        <button type="button" className="tool pill-toggle" aria-label={t('地标地图')} title={t('查看地标、别名与已毁遗迹')} onClick={() => togglePanel('map')}>
          <span>{t('地图')}</span>
        </button>
        <button type="button" className="tool pill-toggle" aria-label={t('档案')} title={t('铸造或上传失落媒体')} onClick={() => patchTown({ isArchiveMintOpen: true })}>
          <span>📚 {t('档案')}</span>
        </button>
        <Tool isQuiet icon={audioOn ? 'soundOn' : 'soundOff'} name={audioOn ? t('静音') : t('开启音效')} hint={t('切换音效与环境音')} isOn={!audioOn} onUse={toggleAudio} />
        <Tool isQuiet icon="settings" name={t('设置')} hint={t('画面、操作、身份、网络')} onUse={() => togglePanel('settings')} />
      </nav>

      {/* Mobile Compact Header (<= 768px) */}
      <header className="mobile-header card" aria-label={t('工具')}>
        <div className="mobile-header-left">
          <i className={`dot ${aliveRelays ? 'up' : ''}`} aria-hidden="true" />
          <strong>TabTown</strong>
          <span className="mobile-peer-badge">{directPeers}</span>
        </div>
        <div className="mobile-header-right">
          <button
            type="button"
            className="mobile-icon-btn"
            aria-label={ai.text}
            title={ai.text}
            onClick={openAiSettings}
          >
            <i className={`ai-dot tone-${ai.tone}`} />
          </button>
          <button
            type="button"
            className="mobile-icon-btn"
            aria-label={t('菜单')}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            ☰
          </button>
        </div>
      </header>

      {menuOpen && (
        <div className="mobile-menu-drawer card" role="menu">
          <button type="button" onClick={() => { setMenuOpen(false); openAiSettings(); }}>{ai.text}</button>
          <button type="button" onClick={() => { setMenuOpen(false); toggleBuild(); }}>{t('建造')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); togglePoseMenu(); }}>{t('动作')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); town.setAfk(!isAfk); }}>{isAfk ? t('收回控制') : t('托管给分身')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); cycleCameraMode(); }}>{t('视角：{0}', cameraModeLabel(cameraMode))}</button>
          <button type="button" onClick={() => { setMenuOpen(false); toggleMesh(); }}>{t('连接透视')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); togglePanel('claims'); }}>{t('承诺函')}{pending > 0 ? ` (${pending})` : ''}</button>
          <button type="button" onClick={() => { setMenuOpen(false); patchTown((s) => ({ isChronicleOpen: !s.isChronicleOpen })); }}>{t('小镇日报')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); togglePanel('map'); }}>{t('地标地图')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); toggleAudio(); }}>{audioOn ? t('音效：开') : t('音效：关')}</button>
          <button type="button" onClick={() => { setMenuOpen(false); togglePanel('settings'); }}>{t('设置')}</button>
        </div>
      )}
    </>
  );
};
