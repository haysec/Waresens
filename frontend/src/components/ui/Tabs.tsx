import { useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from './cx';

export type TabItem<T extends string> = { id: T; label: ReactNode; icon?: LucideIcon; count?: number };

/** Page-level tabs (role="tablist"): arrow keys, Home and End move between tabs. Render the active
 *  panel yourself with `tabPanelProps(idBase, value)` so the tab and its panel stay linked. */
export function Tabs<T extends string>({ items, value, onChange, label, idBase }: {
  items: TabItem<T>[]; value: T; onChange: (value: T) => void; label: string; idBase: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  function key(event: React.KeyboardEvent, index: number) {
    const last = items.length - 1;
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    onChange(items[next].id);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  return <div className="ui-tabs" role="tablist" aria-label={label} ref={list}>
    {items.map((item, index) => {
      const selected = item.id === value;
      return <button key={item.id} type="button" role="tab" id={idBase + '-tab-' + item.id} aria-selected={selected}
        aria-controls={idBase + '-panel-' + item.id} tabIndex={selected ? 0 : -1} className={cx('ui-tab', selected && 'is-selected')}
        onClick={() => onChange(item.id)} onKeyDown={event => key(event, index)}>
        {item.icon && <item.icon size={16} aria-hidden="true" />}<span>{item.label}</span>
        {item.count != null && <span className="ui-tab-count">{item.count}</span>}
      </button>;
    })}
  </div>;
}

export function tabPanelProps(idBase: string, value: string) {
  return { role: 'tabpanel' as const, id: idBase + '-panel-' + value, 'aria-labelledby': idBase + '-tab-' + value, tabIndex: 0 };
}
