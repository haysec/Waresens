import { useEffect, useId, useState } from 'react';
import {
  AlertTriangle, ArrowRight, BarChart3, BookOpenCheck, CalendarClock, CheckCircle2, Crosshair, Download, FileQuestion, RotateCcw, FileText, Gauge, Mail, Plus,
  RefreshCw, SearchX, Sparkles, Trash2, TrendingDown, UserPlus, Users, UsersRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Lang } from './types';
import type { AssignableCourse, DashboardData, TeamMember } from './management-types';
import { managementApi, downloadReport } from './management-api';
import { useAction, useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import { dateLocale } from './languages';
import {
  Badge, Button, ButtonLink, Card, CardHeader, Checkbox, EmptyState, ErrorNotice, Field, FilterBar, IconTile, Input, KpiCard, LoadingState, Modal,
  PageHeader, ProgressBar, SearchInput, Select, Signal, StatusBadge, toast, useErrorToast, type Tone,
} from './components/ui';
import { ExamInsights, LevelBadge, MemberRow, ScoreTrend, SimulationInsights, TeamProgressRow, levelName } from './components/shared';
import './manager.css';
import { t } from './i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
type SignalData = { id: string; tone: Tone; icon: LucideIcon; title: string; description: string; href?: string };
const pct = (value: number | null | undefined) => value == null ? '—' : Math.round(value) + '%';
const day = (value: string, lang: Lang) => new Date(value.length === 10 ? value + 'T12:00:00' : value).toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' });

/** Reports of the manager's teams (CSV, PDF), the same two buttons on both manager pages. */
function ReportButtons({ lang, onSessionExpired, size = 'md' }: Props & { size?: 'sm' | 'md' }) {
  const action = useAction(onSessionExpired);
  useErrorToast(action.error, lang);
  return <>{(['csv', 'pdf'] as const).map(format => <Button key={format} size={size} icon={format === 'csv' ? Download : FileText} loading={action.busy}
    onClick={() => void action.run(() => downloadReport('/manager/report.' + format, 'waresens-team.' + format))}>{t(lang, 'management.report') + format.toUpperCase()}</Button>)}</>;
}

/** Manager dashboard: key figures of the supervised teams, the teams, what needs attention, the score trend,
 *  the manager's own training, simulations and the follow-up actions. */
export function ManagerDashboard({ lang, onSessionExpired }: Props) {
  const [teamId, setTeamId] = useState<number | null>(null), [teamOptions, setTeamOptions] = useState<{ id: number; name: string; level?: number }[]>([]);
  const resource = useResource<DashboardData>('/manager/dashboard' + (teamId ? '?team_id=' + teamId : ''), onSessionExpired);
  const ai = useResource<{ enabled: boolean }>('/ai/status', onSessionExpired);
  const action = useAction(onSessionExpired), [analysis, setAnalysis] = useState('');
  useErrorToast(action.error, lang);
  const d = resource.data;
  useEffect(() => { if (d && d.selected_team_id == null) setTeamOptions(d.teams.filter(team => team.id != null).map(team => ({ id: team.id!, name: team.name || '', level: team.level }))); }, [d]);
  const page = useReveal<HTMLDivElement>([d]);
  // The manager's own training, most urgent first: overdue, then in progress, then by deadline.
  const mine = [...(d?.my_courses || [])].sort((a, b) => Number(b.overdue) - Number(a.overdue)
    || Number(b.completion_pct > 0 && b.completion_pct < 100) - Number(a.completion_pct > 0 && a.completion_pct < 100)
    || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));

  const members = d?.members_count || 0, overdue = d?.overdue_count || 0;
  const trend = (d?.score_trend || []).map(point => point.average_score).filter((value): value is number => value != null);
  const signals: SignalData[] = [];
  if (d) {
    if (overdue) signals.push({ id: 'overdue', tone: 'warning', icon: CalendarClock, title: t(lang, 'managerPages.overdueSignal', { count: overdue }),
      description: t(lang, 'managerPages.overdueSignalHint'), href: '#/manager/members' + (teamId ? '/' + teamId : '') });
    for (const team of d.teams.filter(team => (team.members_count || 0) > 0 && (team.completion_rate || 0) < 50))
      signals.push({ id: 'team-' + team.id, tone: 'warning', icon: AlertTriangle, title: team.name || '',
        description: t(lang, 'adminOverview.ofTrainingStillToComplete', { value: 100 - Math.round(team.completion_rate || 0) }), href: '#/manager/members/' + team.id });
    for (const module of d.weak_modules.filter(module => (module.average_score ?? 100) < 70).slice(0, 3))
      signals.push({ id: 'module-' + (module.module_id ?? module.id), tone: 'primary', icon: TrendingDown, title: module.title || module.module_title || '',
        description: t(lang, 'adminOverview.averageScore2') + pct(module.average_score) });
  }

  return <div className="ds-page mg-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'managerPages.dashboardEyebrow')} title={t(lang, 'management.teamsAtAGlance')} description={t(lang, 'management.realDataToGuideTheNext')}
      meta={d && <><StatusBadge tone="primary">{t(lang, 'managerPages.teamCount', { count: d.teams.length })}</StatusBadge>
        <StatusBadge tone="neutral">{t(lang, 'managerPages.memberCount', { count: members })}</StatusBadge></>}
      actions={<>
        {teamOptions.length > 1 && <Select size="sm" aria-label={t(lang, 'management.displayedTeam')} value={teamId ?? ''} onChange={e => setTeamId(e.target.value ? Number(e.target.value) : null)}
          options={[{ value: '', label: t(lang, 'management.allMyTeams') }, ...teamOptions.map(team => ({ value: team.id, label: team.name + (team.level ? ' · ' + levelName(team.level, lang) : '') }))]} />}
        <Button size="sm" icon={RefreshCw} loading={resource.loading && !!d} onClick={resource.reload}>{t(lang, 'management.refresh')}</Button>
      </>} />

    {resource.error != null && <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'management.retry')}</Button></ErrorNotice>}
    {resource.loading && !d && <LoadingState label={t(lang, 'management.loading')} />}

    {d && <>
      <section className="ui-kpi-grid" aria-label={t(lang, 'adminOverview.keyIndicators')}>
        <KpiCard title={t(lang, 'management.completion')} icon={Gauge} value={d.completion_rate || 0} suffix="%" meta={t(lang, 'adminOverview.averageAcrossMembers', { members })}
          progress={{ value: d.completion_rate || 0, tone: (d.completion_rate || 0) >= 80 ? 'success' : 'primary', label: t(lang, 'management.completion') }} />
        <KpiCard title={t(lang, 'management.averageScore')} icon={BarChart3} value={d.average_score} suffix="%" sparkline={trend}
          meta={d.average_score == null ? t(lang, 'adminOverview.noGradedAssessmentYet') : t(lang, 'adminOverview.acrossGradedAssessments')} />
        <KpiCard title={t(lang, 'management.overdueMembers')} icon={overdue ? AlertTriangle : CheckCircle2} value={overdue} tone={overdue ? 'warning' : 'success'}
          meta={overdue ? t(lang, 'adminOverview.outOfMembers', { members }) : t(lang, 'adminOverview.nobodyOverdue')}
          progress={{ value: members ? overdue / members * 100 : 0, tone: overdue ? 'warning' : 'success', label: t(lang, 'management.overdueMembers') }} />
        <KpiCard title={t(lang, 'management.teamMembers')} icon={UsersRound} value={members} meta={t(lang, 'managerPages.teamCount', { count: d.teams.length })} />
      </section>

      <div className="ui-grid-12">
        <Card className="mg-teams" aria-labelledby="mg-teams-title" data-reveal>
          <CardHeader id="mg-teams-title" icon={Users} title={t(lang, 'management.supervisedTeams')} description={t(lang, 'managerPages.teamsHint')} />
          {d.teams.length ? <ul className="ui-team-list">{d.teams.map((team, index) => <TeamProgressRow key={team.id ?? index} team={team} lang={lang}
            action={team.id != null && <ButtonLink size="sm" variant="ghost" iconRight={ArrowRight} href={'#/manager/members/' + team.id}>{t(lang, 'management.viewTeamMembers')}</ButtonLink>} />)}</ul>
            : <EmptyState compact icon={Users} title={t(lang, 'management.noSupervisedTeam')} description={t(lang, 'managerPages.noTeamHint')} />}
        </Card>
        <Card className="mg-attention" aria-labelledby="mg-attention-title" data-reveal>
          <CardHeader id="mg-attention-title" icon={AlertTriangle} title={t(lang, 'management.learningPriorities')} description={t(lang, 'managerPages.attentionHint')} />
          {signals.length ? <div className="mg-signals">{signals.map(signal => <Signal key={signal.id} variant="row" tone={signal.tone} icon={signal.icon}
            title={signal.title} description={signal.description} href={signal.href} action={signal.href ? t(lang, 'adminOverview.view') : undefined} />)}</div>
            : <EmptyState compact tone="success" icon={CheckCircle2} title={t(lang, 'adminOverview.nothingToFlag')} description={t(lang, 'managerPages.nothingToFlagHint')} />}
        </Card>

        <Card className="mg-trend" aria-labelledby="mg-trend-title" data-reveal>
          <CardHeader id="mg-trend-title" icon={BarChart3} title={t(lang, 'management.scoreTrend')} description={t(lang, 'managerPages.trendHint')} />
          <ScoreTrend points={d.score_trend || []} lang={lang} />
        </Card>
        {d.my_courses && <Card className="mg-mine" aria-labelledby="mg-mine-title" data-reveal>
          <CardHeader id="mg-mine-title" icon={BookOpenCheck} title={t(lang, 'management.myTraining')} description={t(lang, 'management.coursesYouFollowYourselfThoseOf')}
            actions={<LevelBadge level={d.effective_level} lang={lang} />} />
          {mine.length ? <ul className="mg-course-list">{mine.slice(0, 5).map(course => <li key={course.id}>
            <a className="mg-course" href={'#/courses/' + course.id}>
              <span className="mg-course-text"><strong>{course.title}</strong>
                <span><LevelBadge level={course.level} lang={lang} />{course.deadline && <StatusBadge tone={course.overdue ? 'warning' : 'neutral'}>{t(lang, 'management.due') + day(course.deadline, lang)}</StatusBadge>}</span></span>
              <span className="mg-course-progress"><b>{pct(course.completion_pct)}</b>
                <ProgressBar size="md" animate value={course.completion_pct} tone={course.completion_pct >= 100 ? 'success' : 'primary'} label={course.title} /></span>
              <ArrowRight size={16} aria-hidden="true" />
            </a></li>)}</ul>
            : <EmptyState compact icon={BookOpenCheck} title={t(lang, 'management.noPersonalTraining')} description={t(lang, 'managerPages.noPersonalTrainingHint')} />}
          {mine.length > 5 && <div className="mg-more"><ButtonLink size="sm" variant="ghost" iconRight={ArrowRight} href="#/courses">{t(lang, 'managerPages.allMyTraining', { count: mine.length })}</ButtonLink></div>}
        </Card>}
      </div>

      {d.simulations && d.simulations.length > 0 && <SimulationInsights rows={d.simulations} lang={lang} />}
      {d.exams && d.exams.length > 0 && <ExamInsights rows={d.exams} lang={lang} />}

      <section className="mg-actions" aria-label={t(lang, 'managerPages.actions')}>
        <Card tone="primary" className="mg-action" data-reveal>
          <IconTile icon={UserPlus} size="lg" variant="raised" />
          <div><h2>{t(lang, 'management.supportYourTeam')}</h2><p>{t(lang, 'management.managerCtaText')}</p></div>
          <ButtonLink variant="primary" iconRight={ArrowRight} href={'#/manager/members' + (teamId ? '/' + teamId : '')}>{t(lang, 'management.viewTeamMembers')}</ButtonLink>
        </Card>
        <Card className="mg-action" data-reveal>
          <IconTile icon={Sparkles} size="lg" tone="indigo" />
          <div><h2>{t(lang, 'management.aiTeamSummary')}</h2>
            <p>{ai.data?.enabled ? t(lang, 'management.localAnalysisOfAggregateIndicatorsFor') : t(lang, 'management.configureALocalModelInYour')}</p></div>
          <Button icon={Sparkles} loading={action.busy} disabled={!ai.data?.enabled}
            onClick={() => void action.run(async () => { const r = await managementApi.post<{ answer: string }>('/manager/analysis', { lang }); setAnalysis(r.answer); })}>
            {action.busy ? t(lang, 'management.analyzing') : t(lang, 'management.generateSummary')}</Button>
          {analysis && <p className="mg-analysis">{analysis}</p>}
        </Card>
        <Card className="mg-action" data-reveal>
          <IconTile icon={FileText} size="lg" tone="cyan" />
          <div><h2>{t(lang, 'managerPages.reports')}</h2><p>{t(lang, 'managerPages.reportsHint')}</p></div>
          <div className="mg-action-buttons"><ReportButtons lang={lang} onSessionExpired={onSessionExpired} /></div>
        </Card>
      </section>
    </>}
  </div>;
}

