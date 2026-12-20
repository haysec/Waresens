import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, BookOpenCheck, CalendarClock, CheckCircle2, CircleSlash, Clock3, Gauge, RefreshCw, TrendingDown, Users, UsersRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Lang } from './types';
import type { Assignment, DashboardData, TeamMetrics } from './management-types';
import { useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import { Button, ButtonLink, Card, CardHeader, EmptyState, ErrorNotice, IconTile, KpiCard, LoadingState, PageHeader, ProgressBar, Segmented, Signal, type Tone } from './components/ui';
import { ExamInsights, SimulationInsights, TeamProgressRow } from './components/shared';
import './overview.css';
import { t } from './i18n';

type SignalData = { id: string; tone: Tone; icon: LucideIcon; title: string; value: string; href?: string };
type SortKey = 'completion' | 'score' | 'overdue';

// Thresholds that turn a figure into an alert. Kept in one place so the KPI tones, the
// "À surveiller" cards and the "Points d'attention" list always agree.
const LOW_COMPLETION = 50, LOW_SCORE = 60, DEADLINE_DAYS = 7;
const pct = (value: number | null | undefined) => value == null ? '—' : Math.round(value) + '%';

export function AdminOverview({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  const dashboard = useResource<DashboardData>('/admin/dashboard', onSessionExpired);
  const assignments = useResource<{ assignments: Assignment[] }>('/admin/assignments', onSessionExpired);
  const [sort, setSort] = useState<SortKey>('completion'), [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const d = dashboard.data;
  useEffect(() => { if (d) setUpdatedAt(new Date()); }, [d]);
  const refresh = () => { dashboard.reload(); assignments.reload(); };

  const trend = (d?.score_trend || []).filter(point => point.average_score != null).map(point => point.average_score as number);
  const scoreDelta = trend.length >= 2 ? Math.round(trend[trend.length - 1] - trend[trend.length - 2]) : null;
  const teams = d?.teams || [];
  const activeTeams = teams.filter(team => (team.members_count || 0) > 0);
  const members = d?.members_count || 0, overdue = d?.overdue_count || 0;

  const upcoming = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const limit = today.getTime() + DEADLINE_DAYS * 86400000;
    return (assignments.data?.assignments || []).filter(row => {
      if (!row.deadline) return false;
      const when = new Date(row.deadline.length === 10 ? row.deadline + 'T12:00:00' : row.deadline).getTime();
      return when >= today.getTime() && when <= limit;
    });
  }, [assignments.data]);

  const signals: SignalData[] = [];
  if (d) {
    if (overdue > 0) signals.push({ id: 'overdue', tone: 'danger', icon: Clock3, href: '#/manager/members',
      title: t(lang, 'adminOverview.overdueTeamMembers'), value: t(lang, 'adminOverview.pastADeadline', { overdue }) });
    if (upcoming.length) signals.push({ id: 'deadlines', tone: 'warning', icon: CalendarClock, href: '#/admin/assignments',
      title: t(lang, 'adminOverview.upcomingDeadlines'), value: t(lang, 'adminOverview.withinDays', { length: upcoming.length, DEADLINEDAYS: DEADLINE_DAYS }) });
    if (d.average_score != null && d.average_score < LOW_SCORE) signals.push({ id: 'score', tone: 'warning', icon: TrendingDown,
      title: t(lang, 'adminOverview.lowAverageScore'), value: t(lang, 'adminOverview.acrossAllAssessments', { value: pct(d.average_score) }) });
    const idle = activeTeams.filter(team => !team.completion_rate);
    if (idle.length) signals.push({ id: 'idle', tone: 'primary', icon: CircleSlash, href: '#/admin/teams',
      title: t(lang, 'adminOverview.trainingNotStarted'),
      value: idle.length === 1 ? t(lang, 'adminOverview.noProgressYet', { name: idle[0].name }) : t(lang, 'adminOverview.teamsWithNoProgress', { length: idle.length }) });
  }

  const lowTeams = activeTeams.filter(team => (team.completion_rate || 0) > 0 && (team.completion_rate || 0) < LOW_COMPLETION)
    .sort((a, b) => (a.completion_rate || 0) - (b.completion_rate || 0));
  const weakModules = (d?.weak_modules || []).filter(module => (module.average_score ?? 100) < 70).slice(0, 3);
  const sortedTeams = [...teams].sort((a: TeamMetrics, b: TeamMetrics) =>
    sort === 'completion' ? (b.completion_rate || 0) - (a.completion_rate || 0)
      : sort === 'score' ? (b.average_score ?? -1) - (a.average_score ?? -1)
      : (b.overdue_count || 0) - (a.overdue_count || 0));

  const page = useReveal<HTMLDivElement>([d]);

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'adminOverview.managementOverview')} title={t(lang, 'adminOverview.manageAwarenessTraining')}
      description={t(lang, 'adminOverview.aConsolidatedViewOfYourOrganization')}
      actions={<>
        {updatedAt && <span className="ui-muted">{t(lang, 'adminOverview.updatedAt')}{updatedAt.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}</span>}
        <Button size="sm" icon={RefreshCw} onClick={refresh} loading={dashboard.loading && !!d}>{t(lang, 'adminOverview.refresh')}</Button>
      </>} />

    {dashboard.error != null && <ErrorNotice error={dashboard.error} lang={lang}><Button size="sm" onClick={refresh}>{t(lang, 'adminOverview.retry')}</Button></ErrorNotice>}
    {dashboard.loading && !d && <LoadingState label={t(lang, 'adminOverview.loading')} />}

    {d && <>
      <section className="ui-kpi-grid" aria-label={t(lang, 'adminOverview.keyIndicators')}>
        <KpiCard title={t(lang, 'adminOverview.completion')} icon={Gauge} value={d.completion_rate || 0} suffix="%"
          meta={t(lang, 'adminOverview.averageAcrossMembers', { members })}
          progress={{ value: d.completion_rate || 0, tone: (d.completion_rate || 0) >= 80 ? 'success' : 'primary', label: t(lang, 'adminOverview.completion') }} />
        <KpiCard title={t(lang, 'adminOverview.averageScore')} icon={BarChart3} value={d.average_score} suffix="%"
          trend={scoreDelta} trendLabel={t(lang, 'adminOverview.ptsVsLastMonth')} sparkline={trend}
          meta={d.average_score == null ? t(lang, 'adminOverview.noGradedAssessmentYet') : t(lang, 'adminOverview.acrossGradedAssessments')} />
        <KpiCard title={t(lang, 'adminOverview.overdueMembers')} icon={overdue > 0 ? AlertTriangle : CheckCircle2} value={overdue} tone={overdue > 0 ? 'danger' : 'primary'}
          meta={overdue > 0 ? t(lang, 'adminOverview.outOfMembers', { members }) : t(lang, 'adminOverview.nobodyOverdue')}
          progress={{ value: members ? overdue / members * 100 : 0, tone: overdue > 0 ? 'danger' : 'success', label: t(lang, 'adminOverview.shareOfOverdueMembers') }} />
        <KpiCard title={t(lang, 'adminOverview.users')} icon={UsersRound} value={d.users_count || 0}
          meta={t(lang, 'adminOverview.membersTeams', { members, value: d.teams_count || 0 })}
          progress={{ value: d.users_count ? members / d.users_count * 100 : 0, label: t(lang, 'adminOverview.shareOfUsersInATeam') }} />
      </section>

      <section aria-labelledby="ov-watch-title" data-reveal>
        <h2 className="ui-section-title" id="ov-watch-title">{t(lang, 'adminOverview.toWatchThisWeek')}</h2>
        {signals.length ? <div className="ui-signal-grid">{signals.map(signal =>
          <Signal key={signal.id} icon={signal.icon} tone={signal.tone} title={signal.title} description={signal.value} href={signal.href} action={t(lang, 'adminOverview.view')} />)}</div>
        : <div className="ui-callout"><CheckCircle2 size={18} strokeWidth={1.9} />{t(lang, 'adminOverview.nothingUrgentNoOverdueTrainingAnd')}</div>}
      </section>

      <div className="ui-grid-12">
        <Card className="ov-teams" aria-labelledby="ov-teams-title" data-reveal>
          <CardHeader id="ov-teams-title" title={t(lang, 'adminOverview.teamComparison')}
            description={t(lang, 'adminOverview.teamsLevelCompletionAndScore', { length: teams.length })}
            actions={teams.length > 1 && <Segmented label={t(lang, 'adminOverview.sortTeams')} value={sort} onChange={setSort}
              options={[{ value: 'completion', label: t(lang, 'adminOverview.completion') }, { value: 'score', label: t(lang, 'generic.score') }, { value: 'overdue', label: t(lang, 'adminOverview.overdue') }]} />} />
          {sortedTeams.length ? <ul className="ui-team-list">{sortedTeams.map((team, index) => <TeamProgressRow key={team.id ?? index} team={team} lang={lang} />)}</ul>
            : <EmptyState compact icon={Users} title={t(lang, 'adminOverview.noTeamsYet')} description={t(lang, 'adminOverview.createATeamToFollowIts')}
              action={<ButtonLink size="sm" href="#/admin/teams">{t(lang, 'adminOverview.manageTeams')}</ButtonLink>} />}
        </Card>

        <Card className="ov-attention" aria-labelledby="ov-attention-title" data-reveal>
          <CardHeader id="ov-attention-title" title={t(lang, 'adminOverview.pointsOfAttention')} description={t(lang, 'adminOverview.teamsAndModulesThatNeedSupport')} />
          {lowTeams.length || weakModules.length ? <div>
            {lowTeams.slice(0, 3).map(team => <Signal key={'team-' + team.id} variant="row" tone="warning" icon={AlertTriangle} title={team.name}
              description={t(lang, 'adminOverview.ofTrainingStillToComplete', { value: 100 - Math.round(team.completion_rate || 0) })}
              href="#/admin/teams" action={t(lang, 'adminOverview.viewTeam')} />)}
            {weakModules.map((module, index) => <Signal key={'module-' + (module.module_id ?? module.id ?? index)} variant="row" icon={TrendingDown}
              tone={(module.average_score ?? 100) < LOW_SCORE ? 'warning' : 'primary'} title={module.title || module.module_title}
              description={t(lang, 'adminOverview.averageScore2') + pct(module.average_score)} />)}
          </div> : <EmptyState compact tone="success" icon={CheckCircle2} title={t(lang, 'adminOverview.nothingToFlag')}
            description={t(lang, 'adminOverview.noTeamUnder50CompletionAnd')} />}
        </Card>
      </div>

      {d.simulations && d.simulations.length > 0 && <SimulationInsights rows={d.simulations} lang={lang} />}
      {d.exams && d.exams.length > 0 && <ExamInsights rows={d.exams} lang={lang} />}

      <Card tone="primary" className="ov-cta" data-reveal>
        <IconTile icon={BookOpenCheck} size="lg" variant="raised" />
        <div className="ov-cta-copy"><h2>{t(lang, 'adminOverview.organizeTraining')}</h2><p>{t(lang, 'adminOverview.manageYourTeamsDeadlinesExceptionsAnd')}</p></div>
        <ButtonLink variant="primary" size="lg" href="#/admin/assignments">{t(lang, 'adminOverview.manageTraining')}</ButtonLink>
      </Card>
    </>}
  </div>;
}
