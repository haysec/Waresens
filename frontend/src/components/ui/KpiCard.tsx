import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useCountUp } from '../../animations';
import { IconTile } from './IconTile';
import { ProgressBar } from './ProgressBar';
import { Sparkline } from './Sparkline';
import { cx, type Tone } from './cx';

/** Key figure card. Everything (content, icon, tone, trend, progress, sparkline) comes from props, so
 * every dashboard uses this one component.
 *  - `value`: number (counted up) or null (shown as "—")
 *  - `trend`: signed delta; `trendGood` says whether up is good (score) or bad (overdue)
 *  - `tone="danger"` colors the value and icon: use it only for genuinely critical figures */
export function KpiCard({ title, value, suffix = '', icon, tone = 'primary', meta, trend, trendLabel, trendGood = 'up', progress, sparkline, loading }: {
  title: ReactNode; value: number | null; suffix?: string; icon: LucideIcon; tone?: Tone; meta?: ReactNode;
  trend?: number | null; trendLabel?: string; trendGood?: 'up' | 'down';
  progress?: { value: number; tone?: Tone; label: string }; sparkline?: number[]; loading?: boolean;
}) {
  const rounded = value == null ? null : Math.round(value);
  const counter = useCountUp<HTMLSpanElement>(loading ? null : rounded, suffix);
  const positive = trend != null && (trendGood === 'up' ? trend > 0 : trend < 0);
  return <article className={cx('ui-card ui-card-pad-md ui-card-interactive ui-kpi', 'ui-kpi-' + tone, loading && 'is-loading')} data-reveal aria-busy={loading || undefined}>
    <div className="ui-kpi-top"><span className="ui-kpi-title">{title}</span><IconTile icon={icon} tone={tone} /></div>
    <strong className="ui-kpi-value">{loading ? <span className="ui-skeleton" /> : rounded == null ? '—' : <span ref={counter}>{`${rounded}${suffix}`}</span>}</strong>
    {trend != null && trend !== 0
      ? <p className={cx('ui-kpi-meta ui-kpi-trend', positive ? 'is-good' : 'is-bad')}>{trend > 0 ? <ArrowUpRight size={14} aria-hidden="true" /> : <ArrowDownRight size={14} aria-hidden="true" />}{(trend > 0 ? '+' : '') + trend}{trendLabel && ' ' + trendLabel}</p>
      : meta && <p className="ui-kpi-meta">{meta}</p>}
    {sparkline && sparkline.length > 1 ? <Sparkline points={sparkline} /> : progress && <ProgressBar value={progress.value} tone={progress.tone || 'primary'} size="md" label={progress.label} animate />}
  </article>;
}
