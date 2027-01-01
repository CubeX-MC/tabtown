/** 面板代码还没下载完（或下载失败）时，面板自己的 Esc 监听还不存在，由这里统一收尾。 */
import { useEffect } from 'react';
import { patchTown } from '../state/useTownStore';

export const closeOpenPanels = (): void => patchTown({
  panel: 'none',
  inspectedRelicId: null,
  isArchiveMintOpen: false,
  mediaStationId: null,
  stationModalId: null,
  containerModalId: null,
  isChronicleOpen: false,
  postcard: null,
});

/** 挂载期间按 Esc 就取消打开；用捕获阶段，保证先于其它热键。 */
export const useEscapeToClose = (close: () => void): void => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);
};

/** 放进加载占位里：占位显示多久，Esc 就管用多久。 */
export const EscapeCancelsLoading = (): null => {
  useEscapeToClose(closeOpenPanels);
  return null;
};
