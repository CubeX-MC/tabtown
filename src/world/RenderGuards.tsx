import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { useTown } from '../app/context';
import { showToast } from '../state/useTownStore';
import { t } from '../i18n';

const INFERENCE_FRAME_MS = 1000 / 30;
/** rAF 时间戳略有抖动，留出余量避免 60Hz 屏幕上掉到 20 帧 */
const FRAME_SLACK_MS = 2;
const RESTORE_TIMEOUT_MS = 3_000;

/** 本地模型生成期间挂载：画布处于 demand 模式，由这里以 30 帧触发渲染 */
export const FrameGovernor = () => {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let handle = 0;
    let last = 0;
    const loop = (now: number) => {
      handle = requestAnimationFrame(loop);
      if (now - last < INFERENCE_FRAME_MS - FRAME_SLACK_MS) return;
      last = now;
      invalidate();
    };
    handle = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(handle);
  }, [invalidate]);
  return null;
};

const SAMPLE_MS = 2_000;
const SLOW_FPS = 48;
const DPR_STEP = 0.8;
export const MIN_DPR = 0.7;
/** 采样被拉长说明页面在后台或刚卡顿过，这一段不作数 */
const MAX_SAMPLE_MS = SAMPLE_MS * 1.5;

/** 连续两个采样窗口都跟不上时调低渲染分辨率。只降不升，避免来回切换造成闪烁；重新载入后从头评估 */
export const AdaptiveResolution = ({ onSlow }: { onSlow: (step: number) => void }) => {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
  });
  useEffect(() => {
    let since = performance.now();
    let slow = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      const elapsed = now - since;
      const fps = (frames.current * 1000) / elapsed;
      since = now;
      frames.current = 0;
      if (document.hidden || elapsed > MAX_SAMPLE_MS || fps === 0) {
        slow = 0;
        return;
      }
      slow = fps < SLOW_FPS ? slow + 1 : 0;
      if (slow < 2) return;
      slow = 0;
      onSlow(DPR_STEP);
    }, SAMPLE_MS);
    return () => clearInterval(timer);
  }, [onSlow]);
  return null;
};

/** 显卡上下文丢失保护：世界状态都在画布之外，恢复或重建画布即可无损继续 */
export const GpuGuard = ({ onUnrecoverable }: { onUnrecoverable: () => void }) => {
  const town = useTown();
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onLost = (event: Event) => {
      event.preventDefault(); // 允许浏览器稍后恢复上下文
      showToast(town.releaseGpu() ? t('显存不足，已停用本地模型，正在恢复画面') : t('画面中断，正在恢复'));
      clearTimeout(timer);
      timer = setTimeout(onUnrecoverable, RESTORE_TIMEOUT_MS);
    };
    const onRestored = () => {
      clearTimeout(timer);
      showToast(t('画面已恢复'));
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    };
  }, [canvas, town, onUnrecoverable]);
  return null;
};
