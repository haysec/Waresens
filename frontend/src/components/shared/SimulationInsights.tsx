import { Crosshair, TriangleAlert } from 'lucide-react';
import type { Lang } from '../../types';
import type { SimulationInsight } from '../../management-types';
import { Badge, Card, CardHeader, EmptyState, ProgressBar, type Tone } from '../ui';
import { t } from '../../i18n';

const pct = (value: number | null) => value == null ? '—' : Math.round(value) + ' %';
const rateTone = (value: number | null): Tone => value == null ? 'neutral' : value >= 70 ? 'success' : value >= 40 ? 'warning' : 'danger';

/** Simulations of the scope (manager's teams or the organisation): first-try pass rate, score, critical
 *  mistakes and the wrong decisions taken most often — the reflexes to work on with the team. */
export function SimulationInsights({ rows, lang }: { rows: SimulationInsight[]; lang: Lang }) {
  return <Card className="ui-sim-insights" aria-labelledby="sim-insights-title" data-reveal>
    <CardHeader id="sim-insights-title" icon={Crosshair} title={t(lang, 'simulationInsights.title')} description={t(lang, 'simulationInsights.description')} />
    {rows.length ? <ul className="ui-sim-insight-list">{rows.map(row => <li key={row.course_id} className="ui-sim-insight">
      <div className="ui-sim-insight-head">
        <div><strong>{row.title}</strong><small>{t(lang, 'simulationInsights.learners', { done: row.learners_count, assigned: row.assigned_count })}</small></div>
        {row.first_try_pass_rate != null && <Badge tone={rateTone(row.first_try_pass_rate)}>{t(lang, 'simulationInsights.firstTry', { value: pct(row.first_try_pass_rate) })}</Badge>}
      </div>
      {row.learners_count > 0 ? <>
        <div className="ui-sim-insight-stats">
          <span>{t(lang, 'simulationInsights.averageScore')}<b>{pct(row.average_score)}</b></span>
          <span>{t(lang, 'simulationInsights.passedInTheEnd')}<b>{pct(row.pass_rate)}</b></span>
          <span className={row.critical_rate ? 'is-danger' : ''}>{t(lang, 'simulationInsights.criticalMistakes')}<b>{pct(row.critical_rate)}</b></span>
        </div>
        <ProgressBar value={row.first_try_pass_rate ?? 0} tone={rateTone(row.first_try_pass_rate)} size="md" label={t(lang, 'simulationInsights.firstTry', { value: pct(row.first_try_pass_rate) })} />
        {row.top_mistakes.length > 0 && <div className="ui-sim-mistakes"><p>{t(lang, 'simulationInsights.frequentMistakes')}</p>
          <ol>{row.top_mistakes.map(mistake => <li key={mistake.action_id}>
            <span className="ui-sim-mistake-rate">{pct(mistake.rate)}</span>
            <span className="ui-sim-mistake-text"><strong>{mistake.label}</strong>{mistake.step && <small>{mistake.step}</small>}</span>
            {mistake.critical ? <Badge tone="danger" icon={TriangleAlert}>{t(lang, 'simulations.critical')}</Badge>
              : <Badge tone={mistake.verdict === 'bad' ? 'danger' : 'warning'}>{t(lang, mistake.verdict === 'bad' ? 'simulations.verdict.bad' : 'simulations.verdict.risky')}</Badge>}
          </li>)}</ol></div>}
      </> : <p className="ui-hint">{t(lang, 'simulationInsights.notPlayedYet')}</p>}
    </li>)}</ul>
      : <EmptyState compact icon={Crosshair} title={t(lang, 'simulationInsights.none')} description={t(lang, 'simulationInsights.noneHint')} />}
  </Card>;
}
