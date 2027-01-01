import { useEffect, useRef, type ReactNode } from 'react';
import { patchTown } from '../state/useTownStore';
import { t } from '../i18n';
import { keyLabel } from '../state/keymap';
import { registerDialog } from './topDialog';

export const closePanel = () => patchTown({ panel: 'none' });

/** 原生 <dialog>：自带焦点圈定与 Esc 关闭 */
export const Modal = ({ title, children, onClose = closePanel }: { title: string; children: ReactNode; onClose?: () => void }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    const unregister = registerDialog(element);
    return () => {
      unregister();
      element.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === dialog.current && onClose()}
    >
      <div className="modal-body">
        <header>
          <h2>{title}</h2>
          <button type="button" className="panel-close-btn" onClick={onClose} aria-label={t('关闭')}>
            <span className="close-x" aria-hidden="true">×</span>
            <kbd>{keyLabel('cancel')}</kbd>
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
};
