import { useState } from 'react';
import { useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

const ONBOARD_KEY = 'tabtown-onboarded-v2';
const hasSeen = () => { try { return !!localStorage.getItem(ONBOARD_KEY); } catch { return false; } };

export const Onboarding = () => {
  const identity = useTownStore((s) => s.identity);
  const isMouseLook = useTownStore((s) => s.controls === 'mc');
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
      <ul className="keys">
        <li>{isMouseLook ? <><b>{t('点一下画面')}</b>{t('鼠标直接转视角，')}<kbd>Esc</kbd>{' '}{t('松开')}</> : <><b>{t('拖动')}</b>{t('旋转视角，点地面走过去')}</>}</li>
        <li><kbd>W A S D</kbd>{t('走动，连按两下')}{' '}<kbd>W</kbd>{' '}{t('奔跑')}</li>
        <li><kbd>{t('空格')}</kbd>{t('跳（空中按住滑翔），')}<kbd>Shift</kbd>{t('冲刺，')}<kbd>Ctrl / C</kbd>{t('蹲，')}<kbd>V</kbd>{t('切换第一人称')}</li>
        <li><kbd>E</kbd>{t('使用、坐下，')}<kbd>F</kbd>{t('吃或使用手中物品，')}<kbd>X</kbd>{t('动作，')}<kbd>B</kbd>{t('建造，回车聊天')}</li>
        <li><b>{t('点气泡')}</b>{t('回复正在说话的人')}</li>
      </ul>
      <p className="touch-only">{t('右下角摇杆走动，拖动画面转视角，双指缩放。')}</p>
    </section>
  );
};
