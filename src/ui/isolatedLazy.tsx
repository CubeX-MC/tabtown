/**
 * 带独立兜底的 React.lazy：某个面板下载失败或渲染出错时，只影响这个面板，不再把整个小镇换成错误页。
 * 不提供“重试”：浏览器会记住下载失败的模块，同一页面里再 import 不会重新下载，只有刷新有用。
 */
import { Component, createElement, lazy, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { t } from '../i18n';
import { closeOpenPanels, useEscapeToClose } from './openPanels';

const PanelFailure = ({ onClose }: { onClose: () => void }) => {
  useEscapeToClose(onClose);
  return (
    <div className="card panel-failure" role="alert" data-testid="panel-failure">
      <strong>{t('这个面板没能打开')}</strong>
      <p className="hint">{t('可能是网络断了，或者小镇刚更新过。刷新页面就能恢复，背包和进度都在。')}</p>
      <div className="row wrap">
        <button type="button" className="primary" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
        <button type="button" onClick={onClose}>{t('关闭')}</button>
      </div>
    </div>
  );
};

interface PanelBoundaryState {
  status: 'ok' | 'failed' | 'closed';
}

class PanelBoundary extends Component<{ children: ReactNode }, PanelBoundaryState> {
  state: PanelBoundaryState = { status: 'ok' };

  static getDerivedStateFromError(): PanelBoundaryState {
    return { status: 'failed' };
  }

  componentDidCatch(error: Error): void {
    console.warn('[panel] 面板没能打开', error);
  }

  private close = (): void => {
    closeOpenPanels();
    this.setState({ status: 'closed' });
  };

  render(): ReactNode {
    if (this.state.status === 'closed') return null;
    if (this.state.status === 'failed') return <PanelFailure onClose={this.close} />;
    return this.props.children;
  }
}

// 与 React.lazy 的签名一致（它也用 any），面板自己的 props 类型由 ComponentProps<C> 还原。
export const isolatedLazy = <C extends ComponentType<any>>(load: () => Promise<{ default: C }>): ComponentType<ComponentProps<C>> => {
  const Panel = lazy(load) as unknown as ComponentType<ComponentProps<C>>;
  return function IsolatedPanel(props: ComponentProps<C>) {
    return <PanelBoundary>{createElement(Panel, props)}</PanelBoundary>;
  };
};
