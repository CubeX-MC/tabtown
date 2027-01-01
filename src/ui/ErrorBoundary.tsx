/**
 * P1-2：防白屏底座。
 * - `ErrorBoundary`：React 渲染异常时展示可读说明与「重试」，根部与 TownCanvas 外各一层。
 * - `probeWebGL` / `WebGLUnavailable`：启动前探测 WebGL，不可用时给出中英双语说明、
 *   开启硬件加速的步骤与「重试」按钮。
 */
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n';

interface CanvasLike {
  getContext: (contextId: string) => unknown;
}

/** 可注入画布工厂的纯探测函数（单测用），永不抛出。 */
export const probeWebGLWith = (createCanvas: () => CanvasLike | null | undefined): boolean => {
  try {
    const canvas = createCanvas();
    if (!canvas) return false;
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
  } catch {
    return false;
  }
};

/** 在创建小镇客户端之前检查浏览器能否给出 WebGL 上下文。 */
export const probeWebGL = (): boolean => {
  if (typeof document === 'undefined') return true;
  return probeWebGLWith(() => document.createElement('canvas'));
};

export const WebGLUnavailable = ({ onRetry }: { onRetry: () => void }) => (
  <main className="splash webgl-fallback" role="alert">
    <h1>{t('无法启动 3D 画面')}</h1>
    <p>{t('这个浏览器现在没有可用的 WebGL，小镇的 3D 场景画不出来。你的背包和存档没有丢失。')}</p>
    <h2>{t('怎么打开硬件加速')}</h2>
    <ol className="webgl-steps">
      <li>{t('Chrome / Edge：设置 → 系统 → 打开“使用图形加速（可用时）”，然后完全退出并重启浏览器。')}</li>
      <li>{t('Firefox：设置 → 常规 → 性能 → 取消“使用推荐的性能设置”，勾选“使用硬件加速（可用时）”。')}</li>
      <li>{t('Safari：设置 → 高级 → 打开“显示网页开发者功能”，在“实验性功能”里确认 WebGL 已开启。')}</li>
      <li>{t('如果是在远程桌面或虚拟机里，请确认显卡驱动已安装，或换一台设备再试。')}</li>
    </ol>
    <p className="hint">{t('改好后点“重试”；仍然不行可以刷新页面，或换用最新版 Chrome / Edge / Firefox。')}</p>
    <div className="row wrap">
      <button type="button" className="primary" onClick={onRetry}>{t('重试')}</button>
      <button type="button" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
    </div>
  </main>
);

interface ErrorBoundaryProps {
  children: ReactNode;
  /** 根级还是画布级（只影响文案）。 */
  scope?: 'app' | 'canvas';
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary]', this.props.scope ?? 'app', error, info.componentStack);
  }

  private retry = (): void => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    const isCanvas = this.props.scope === 'canvas';
    return (
      <div className={isCanvas ? 'splash canvas-error' : 'splash'} role="alert">
        <h1>{isCanvas ? t('3D 画面出了点问题') : t('页面出了点问题')}</h1>
        <p>{isCanvas ? t('小镇的场景渲染中断了，你的物品和进度还在。') : t('小镇界面遇到了一个没预料到的错误，你的存档还在本机。')}</p>
        <p className="hint">{this.state.error.message}</p>
        <div className="row wrap">
          <button type="button" className="primary" onClick={this.retry}>{t('重试')}</button>
          <button type="button" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
        </div>
      </div>
    );
  }
}

/** 状态型包装：探测失败时展示说明页，点「重试」重新探测。 */
export const WebGLBoundary = ({ children }: { children: ReactNode }) => {
  const [supported, setSupported] = useState(() => probeWebGL());
  if (!supported) return <WebGLUnavailable onRetry={() => setSupported(probeWebGL())} />;
  return <>{children}</>;
};
