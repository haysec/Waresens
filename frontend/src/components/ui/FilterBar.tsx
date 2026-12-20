import type { ReactNode } from 'react';
import { Search } from 'lucide-react';

/** Toolbar grouping search + filters, with a result count (and optional `actions`, e.g. a reset
 * button) aligned right; that meta area wraps onto its own line when the filters need the width. */
export function FilterBar({ children, count, actions }: { children: ReactNode; count?: ReactNode; actions?: ReactNode }) {
  return <div className="ui-filter-bar" role="search">{children}
    {(count != null || actions) && <div className="ui-filter-meta">{count != null && <span className="ui-filter-count" aria-live="polite">{count}</span>}{actions}</div>}
  </div>;
}

/** Keeps related filters together when the toolbar wraps (e.g. a "from → to" date range). */
export function FilterGroup({ children, label }: { children: ReactNode; label?: string }) {
  return <div className="ui-filter-group" role="group" aria-label={label}>{children}</div>;
}

export function SearchInput({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  return <label className="ui-search"><Search size={16} aria-hidden="true" />
    <input className="ui-control" aria-label={label} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} /></label>;
}

/** Segmented control (mutually exclusive toggle buttons), e.g. a sort selector. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; label: string; options: { value: T; label: ReactNode }[] }) {
  return <div className="ui-segmented" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}
