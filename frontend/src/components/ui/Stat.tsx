import type { ReactNode } from 'react';

/** Small label/value pair for dense cards (e.g. "Collaborateurs · 12"). Group several in `.ui-stats`. */
export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return <div className="ui-stat"><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>;
}
