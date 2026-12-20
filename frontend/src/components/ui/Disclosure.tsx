import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** Collapsible section built on native <details> (keyboard and screen-reader support for free). */
export function Disclosure({ summary, children, defaultOpen }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return <details className="ui-disclosure" open={defaultOpen}>
    <summary><ChevronRight size={15} aria-hidden="true" />{summary}</summary>
    <div className="ui-disclosure-body">{children}</div>
  </details>;
}
