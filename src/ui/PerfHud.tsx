import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { actors } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

/** 页面带 ?perf=1 时显示的只读性能面板；平时不挂载，零额外开销。 */
export const perfEnabled = (): boolean => {
  try {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perf');
  } catch {
    return false;
  }
};

export interface PerfSnapshot {
  fps: number;
  frameMs: number;
  worstMs: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  geometries: number;
  textures: number;
  actors: number;
  artifacts: number;
}

export const perfSnapshot: PerfSnapshot = {
  fps: 0, frameMs: 0, worstMs: 0, drawCalls: 0, triangles: 0, programs: 0, geometries: 0, textures: 0, actors: 0, artifacts: 0,
};

const SAMPLE_MS = 500;

/** 在 Canvas 内采样帧率与 WebGLRenderer.info；只写模块对象，不触发 React 渲染。 */
export const PerfSampler = () => {
  const gl = useThree((s) => s.gl);
  const [sample] = useState(() => ({ last: performance.now(), since: performance.now(), frames: 0, worst: 0 }));
  useFrame(() => {
    const now = performance.now();
    const gap = now - sample.last;
    sample.last = now;
    // 标签页切回来后第一帧的 gap 很大，重新开始采样以免污染数字
    if (gap > 2000) {
      sample.since = now;
      sample.frames = 0;
      sample.worst = 0;
      return;
    }
    sample.frames += 1;
    if (gap > sample.worst) sample.worst = gap;
    const elapsed = now - sample.since;
    if (elapsed < SAMPLE_MS) return;
    perfSnapshot.fps = Math.round((sample.frames * 1000) / elapsed);
    perfSnapshot.frameMs = Number((elapsed / sample.frames).toFixed(1));
    perfSnapshot.worstMs = Number(sample.worst.toFixed(1));
    const info = gl.info;
    perfSnapshot.drawCalls = info.render.calls;
    perfSnapshot.triangles = info.render.triangles;
    perfSnapshot.programs = info.programs?.length ?? 0;
    perfSnapshot.geometries = info.memory.geometries;
    perfSnapshot.textures = info.memory.textures;
    perfSnapshot.actors = actors.size;
    perfSnapshot.artifacts = useTownStore.getState().artifacts.length;
    sample.since = now;
    sample.frames = 0;
    sample.worst = 0;
  });
  return null;
};

const REFRESH_MS = 500;

/** 画布外的 DOM 面板；只读 perfSnapshot，按固定频率刷新。 */
export const PerfHud = () => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  void tick;
  const s = perfSnapshot;
  const num = (n: number) => Math.round(n).toLocaleString('en-US');
  return (
    <div className="perf-hud" role="status" aria-label={t('性能统计')} data-testid="perf-hud">
      <strong>{t('性能统计')}</strong>
      <span>{t('帧率')} {s.fps} fps</span>
      <span>{t('帧时间')} {s.frameMs.toFixed(1)} ms（{t('最慢帧')} {s.worstMs.toFixed(1)} ms）</span>
      <span>{t('绘制调用')} {num(s.drawCalls)} · {t('三角形')} {num(s.triangles)}</span>
      <span>{t('着色器')} {s.programs} · {t('几何体')} {s.geometries} · {t('纹理')} {s.textures}</span>
      <span>{t('角色')} {s.actors} · {t('场景物件')} {s.artifacts}</span>
    </div>
  );
};
