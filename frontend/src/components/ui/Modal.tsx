import { useEffect, useId } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useEnterAnimation } from '../../animations';
import { cx } from './cx';

/** Native <dialog> modal (`placement="side"` opens it as a right-hand drawer): header (icon, title, subtitle, close), scrollable body, sticky footer.
 * `busy` locks the form and blocks Escape while a request runs. */
export function Modal({ title, subtitle, icon, footer, onClose, busy = false, size = 'md', placement = 'center', closeLabel = 'Fermer / Close', children }: {
  title: ReactNode; subtitle?: ReactNode; icon?: ReactNode; footer?: ReactNode; onClose: () => void;
  busy?: boolean; size?: 'sm' | 'md' | 'lg'; placement?: 'center' | 'side'; closeLabel?: string; children: ReactNode;
}) {
  const dialog = useEnterAnimation<HTMLDialogElement>(true, placement === 'side' ? 'drawer' : 'modal');
  const id = useId();
  useEffect(() => {
    const el = dialog.current;
    el?.showModal?.();
    // showModal() focuses the first focusable element (the close button); forms start on their first field.
    el?.querySelector<HTMLElement>('.ui-modal-body input:not([type=hidden]):not([type=file]):not(:disabled), .ui-modal-body select:not(:disabled), .ui-modal-body textarea:not(:disabled)')?.focus();
    return () => el?.close?.();
  }, [dialog]);
  return <dialog ref={dialog} className={cx('ui-modal', 'ui-modal-' + size, placement === 'side' && 'ui-modal-side')} aria-labelledby={id} onCancel={e => { if (busy) e.preventDefault(); else onClose(); }}>
    <header className="ui-modal-head">
      {icon && <span className="ui-modal-icon">{icon}</span>}
      <div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="ui-icon-button ui-icon-button-md" onClick={onClose} disabled={busy} aria-label={closeLabel}><X size={18} aria-hidden="true" /></button>
    </header>
    <div className="ui-modal-body"><fieldset className="ui-modal-fieldset" disabled={busy}>{children}</fieldset></div>
    {footer && <footer className="ui-modal-foot">{footer}</footer>}
  </dialog>;
}
