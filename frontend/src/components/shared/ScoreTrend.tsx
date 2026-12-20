import { BarChart3 } from 'lucide-react';
import type { Lang } from '../../types';
import { dateLocale } from '../../languages';
import { EmptyState } from '../ui';
import { t } from '../../i18n';

type Point = { period?: string; month?: string; average_score: number | null; attempts?: number };

/** Average score per month as a minimal column chart (scale 0–100 %), with the number of graded attempts
 *  under each month. Months without attempts keep their slot, shown as an empty track. */
export function ScoreTrend({ points, lang }: { points: Point[]; lang: Lang }) {
  if (!points.some(point => point.average_score != null))
    return <EmptyState compact icon={BarChart3} title={t(lang, 'managerPages.noTrendYet')} description={t(lang, 'managerPages.noTrendYetHint')} />;
  const month = (value: string) => {
    const [year, number] = value.split('-').map(Number);
    return Number.isFinite(year) && Number.isFinite(number) ? new Date(year, number - 1, 15).toLocaleDateString(dateLocale(lang), { month: 'short' }) : value;
  };
  return <figure className="ui-trend" aria-label={t(lang, 'management.scoreTrend')}>
    <div className="ui-trend-grid" aria-hidden="true"><span>100 %</span><span>50 %</span><span>0 %</span></div>
    <div className="ui-trend-bars">{points.map((point, index) => {
      const label = point.period || point.month || '';
      return <div key={index} className="ui-trend-col">
        <b>{point.average_score == null ? '—' : Math.round(point.average_score) + ' %'}</b>
        <div className="ui-trend-track"><span style={{ height: (point.average_score == null ? 0 : Math.max(2, point.average_score)) + '%' }} /></div>
        <small>{month(label)}{point.attempts != null && <em>{t(lang, 'managerPages.attempts', { count: point.attempts })}</em>}</small>
      </div>;
    })}</div>
  </figure>;
}
