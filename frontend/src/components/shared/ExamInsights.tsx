import { FileQuestion } from 'lucide-react';
import type { Lang } from '../../types';
import type { ExamInsight } from '../../management-types';
import { Badge, Card, CardHeader, ProgressBar, type Tone } from '../ui';
import { t } from '../../i18n';

const pct = (value: number | null) => value == null ? '—' : Math.round(value) + ' %';
const tone = (value: number | null): Tone => value == null ? 'neutral' : value >= 70 ? 'success' : value >= 40 ? 'warning' : 'danger';

/** Exams of the scope (final and thematic): first-try success, final success and collaborators out of attempts. */
export function ExamInsights({ rows, lang }: { rows: ExamInsight[]; lang: Lang }) {
  return <Card className="ui-sim-insights" aria-labelledby="exam-insights-title" data-reveal>
    <CardHeader id="exam-insights-title" icon={FileQuestion} title={t(lang, 'exams.insightsTitle')} description={t(lang, 'exams.insightsHint')} />
    <ul className="ui-sim-insight-list">{rows.map(row => <li key={row.course_id} className="ui-sim-insight">
      <div className="ui-sim-insight-head">
        <div><strong>{row.title}{row.kind === 'course' && <small> · {t(lang, 'exams.finalExam')}</small>}</strong>
          <small>{t(lang, 'exams.insightsLearners', { done: row.learners_count, assigned: row.assigned_count })}</small></div>
        {row.first_try_pass_rate != null && <Badge tone={tone(row.first_try_pass_rate)}>{t(lang, 'exams.firstTry', { value: pct(row.first_try_pass_rate) })}</Badge>}
      </div>
      {row.learners_count > 0 ? <>
        <div className="ui-sim-insight-stats">
          <span>{t(lang, 'simulationInsights.averageScore')}<b>{pct(row.average_score)}</b></span>
          <span>{t(lang, 'exams.passRate')}<b>{pct(row.pass_rate)}</b></span>
          <span className={row.blocked_count ? 'is-danger' : ''}>{t(lang, 'exams.blocked')}<b>{row.blocked_count}</b></span>
        </div>
        <ProgressBar value={row.first_try_pass_rate ?? 0} tone={tone(row.first_try_pass_rate)} size="md" label={t(lang, 'exams.firstTry', { value: pct(row.first_try_pass_rate) })} />
      </> : <p className="ui-hint">{t(lang, 'simulationInsights.notPlayedYet')}</p>}
    </li>)}</ul>
  </Card>;
}