/** Collaborators of the supervised teams: search, team and status filters, one row each with its detail
 *  (courses, reminders, personal assignment). */
export function ManagerMembers({ lang, onSessionExpired, teamId }: Props & { teamId?: number }) {
  const resource = useResource<{ members: TeamMember[] }>('/manager/members' + (teamId ? '?team_id=' + teamId : ''), onSessionExpired);
  const allTeams = useResource<{ members: TeamMember[] }>('/manager/members', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [open, setOpen] = useState<number | null>(null), [assigning, setAssigning] = useState<TeamMember | null>(null);
  useErrorToast(action.error, lang);
  const teamOptions = [...new Map((allTeams.data?.members || []).filter(m => m.team_id != null).map(m => [m.team_id as number, { id: m.team_id as number, name: m.team_name, level: m.team_level }])).values()];
  const query = search.trim().toLowerCase();
  const all = resource.data?.members || [];
  const rows = all.filter(m => (status === 'all' || m.status === status) && (m.name + ' ' + m.email + ' ' + m.team_name).toLowerCase().includes(query));
  const page = useReveal<HTMLDivElement>([resource.data]);
  async function grant(member: TeamMember, courseId: number) {
    if (await action.run(async () => { await managementApi.post('/manager/members/' + member.id + '/courses/' + courseId + '/exam-attempt'); resource.reload(); }))
      toast.success(t(lang, 'exams.attemptGranted'), member.name);
  }
  async function remind(member: TeamMember, courseId?: number) {
    if (!window.confirm(t(lang, courseId ? 'management.createAReminderForThisCourse' : 'management.createAReminderForThisMember'))) return;
    let queued = 0;
    if (await action.run(async () => { queued = (await managementApi.post<{ queued: number }>('/manager/reminders', { user_id: member.id, ...(courseId ? { course_id: courseId } : {}) })).queued; }))
      toast.success(t(lang, queued ? 'management.reminderQueued' : 'management.noNewReminderARecentReminder'), member.name);
  }

  return <div className="ds-page mg-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'managerPages.membersEyebrow')} title={t(lang, 'management.supportYourTeam')} description={t(lang, 'management.yourTeamsOnlyProgressDeadlinesAnd')}
      actions={<ReportButtons lang={lang} onSessionExpired={onSessionExpired} size="sm" />} />

    <FilterBar count={resource.data ? t(lang, 'managerPages.memberCount', { count: rows.length }) : undefined}>
      <SearchInput value={search} onChange={setSearch} label={t(lang, 'management.search')} placeholder={t(lang, 'managerPages.searchMembers')} />
      {teamOptions.length > 1 && <Select size="sm" aria-label={t(lang, 'management.team')} value={teamId ?? ''} onChange={e => { location.hash = '#/manager/members' + (e.target.value ? '/' + e.target.value : ''); }}
        options={[{ value: '', label: t(lang, 'management.allMyTeams') }, ...teamOptions.map(team => ({ value: team.id, label: team.name + (team.level ? ' · ' + levelName(team.level, lang) : '') }))]} />}
      <Select size="sm" aria-label={t(lang, 'management.status')} value={status} onChange={e => setStatus(e.target.value)} options={[
        { value: 'all', label: t(lang, 'management.allStatuses') }, { value: 'late', label: t(lang, 'management.overdue2') }, { value: 'in_progress', label: t(lang, 'management.inProgress') },
        { value: 'not_started', label: t(lang, 'management.notStarted') }, { value: 'completed', label: t(lang, 'management.completed') }]} />
    </FilterBar>

    {resource.error != null && <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'management.retry')}</Button></ErrorNotice>}
    {resource.loading && !resource.data ? <LoadingState label={t(lang, 'management.loading')} />
      : rows.length ? <ul className="ui-member-list" data-reveal>{rows.map(member => <MemberRow key={member.id} member={member} lang={lang} open={open === member.id}
          onToggle={() => setOpen(open === member.id ? null : member.id)}>
          <div className="mg-member-stats">
            <span>{t(lang, 'management.averageScore')}<b>{pct(member.average_score)}</b></span>
            <span>{t(lang, 'managerPages.lastActivity')}<b>{member.last_activity ? day(member.last_activity, lang) : '—'}</b></span>
          </div>
          {member.courses?.length ? <ul className="mg-member-courses">{member.courses.map((course, index) => {
            const progress = Math.round(course.completion_pct || 0);
            return <li key={course.id || course.course_id || index}>
              <span className="mg-member-course"><strong>{course.title}</strong>
                <span>{course.kind === 'simulation' && <Badge tone="primary" icon={Crosshair}>{t(lang, 'shared.simulation')}</Badge>}
                  {course.kind === 'exam' && <Badge tone="indigo" icon={FileQuestion}>{t(lang, 'shared.exam')}</Badge>}
                  {course.deadline && <small>{t(lang, 'management.due') + day(course.deadline, lang)}</small>}
                  {course.exam && <Badge tone={course.exam.passed ? 'success' : course.exam.attempts_used >= course.exam.attempts_allowed ? 'warning' : 'neutral'}>
                    {t(lang, 'exams.examState', { state: course.exam.passed ? t(lang, 'exams.passedWith', { score: Math.round(course.exam.best_score ?? 0) })
                      : course.exam.attempts_used ? t(lang, 'exams.examFailedState', { used: course.exam.attempts_used, allowed: course.exam.attempts_allowed }) : t(lang, 'exams.notTaken') })}</Badge>}
                  {course.exam && !course.exam.passed && course.exam.attempts_used >= course.exam.attempts_allowed &&
                    <Button size="sm" variant="ghost" icon={RotateCcw} disabled={action.busy} onClick={() => void grant(member, course.course_id || course.id!)}>{t(lang, 'exams.grantAttempt')}</Button>}</span></span>
              <span className="mg-course-progress"><b>{progress}%</b><ProgressBar size="md" animate value={progress} tone={progress >= 100 ? 'success' : 'primary'} label={course.title || ''} /></span>
              <Button size="sm" variant="ghost" icon={Mail} disabled={action.busy || progress >= 100} onClick={() => void remind(member, course.course_id || course.id)}>{t(lang, 'management.remind')}</Button>
            </li>;
          })}</ul> : <p className="ui-hint">{t(lang, 'management.noAssignedCourses')}</p>}
          <div className="mg-member-actions">
            <Button size="sm" icon={Plus} onClick={() => setAssigning(member)}>{t(lang, 'management.assignACourse')}</Button>
            <Button size="sm" icon={Mail} disabled={action.busy || !member.assigned_count} onClick={() => void remind(member)}>{t(lang, 'management.generalReminder')}</Button>
          </div>
        </MemberRow>)}</ul>
      : resource.data && <Card padding="none">{all.length
          ? <EmptyState icon={SearchX} title={t(lang, 'managerPages.noMatchingMember')} description={t(lang, 'managerPages.noMatchingMemberHint')} />
          : <EmptyState icon={Users} title={t(lang, 'managerPages.noMembers')} description={t(lang, 'managerPages.noMembersHint')} />}</Card>}
    {assigning && <AssignCourseDialog member={assigning} lang={lang} onSessionExpired={onSessionExpired} onClose={() => setAssigning(null)} onChanged={resource.reload} />}
  </div>;
}

