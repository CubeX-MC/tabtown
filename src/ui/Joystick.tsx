import { useEffect, useRef, type PointerEvent } from 'react';
import { useTown } from '../app/context';

const RADIUS = 46;

/** 触控摇杆：直接写入主控的非响应式输入，不触发渲染；仅在触屏设备显示（见 CSS） */
export const Joystick = () => {
  const town = useTown();
  const knob = useRef<HTMLDivElement>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  const set = (x: number, y: number) => {
    Object.assign(town.joystick, { x: x / RADIUS, y: -y / RADIUS });
    if (knob.current) knob.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  useEffect(() => () => void Object.assign(town.joystick, { x: 0, y: 0 }), [town]);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    origin.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };
  const onMove = (e: PointerEvent) => {
    if (!origin.current) return;
    const [dx, dy] = [e.clientX - origin.current.x, e.clientY - origin.current.y];
    const scale = Math.min(1, RADIUS / (Math.hypot(dx, dy) || 1));
    set(dx * scale, dy * scale);
  };
  const onEnd = () => {
    origin.current = null;
    set(0, 0);
  };
  return (
    <div className="joystick" aria-hidden="true" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}>
      <div ref={knob} />
    </div>
  );
};
