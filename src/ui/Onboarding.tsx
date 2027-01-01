import { useState, type ReactNode } from 'react';
import { useTownStore } from '../state/useTownStore';
import { keyLabel } from '../state/keymap';
import { t } from '../i18n';

const ONBOARD_KEY = 'tabtown-onboarded-v2';
const hasSeen = () => { try { return !!localStorage.getItem(ONBOARD_KEY); } catch { return false; } };

const Kbd = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;

const McGuide = () => (
  <ul className="keys">
    <li><Kbd>{t('点一下画面')}</Kbd>{t('鼠标直接转视角，')}<Kbd>{keyLabel('cancel')}</Kbd>{t(' 松开')}</li>
    <li><Kbd>{keyLabel('move')}</Kbd>{t('走动，')}<Kbd>{keyLabel('sprint')}</Kbd>{t('冲刺，')}<Kbd>{keyLabel('crouch')}</Kbd>{t('蹲，')}<Kbd>{keyLabel('jump')}</Kbd>{t('跳（空中按住滑翔）')}</li>
    <li><Kbd>{keyLabel('pointerPrimary')}</Kbd>{t('敲击或采集，')}<Kbd>{keyLabel('pointerSecondary')}</Kbd>{t('互动或使用，')}<Kbd>{keyLabel('interact')}</Kbd>{t('也能和准星/高亮目标互动')}</li>
    <li><Kbd>{keyLabel('inventory')}</Kbd>{t('背包与合成，')}<Kbd>{keyLabel('build')}</Kbd>{t('建造，')}<Kbd>{keyLabel('poseMenu')}</Kbd>{t('动作，')}<Kbd>{keyLabel('cycleView')}</Kbd>{t('切换视角，')}<Kbd>{keyLabel('chat')}</Kbd>{t('聊天')}</li>
    <li><Kbd>{keyLabel('haul')}</Kbd>{t('搬运或搭把手，')}<Kbd>{keyLabel('drop')}</Kbd>{t('丢下手中物，')}<Kbd>{keyLabel('inspect')}</Kbd>{t('查看目标，')}<Kbd>{keyLabel('distress')}</Kbd>{t('倒地呼救')}</li>
  </ul>
);

const IsoGuide = () => (
  <ul className="keys">
    <li><b>{t('拖动')}</b>{t('旋转视角，点地面走过去')}</li>
    <li><Kbd>{keyLabel('move')}</Kbd>{t('走动，')}<Kbd>{keyLabel('sprint')}</Kbd>{t('冲刺，')}<Kbd>{keyLabel('crouch')}</Kbd>{t('蹲，')}<Kbd>{keyLabel('jump')}</Kbd>{t('跳（空中按住滑翔）')}</li>
    <li><Kbd>{keyLabel('interact')}</Kbd>{t('和高亮目标互动，')}<Kbd>{keyLabel('switchTarget')}</Kbd>{t('切换附近目标，')}<Kbd>{keyLabel('pointerSecondary')}</Kbd>{t('直接使用或查看')}</li>
    <li><Kbd>{keyLabel('inventory')}</Kbd>{t('背包与合成，')}<Kbd>{keyLabel('build')}</Kbd>{t('建造，')}<Kbd>{keyLabel('poseMenu')}</Kbd>{t('动作，')}<Kbd>{keyLabel('cycleView')}</Kbd>{t('切换视角，')}<Kbd>{keyLabel('chat')}</Kbd>{t('聊天')}</li>
    <li><Kbd>{keyLabel('haul')}</Kbd>{t('搬运或搭把手，')}<Kbd>{keyLabel('drop')}</Kbd>{t('丢下或放下手中物，')}<Kbd>{keyLabel('inspect')}</Kbd>{t('查看目标，')}<Kbd>{keyLabel('distress')}</Kbd>{t('倒地呼救')}</li>
  </ul>
);

const OverviewGuide = () => (
  <ul className="keys">
    <li><Kbd>{keyLabel('move')}</Kbd>{t('飞行，')}<Kbd>{keyLabel('jump')}</Kbd>{t('上升，')}<Kbd>{keyLabel('sprint')}</Kbd>{t('下降')}</li>
    <li><b>{t('拖动')}</b>{t('或点一下画面后用鼠标转视角，')}<Kbd>{keyLabel('cycleView')}</Kbd>{t('切换下一个视角')}</li>
    <li><Kbd>{keyLabel('toggleOverview')}</Kbd>{t('回到 2.5D，')}<Kbd>{keyLabel('build')}</Kbd>{t('建造，')}<Kbd>{keyLabel('inventory')}</Kbd>{t('背包与合成，')}<Kbd>{keyLabel('chat')}</Kbd>{t('聊天')}</li>
  </ul>
);

export const Onboarding = () => {
  const identity = useTownStore((s) => s.identity);
  const cameraMode = useTownStore((s) => s.cameraMode);
  const isTouch = useTownStore((s) => s.controls === 'drag' && typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches);
  const [isOpen, setOpen] = useState(() => !hasSeen());
  if (!isOpen) return null;
  const close = () => {
    try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 隐私模式下不强求 */ }
    setOpen(false);
  };
  return (
    <section className="card onboarding" aria-label={t('新手引导')}>
      <header><strong>{t('欢迎来到 TabTown')}{identity ? t('，{0}', identity.displayName) : ''}</strong>
        <button type="button" className="primary" onClick={close}>{t('知道了')}</button></header>
      <p>{t('没有后端：小镇由在场访客的浏览器共同运行。')}</p>
      {cameraMode === 'overview' ? <OverviewGuide /> : cameraMode === '2.5d' ? <IsoGuide /> : <McGuide />}
      <ul className="keys">
        <li><b>{t('点气泡')}</b>{t('回复正在说话的人')}</li>
      </ul>
      {isTouch && <p className="touch-only">{t('右下角摇杆走动，拖动画面转视角，双指缩放。')}</p>}
      {!isTouch && <p className="hint">{t('当前视角：{0}。按 {1} 可以切换视角，引导会跟着变。', cameraMode === '2.5d' ? '2.5D' : cameraMode === '3d' ? '3D' : cameraMode === '1p' ? t('第一人称') : t('俯瞰'), keyLabel('cycleView'))}</p>}
    </section>
  );
};