/** Personal assignment of a course of the member's team (with an optional deadline), and removal of one. */
function AssignCourseDialog({ member, lang, onSessionExpired, onClose, onChanged }: Props & { member: TeamMember; onClose: () => void; onChanged: () => void }) {
  const resource = useResource<{ team: { id: number; name: string; level: number }; courses: AssignableCourse[] }>('/manager/members/' + member.id + '/courses', onSessionExpired);
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState({ course_id: 0, deadline: '', is_mandatory: true });
  const data = resource.data;
  async function assign(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.course_id) return;
    if (await action.run(async () => {
      await managementApi.post('/manager/members/' + member.id + '/courses', { course_id: draft.course_id, deadline: draft.deadline || null, is_mandatory: draft.is_mandatory });
      resource.reload(); onChanged(); setDraft({ course_id: 0, deadline: '', is_mandatory: true });
    })) toast.success(t(lang, 'management.courseAssigned'), member.name);
  }
  async function remove(course: AssignableCourse) {
    if (await action.run(async () => { await managementApi.remove('/manager/members/' + member.id + '/courses/' + course.id); resource.reload(); onChanged(); }))
      toast.success(t(lang, 'managerPages.assignmentRemoved'), course.title);
  }
  return <Modal title={t(lang, 'management.assignACourse')} subtitle={member.name} icon={<Plus size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.close')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Plus} loading={action.busy} disabled={!draft.course_id}>{t(lang, 'management.assign')}</Button></>}>
    {resource.loading && !data ? <LoadingState label={t(lang, 'management.loading')} /> : data && <form id={formId} className="ui-form" onSubmit={assign} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <p className="ui-hint">{t(lang, 'management.onlyCoursesOfThisMemberS')} ({data.team.name} · {levelName(data.team.level, lang)}), {t(lang, 'management.whateverYourOwnLevel')}</p>
      <Field label={t(lang, 'management.course')}><Select required value={draft.course_id || ''} onChange={e => setDraft({ ...draft, course_id: Number(e.target.value) })}
        options={[{ value: '', label: t(lang, 'management.chooseCourse') }, ...data.courses.map(c => ({ value: c.id, label: c.title + ' · ' + levelName(c.level, lang) }))]} /></Field>
      <div className="ui-cols-2">
        <Field label={t(lang, 'management.deadline')} optional={t(lang, 'superadmin.optional')}><Input type="date" value={draft.deadline} onChange={e => setDraft({ ...draft, deadline: e.target.value })} /></Field>
        <Checkbox checked={draft.is_mandatory} onChange={is_mandatory => setDraft({ ...draft, is_mandatory })}>{t(lang, 'management.requiredTraining')}</Checkbox>
      </div>
      {data.courses.some(c => c.personal) && <div className="mg-personal"><h3>{t(lang, 'management.personalAssignments')}</h3>
        <ul>{data.courses.filter(c => c.personal).map(c => <li key={c.id}><span>{c.title}{c.deadline ? ' · ' + day(c.deadline, lang) : ''}</span>
          <Button size="sm" variant="ghost" icon={Trash2} disabled={action.busy} aria-label={t(lang, 'management.remove') + c.title} onClick={() => void remove(c)}>{t(lang, 'management.remove')}</Button></li>)}</ul></div>}
    </form>}
  </Modal>;
}
