import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { useTown } from '../app/context';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';
import { MAX_PERF_REDUCTION, PERF_MIN_DPR, perfRuntimeAt } from './perfQuality';
import { PROFILES } from './quality';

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

const WINDOW_MS = 1_500;
const SLOW_FPS = 50;
const RECOVER_FPS = 58;
const SLOW_WINDOWS = 2;
const FAST_WINDOWS = 3;
const MIN_DEGRADE_GAP_MS = 2_000;
const MIN_RECOVER_GAP_MS = 6_000;

/**
 * 自适应性能调节器：滚动 1.5s 采样帧率，先降标签/LOD 预算，再降 DPR/装饰，
 * 通过运行时 perf 档位叠加在用户画质档位之上；不改变 Canvas key、不重建画布。
 * 连续有富余时逐级回升（回升更慢，避免来回抖动）。
 */
export const PerformanceGovernor = () => {
  const gl = useThree((s) => s.gl);
  const setDpr = useThree((s) => s.setDpr);
  const monitor = useRef({ last: performance.now(), since: performance.now(), frames: 0, slow: 0, fast: 0, lastChange: -Infinity });
  useFrame(() => {
    const state = useTownStore.getState();
    const m = monitor.current;
    const now = performance.now();
    const gap = now - m.last;
    m.last = now;
    // 推理限帧（demand 30fps）、后台标签页或长时间停顿不参与评估
    if (state.isInferring || (typeof document !== 'undefined' && document.hidden) || gap > 1000) {
      m.since = now; m.frames = 0; m.slow = 0; m.fast = 0;
      return;
    }
    if (gap <= 0) return;
    m.frames += 1;
    const elapsed = now - m.since;
    if (elapsed < WINDOW_MS) return;
    const fps = (m.frames * 1000) / elapsed;
    m.since = now;
    m.frames = 0;
    const perf = state.perf;
    if (!perf) return;
    if (fps < SLOW_FPS) { m.slow += 1; m.fast = 0; } else if (fps > RECOVER_FPS) { m.fast += 1; m.slow = 0; } else { m.slow = 0; m.fast = 0; }
    if (m.slow >= SLOW_WINDOWS && perf.reduction < MAX_PERF_REDUCTION && now - m.lastChange >= MIN_DEGRADE_GAP_MS) {
      m.slow = 0; m.fast = 0; m.lastChange = now;
      patchTown({ perf: perfRuntimeAt(perf.reduction + 1) });
    } else if (m.fast >= FAST_WINDOWS && perf.reduction > 0 && now - m.lastChange >= MIN_RECOVER_GAP_MS) {
      m.slow = 0; m.fast = 0; m.lastChange = now;
      patchTown({ perf: perfRuntimeAt(perf.reduction - 1) });
    }
  });
  const perf = useTownStore((s) => s.perf);
  const level = useTownStore((s) => s.quality.level);
  const profile = PROFILES[level];
  useEffect(() => {
    const base = Math.min(window.devicePixelRatio || 1, profile.maxDpr);
    const next = Math.max(PERF_MIN_DPR, base * perf.dprScale);
    if (Math.abs(gl.getPixelRatio() - next) > 0.01) setDpr(next);
  }, [gl, setDpr, perf.dprScale, profile]);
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