import type { LucideIcon } from 'lucide-react';
import { ChevronRight } from 'lucide-react';

export type Crumb = { label: string; href?: string };

/** Navigation trail: every level before the last is a link (keyboard focusable); the last is the
 *  current page (`aria-current="page"`). `icon` decorates the first level. */
export function Breadcrumb({ items, label, icon: Icon }: { items: Crumb[]; label: string; icon?: LucideIcon }) {
  return <nav className="ui-breadcrumb" aria-label={label}>
    <ol>{items.map((item, index) => {
      const last = index === items.length - 1;
      const content = <>{index === 0 && Icon && <Icon size={15} aria-hidden="true" />}<span>{item.label}</span></>;
      return <li key={index}>
        {index > 0 && <ChevronRight className="ui-breadcrumb-sep" size={14} aria-hidden="true" />}
        {!last && item.href ? <a href={item.href}>{content}</a> : <span className="ui-breadcrumb-current" aria-current={last ? 'page' : undefined}>{content}</span>}
      </li>;
    })}</ol>
  </nav>;
}
