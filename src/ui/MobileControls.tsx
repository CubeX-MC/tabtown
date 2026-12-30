import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTown } from '../app/context';
import { interact } from '../app/interact';
import { normalizeJoystickVector } from '../state/ux';
import { patchTown, useTownStore } from '../state/useTownStore';
import { useNearbyPrompt } from './PlayOverlay';
import { t } from '../i18n';

const JOYSTICK_RADIUS = 44;

const useIsTouchLayout = (): boolean => {
  const pref = useTownStore((s) => s.touchPref);
  const [detected, setDetected] = useState(() => {
    if (typeof window === 'undefined') return false;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const narrow = window.innerWidth <= 768;
    return coarse || narrow;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia?.('(pointer: coarse)');
    const update = () => setDetected(Boolean(mq?.matches) || window.innerWidth <= 768);
    window.addEventListener('resize', update);
    mq?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      mq?.removeEventListener?.('change', update);
    };
  }, []);

  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return detected;
};

/** Adaptive mobile/tablet controls: Left virtual joystick + Right thumb ergonomic action cluster. */
export const MobileControls = () => {
  const visible = useIsTouchLayout();
  const town = useTown();
  const prompt = useNearbyPrompt();
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isChatOpen = useTownStore((s) => s.isChatSheetOpen);
  const leadingHaul = useTownStore((s) => s.activeHauls.find((h) => h.leaderId === town.peerId));
  const knobRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const pointerIdRef = useRef<number | null>(null);

  const resetStick = () => {
    originRef.current = null;
    pointerIdRef.current = null;
    town.joystick.x = 0;
    town.joystick.y = 0;
    town.body.controls.isRunning = false;
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    if (ringRef.current) ringRef.current.dataset.sprint = '0';
  };

  useEffect(() => resetStick, [town]);

  if (!visible || isChatOpen || isBuilding) return null;

  const onStickDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    originRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  const onStickMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!originRef.current || pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    const res = normalizeJoystickVector(
      e.clientX - originRef.current.x,
      e.clientY - originRef.current.y,
      JOYSTICK_RADIUS,
    );
    town.joystick.x = res.x;
    town.joystick.y = res.y;
    town.body.controls.isRunning = res.isSprinting;
    if (knobRef.current) knobRef.current.style.transform = `translate(${res.knobX}px, ${res.knobY}px)`;
    if (ringRef.current) ringRef.current.dataset.sprint = res.isSprinting ? '1' : '0';
  };

  const onStickEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current === e.pointerId) resetStick();
  };

  const leap = () => {
    town.touch();
    town.body.jump();
    town.body.controls.isGliding = true;
  };
  const land = () => {
    town.body.controls.isGliding = false;
  };

  return (
    <div className="mobile-controls" aria-hidden="false">
      {leadingHaul && (
        <div className="mobile-haul-bar card" role="toolbar" aria-label={t('搬运旋转控制')}>
          <button
            type="button"
            className="mobile-haul-btn"
            aria-label={t('左转')}
            onClick={() => town.rotateHaul(Math.PI / 4)}
          >
            {t('↺ 左转')}
          </button>
          <button
            type="button"
            className="mobile-haul-btn"
            aria-label={t('右转')}
            onClick={() => town.rotateHaul(-Math.PI / 4)}
          >
            {t('↻ 右转')}
          </button>
          <button
            type="button"
            className="mobile-haul-btn"
            aria-label={t('对齐')}
            onClick={() => town.snapHaulFacing()}
          >
            {t('⊞ 对齐')}
          </button>
          <button
            type="button"
            className="mobile-haul-btn primary"
            aria-label={t('放下')}
            onClick={() => town.finishHaul(leadingHaul.artifactId)}
          >
            {t('放下')}
          </button>
        </div>
      )}

      {/* Left Thumb Zone: Floating Translucent Virtual Joystick */}
      <div
        ref={ringRef}
        className="mobile-joystick"
        data-sprint="0"
        aria-label={t('虚拟摇杆')}
        onPointerDown={onStickDown}
        onPointerMove={onStickMove}
        onPointerUp={onStickEnd}
        onPointerCancel={onStickEnd}
      >
        <div ref={knobRef} className="mobile-joystick-knob" />
      </div>

      {/* Right Thumb Zone: Ergonomic >= 44x44px Action Cluster */}
      <div className="mobile-action-cluster">
        {!leadingHaul && prompt && (
          <button
            type="button"
            className="mobile-action-btn primary contextual"
            aria-label={prompt.text}
            onClick={() => interact(town)}
          >
            <span className="m-ico">{prompt.icon}</span>
            <span className="m-lbl">{prompt.shortLabel}</span>
          </button>
        )}
        <button
          type="button"
          className="mobile-action-btn"
          aria-label={t('跳')}
          onClick={(e) => e.detail === 0 && town.body.jump()}
          onPointerDown={leap}
          onPointerUp={land}
          onPointerCancel={land}
          onPointerLeave={land}
        >
          <span className="m-ico">↑</span>
          <span className="m-lbl">{t('跳')}</span>
        </button>
        <button
          type="button"
          className={`mobile-action-btn ${isBuilding ? 'active' : ''}`}
          aria-pressed={isBuilding}
          aria-label={t('建造')}
          onClick={() => patchTown((s) => ({ isBuilding: !s.isBuilding }))}
        >
          <span className="m-ico">🧱</span>
          <span className="m-lbl">{t('建造')}</span>
        </button>
        <button
          type="button"
          className={`mobile-action-btn ${isChatOpen ? 'active' : ''}`}
          aria-pressed={isChatOpen}
          aria-label={t('聊天')}
          onClick={() => patchTown((s) => ({ isChatSheetOpen: !s.isChatSheetOpen }))}
        >
          <span className="m-ico">💬</span>
          <span className="m-lbl">{t('聊天')}</span>
        </button>
      </div>
    </div>
  );
};
