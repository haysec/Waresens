import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check, MoreHorizontal } from 'lucide-react';
import { useEnterAnimation } from '../../animations';
import { cx } from './cx';

export type MenuItem = { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean; separatorBefore?: boolean;
  /** Single-choice item (e.g. a language): rendered as menuitemradio with a check when true. */ checked?: boolean; lang?: string };

/** "•••" dropdown menu. Closes on outside click, Escape or selection; focuses the first item on open.
 *  `trigger` replaces the icon with custom content (e.g. avatar + name for the user menu), styled by
 *  `triggerClassName`; `header` adds a non-interactive block above the items. */
export function Menu({ label, items, icon: Icon = MoreHorizontal, align = 'end', trigger, triggerClassName, header, disabled }: {
  label: string; items: MenuItem[]; icon?: LucideIcon; align?: 'start' | 'end'; trigger?: ReactNode; triggerClassName?: string; header?: ReactNode; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), list = useEnterAnimation<HTMLDivElement>(open, 'popover');
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside); document.addEventListener('keydown', key);
    list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); };
  }, [open, list]);
  return <div className="ui-menu" ref={root}>
    <button type="button" className={trigger ? cx('ui-menu-trigger', triggerClassName) : 'ui-icon-button ui-icon-button-md'} aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled} onClick={() => setOpen(v => !v)}>
      {trigger ?? <Icon size={17} aria-hidden="true" />}</button>
    {open && <div className={cx('ui-menu-list', 'ui-menu-' + align)} role="menu" ref={list}>
      {header && <div className="ui-menu-header">{header}</div>}
      {items.map(item => <div key={item.label} className="ui-menu-group">
        {item.separatorBefore && <span className="ui-menu-sep" role="separator" />}
        <button role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} lang={item.lang} type="button"
          className={cx(item.danger && 'is-danger', item.checked && 'is-checked')} disabled={item.disabled} onClick={() => { setOpen(false); item.onSelect(); }}>
          {item.icon && <item.icon size={15} aria-hidden="true" />}{item.label}
          {item.checked && <Check className="ui-menu-check" size={15} aria-hidden="true" />}
        </button>
      </div>)}
    </div>}
  </div>;
}
