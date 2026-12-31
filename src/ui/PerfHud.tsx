import { useEffect, useState } from 'react';
import { perfSnapshot } from '../state/perfSampler';
import { t } from '../i18n';

/** 页面带 ?perf=1 时显示的只读性能面板；平时不挂载，零额外开销。 */
export const perfEnabled = (): boolean => {
  try {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perf');
  } catch {
    return false;
  }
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
