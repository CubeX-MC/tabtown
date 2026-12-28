import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { useTown } from '../app/context';
import { showToast } from '../state/useTownStore';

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

/** 显卡上下文丢失保护：世界状态都在画布之外，恢复或重建画布即可无损继续 */
export const GpuGuard = ({ onUnrecoverable }: { onUnrecoverable: () => void }) => {
  const town = useTown();
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onLost = (event: Event) => {
      event.preventDefault(); // 允许浏览器稍后恢复上下文
      showToast(town.releaseGpu() ? '显存不足，已停用本地模型，正在恢复画面' : '画面中断，正在恢复');
      clearTimeout(timer);
      timer = setTimeout(onUnrecoverable, RESTORE_TIMEOUT_MS);
    };
    const onRestored = () => {
      clearTimeout(timer);
      showToast('画面已恢复');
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
