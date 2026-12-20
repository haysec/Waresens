import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Select } from './Form';

/** "1–25 sur 438" + page buttons (with ellipses) + page-size select. Fully controlled. */
export function Pagination({ page, pageSize, total, onPage, onPageSize, sizes = [25, 50, 100], labels }: {
  page: number; pageSize: number; total: number; onPage: (page: number) => void; onPageSize?: (size: number) => void; sizes?: number[];
  labels: { range: (from: number, to: number, total: number) => string; previous: string; next: string; perPage: string; page: (n: number) => string };
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0, to = Math.min(total, page * pageSize);
  const shown = Array.from(new Set([1, page - 1, page, page + 1, pages])).filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  return <nav className="ui-pagination" aria-label={labels.perPage}>
    <span className="ui-pagination-range">{labels.range(from, to, total)}</span>
    <div className="ui-pagination-pages">
      <button type="button" className="ui-icon-button ui-icon-button-md" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={labels.previous}><ChevronLeft size={16} aria-hidden="true" /></button>
      {shown.map((n, index) => <span key={n} className="ui-pagination-item">
        {index > 0 && n - shown[index - 1] > 1 && <span className="ui-pagination-gap" aria-hidden="true">…</span>}
        <button type="button" className="ui-pagination-page" aria-current={n === page ? 'page' : undefined} aria-label={labels.page(n)} onClick={() => onPage(n)}>{n}</button>
      </span>)}
      <button type="button" className="ui-icon-button ui-icon-button-md" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={labels.next}><ChevronRight size={16} aria-hidden="true" /></button>
    </div>
    {onPageSize && <Select size="sm" aria-label={labels.perPage} value={pageSize} onChange={e => onPageSize(Number(e.target.value))}
      options={sizes.map(n => ({ value: n, label: `${n} / page` }))} />}
  </nav>;
}
