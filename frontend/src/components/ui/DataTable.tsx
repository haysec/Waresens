import type { ReactNode } from 'react';
import { cx } from './cx';
import { Skeleton } from './Skeleton';

/** Column of a DataTable. On narrow screens rows become cards; `mobile` places each cell:
 *  - "primary": the identity line (left of the actions)
 *  - "actions": top-right of the card
 *  - "meta": inline badges under the identity line (default)
 *  - "full": its own line under the badges
 *  - "hidden": not shown on mobile */
export type Column<T> = {
  id: string; header: ReactNode; cell: (row: T) => ReactNode; className?: string;
  mobile?: 'primary' | 'actions' | 'meta' | 'full' | 'hidden'; srOnlyHeader?: boolean;
};

export function DataTable<T>({ columns, rows, rowKey, rowClassName, empty, footer, label, loading, skeletonRows = 6, onRowClick }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string | number; rowClassName?: (row: T) => string | false | undefined;
  empty?: ReactNode; footer?: ReactNode; label?: string;
  /** Shows skeleton rows instead of `rows`/`empty`. */
  loading?: boolean; skeletonRows?: number;
  /** Makes the whole row clickable (mouse convenience; keep a real button in a cell for keyboard users). */
  onRowClick?: (row: T) => void;
}) {
  if (!loading && !rows.length) return <>{empty}</>;
  return <>
    <table className="ui-table" aria-label={label} aria-busy={loading || undefined}>
      <thead><tr>{columns.map(column => <th key={column.id} scope="col">{column.srOnlyHeader ? <span className="sr-only">{column.header}</span> : column.header}</th>)}</tr></thead>
      <tbody>{loading
        ? Array.from({ length: skeletonRows }, (_, index) => <tr key={index} className="ui-table-row ui-table-skeleton">
            {columns.map(column => <td key={column.id} className={'ui-cell-' + (column.mobile || 'meta')}><Skeleton width={column.mobile === 'actions' ? 28 : '70%'} /></td>)}
          </tr>)
        : rows.map(row => <tr key={rowKey(row)} className={cx('ui-table-row', onRowClick && 'is-clickable', rowClassName?.(row))} data-reveal
            onClick={onRowClick ? event => { if (!(event.target as HTMLElement).closest('button,a,input,select,label')) onRowClick(row); } : undefined}>
            {columns.map(column => <td key={column.id} className={cx('ui-cell-' + (column.mobile || 'meta'), column.className)}>{column.cell(row)}</td>)}
          </tr>)}</tbody>
    </table>
    {footer && <div className="ui-table-foot">{footer}</div>}
  </>;
}
