import { useState } from 'react';
import { useTownStore } from '../state/useTownStore';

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
    <section className="card onboarding" aria-label="新手引导">
      <header><strong>欢迎来到 TabTown{identity ? `，${identity.displayName}` : ''}</strong>
        <button type="button" className="primary" onClick={close}>知道了</button></header>
      <p>没有后端：小镇由在场访客的浏览器共同运行。</p>
      <ul className="keys">
        <li>{isMouseLook ? <><b>点一下画面</b>鼠标直接转视角，<kbd>Esc</kbd> 松开</> : <><b>拖动</b>旋转视角，点地面走过去</>}</li>
        <li><kbd>W A S D</kbd>走动，连按两下 <kbd>W</kbd> 奔跑</li>
        <li><kbd>空格</kbd>跳，<kbd>Shift</kbd>蹲，<kbd>V</kbd>切换第一人称</li>
        <li><kbd>E</kbd>使用、坐下，<kbd>X</kbd>动作，<kbd>B</kbd>建造，回车聊天</li>
      </ul>
      <p className="touch-only">右下角摇杆走动，拖动画面转视角，双指缩放。</p>
    </section>
  );
};
