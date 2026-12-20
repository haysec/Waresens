import { useMemo, useState } from 'react';
import { Award, BarChart3, BookOpen, CheckCheck, ChevronRight, ClipboardCheck, Crosshair, FileQuestion, FileClock, Gauge, RotateCcw, SearchX, Trophy } from 'lucide-react';
import type { Lang } from './types';
import { platform, type CourseSummary, type HistoryData } from './platform-api';
import { useReveal } from './animations';
import { useLoader } from './hooks/useManagement';
import {
  Badge, Button, ButtonLink, Card, CardHeader, DataTable, EmptyState, ErrorNotice, FilterBar, KpiCard, Modal, PageHeader, Pagination, ProgressBar,
  SearchInput, Select, Skeleton, StatusBadge, type Column,
} from './components/ui';
import { CertificateCard, ShieldIllustration } from './components/shared';
import { parseServerDate } from './components/shared/audit';
import './results.css';
import { t } from './i18n';
import { useContentLang } from './contentLanguage';

type Attempt = HistoryData['attempts'][number];
type Period = 'all' | '7' | '30' | '90';
type Outcome = 'all' | 'passed' | 'review';
const DAY = 86400000;

/** Module of an attempt, or its exam (negative course id): an exam attempt has no module. */
const attemptKey = (attempt: Attempt) => attempt.module_id ?? -attempt.course_id;
/** Latest attempt per module: what the learner currently "scores" on each module. */
function latestPerModule(attempts: Attempt[]) {
  const latest = new Map<number, Attempt>();
  for (const attempt of attempts) {
    const current = latest.get(attemptKey(attempt));
    if (!current || parseServerDate(attempt.attempted_at) > parseServerDate(current.attempted_at)) latest.set(attemptKey(attempt), attempt);
  }
  return [...latest.values()];
}
const average = (values: number[]) => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

export function ResultsPage({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  const contentLang = useContentLang();
  const history = useLoader(signal => platform.history(contentLang, signal), 'history:' + contentLang, onSessionExpired);
  const courses = useLoader(signal => platform.courses(contentLang, signal), 'courses:' + contentLang, onSessionExpired);
  const [search, setSearch] = useState(''), [period, setPeriod] = useState<Period>('all'), [outcome, setOutcome] = useState<Outcome>('all'), [kind, setKind] = useState<'all' | 'course' | 'simulation'>('all');
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10), [selected, setSelected] = useState<Attempt | null>(null);

  const attempts = (history.data?.attempts || []).map(a => a.is_exam ? { ...a, module_title: t(lang, a.course_kind === 'exam' ? 'exams.exam' : 'exams.finalExam') } : a), certificates = history.data?.certificates || [];
  // Course progress and certificates concern courses; simulation attempts are listed with the others (filterable).
  const courseList: CourseSummary[] = (courses.data?.courses || []).filter(c => (c.kind ?? 'course') === 'course');
  const latest = useMemo(() => latestPerModule(attempts), [attempts]);
  // Same definition as the profile and the server (user_stats): every graded attempt counts.
  const graded = attempts.filter(a => (a.max_score ?? 1) > 0);
  const avgScore = average(graded.map(a => a.score));
  // Trend: average of the last 30 days vs the 30 days before (only when both windows have attempts).
  const now = Date.now();
  const recent = average(attempts.filter(a => now - parseServerDate(a.attempted_at).getTime() <= 30 * DAY).map(a => a.score));
  const before = average(attempts.filter(a => { const age = now - parseServerDate(a.attempted_at).getTime(); return age > 30 * DAY && age <= 60 * DAY; }).map(a => a.score));
  const trend = recent != null && before != null ? Math.round(recent - before) : null;
  const overall = courseList.length ? Math.round(courseList.reduce((sum, c) => sum + c.completion_pct, 0) / courseList.length) : 0;
  const completed = courseList.filter(c => c.completion_pct >= 100).length;
  const courseScore = (courseId: number) => average(latest.filter(a => a.course_id === courseId).map(a => a.score));

  const query = search.trim().toLowerCase();
  const filtered = attempts.filter(a => (!query || (a.module_title + ' ' + a.course_title).toLowerCase().includes(query))
    && (period === 'all' || now - parseServerDate(a.attempted_at).getTime() <= Number(period) * DAY)
    && (outcome === 'all' || (outcome === 'passed') === a.passed) && (kind === 'all' || (a.course_kind || 'course') === kind));
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const anyFilter = !!query || period !== 'all' || outcome !== 'all' || kind !== 'all';
  const reset = () => { setSearch(''); setPeriod('all'); setOutcome('all'); setKind('all'); setPage(1); };
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  const day = (value: string) => parseServerDate(value).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
  const columns: Column<Attempt>[] = [
    { id: 'module', header: t(lang, 'results.courseModule'), mobile: 'primary', cell: a => <span className="results-module"><strong>{a.course_title}</strong><small>{a.course_kind === 'simulation' && <Badge tone="primary" icon={Crosshair}>{t(lang, 'shared.simulation')}</Badge>}{a.is_exam && <Badge tone="indigo" icon={FileQuestion}>{t(lang, 'shared.exam')}</Badge>}{a.module_title}</small></span> },
    { id: 'date', header: t(lang, 'generic.date'), cell: a => <span className="ui-muted">{day(a.attempted_at)}</span> },
    { id: 'score', header: t(lang, 'generic.score'), mobile: 'full', className: 'results-score-cell', cell: a => <span className="results-score"><b>{Math.round(a.score)}%</b>
      <ProgressBar size="md" animate value={a.score} tone={a.passed ? 'success' : 'warning'} label={a.module_title + ' — score'} /></span> },
    { id: 'result', header: t(lang, 'results.result'), cell: a => <OutcomeBadge passed={a.passed} lang={lang} /> },
    { id: 'action', header: t(lang, 'generic.action'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: a =>
      <Button size="sm" variant="ghost" iconRight={ChevronRight} onClick={() => setSelected(a)} aria-label={t(lang, 'results.viewDetails') + a.module_title}>{t(lang, 'results.view')}</Button> },
  ];

  const loading = history.loading && !history.data;
  const pageRef = useReveal<HTMLDivElement>([history.data, courses.data, current, pageSize]);

  return <div className="ds-page" ref={pageRef}>
    <PageHeader eyebrow={t(lang, 'results.sensiJourney')} title={t(lang, 'results.myResults')}
      description={t(lang, 'results.trackYourProgressScoresAndCertificates')}
      aside={!loading && <ShieldIllustration chips={[
        { icon: Award, label: t(lang, 'results.certificateCount', { count: certificates.length }) },
        { icon: Trophy, label: avgScore == null ? t(lang, 'results.firstScoreToCome') : t(lang, 'results.averageScore', { value: Math.round(avgScore) }), tone: 'cyan' },
      ]} />} />

    <section className="ui-kpi-grid" aria-label={t(lang, 'results.myIndicators')}>
      <KpiCard loading={courses.loading && !courses.data} title={t(lang, 'results.overallProgress')} icon={Gauge} value={overall} suffix="%"
        meta={t(lang, 'results.averageAcrossYourCourses')}
        progress={{ value: overall, tone: overall >= 100 ? 'success' : 'primary', label: t(lang, 'results.overallProgress') }} />
      <KpiCard loading={loading} title={t(lang, 'results.averageScore2')} icon={BarChart3} value={avgScore == null ? null : Math.round(avgScore)} suffix="%"
        trend={trend} trendLabel={t(lang, 'results.ptsVsPrevious30Days')}
        meta={avgScore == null ? t(lang, 'results.noAssessmentYet') : t(lang, 'results.acrossGraded', { count: graded.length })}
        progress={avgScore == null ? undefined : { value: avgScore, tone: 'primary', label: t(lang, 'results.averageScore2') }} />
      <KpiCard loading={courses.loading && !courses.data} title={t(lang, 'results.completedCourses')} icon={CheckCheck} tone="success" value={completed}
        meta={t(lang, 'results.outOfCourses', { length: courseList.length })}
        progress={{ value: courseList.length ? completed / courseList.length * 100 : 0, tone: 'success', label: t(lang, 'results.completedCourses') }} />
      <KpiCard loading={loading} title={t(lang, 'results.certificatesEarned')} icon={Award} tone="success" value={certificates.length}
        meta={certificates.length ? t(lang, 'results.downloadableAtAnyTime') : t(lang, 'results.completeACourseToEarnOne')} />
    </section>

    {history.error != null && <ErrorNotice error={history.error} lang={lang}><Button size="sm" onClick={history.reload}>{t(lang, 'results.retry')}</Button></ErrorNotice>}

    <section aria-labelledby="results-certificates" data-reveal>
      <div className="results-section-head"><h2 id="results-certificates" className="ui-section-title">{t(lang, 'results.certificatesEarned')}</h2>
        {certificates.length > 0 && <Badge tone="success">{certificates.length}</Badge>}</div>
      {loading ? <div className="ui-certificate-grid">{[0, 1, 2].map(i => <Card key={i} padding="md" className="results-skeleton"><Skeleton width={36} height={36} /><Skeleton width="70%" /><Skeleton width="45%" /></Card>)}</div>
        : certificates.length ? <div className="ui-certificate-grid">{certificates.map(c => <CertificateCard key={c.course_id} lang={lang} title={c.title} url={c.url}
            completedAt={parseServerDate(c.completed_at).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })} score={courseScore(c.course_id)} />)}</div>
        : <Card padding="none"><EmptyState compact icon={Award} tone="success" title={t(lang, 'results.noCertificateYet')}
            description={t(lang, 'results.completeEveryModuleOfACourse')}
            action={<ButtonLink variant="primary" href="#/courses" icon={BookOpen}>{t(lang, 'results.seeMyCourses')}</ButtonLink>} /></Card>}
    </section>

    <Card padding="none" aria-labelledby="results-history" data-reveal>
      <div className="results-history-head">
        <CardHeader id="results-history" icon={ClipboardCheck} title={t(lang, 'results.attemptHistory')}
          description={t(lang, 'results.findYourLatestAssessmentsAndTheir')} />
        {attempts.length > 0 && <FilterBar count={t(lang, 'results.attemptCount', { count: filtered.length })}
          actions={anyFilter && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'results.reset')}</Button>}>
          <SearchInput value={search} onChange={changed(setSearch)} label={t(lang, 'results.searchAttempts')} placeholder={t(lang, 'results.searchACourseOrModule')} />
          <Select size="sm" aria-label={t(lang, 'results.period')} value={period} onChange={e => changed(setPeriod)(e.target.value as Period)} options={[
            { value: 'all', label: t(lang, 'results.allTime') }, { value: '7', label: t(lang, 'results.last7Days') },
            { value: '30', label: t(lang, 'results.last30Days') }, { value: '90', label: t(lang, 'results.last3Months') }]} />
          <Select size="sm" aria-label={t(lang, 'results.result')} value={outcome} onChange={e => changed(setOutcome)(e.target.value as Outcome)} options={[
            { value: 'all', label: t(lang, 'results.allResults') }, { value: 'passed', label: t(lang, 'results.passed') }, { value: 'review', label: t(lang, 'results.toReview') }]} />
          <Select size="sm" aria-label={t(lang, 'results.type')} value={kind} onChange={e => changed(setKind)(e.target.value as typeof kind)} options={[
            { value: 'all', label: t(lang, 'results.allTypes') }, { value: 'course', label: t(lang, 'results.courses') }, { value: 'simulation', label: t(lang, 'nav.simulations') }]} />
        </FilterBar>}
      </div>
      <DataTable columns={columns} rows={visible} rowKey={a => a.id} loading={loading} skeletonRows={4} onRowClick={setSelected} label={t(lang, 'results.attemptHistory')}
        empty={attempts.length
          ? <EmptyState compact icon={SearchX} title={t(lang, 'results.noResults')} description={t(lang, 'results.noAttemptMatchesTheseFilters')}
              action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'results.resetFilters')}</Button>} />
          : <EmptyState icon={FileClock} title={t(lang, 'results.noAttemptsYet')} description={t(lang, 'results.startACourseToSeeYour')}
              action={<ButtonLink variant="primary" href="#/courses" icon={BookOpen}>{t(lang, 'results.exploreMyCourses')}</ButtonLink>} />}
        footer={filtered.length > 10 && <Pagination page={current} pageSize={pageSize} total={filtered.length} sizes={[10, 25, 50]} onPage={setPage} onPageSize={size => { setPageSize(size); setPage(1); }}
          labels={{ range: (from, to, total) => t(lang, 'results.ofAttempts', { from, to, total }),
            previous: t(lang, 'results.previousPage'), next: t(lang, 'results.nextPage'), perPage: t(lang, 'results.historyPagination'), page: n => `Page ${n}` }} />} />
    </Card>

    {selected && <AttemptDrawer attempt={selected} all={attempts} lang={lang} onClose={() => setSelected(null)} />}
  </div>;
}

function OutcomeBadge({ passed, lang }: { passed: boolean; lang: Lang }) {
  return passed ? <StatusBadge tone="success">{t(lang, 'results.passed')}</StatusBadge> : <StatusBadge tone="warning">{t(lang, 'results.toReview')}</StatusBadge>;
}

/** Attempt detail: score, points, and how this module went across all of the learner's attempts. */
function AttemptDrawer({ attempt, all, lang, onClose }: { attempt: Attempt; all: Attempt[]; lang: Lang; onClose: () => void }) {
  const date = parseServerDate(attempt.attempted_at);
  const sameModule = all.filter(a => attemptKey(a) === attemptKey(attempt)).sort((a, b) => parseServerDate(a.attempted_at).getTime() - parseServerDate(b.attempted_at).getTime());
  const best = Math.max(...sameModule.map(a => a.score));
  const index = sameModule.findIndex(a => a.id === attempt.id) + 1;
  const rows: [string, React.ReactNode][] = [
    [t(lang, 'results.course'), attempt.course_title],
    ['Module', attempt.module_title],
    ['Date', `${date.toLocaleDateString(lang, { dateStyle: 'long' })} · ${date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}`],
    ...(attempt.max_score ? [[t(lang, 'results.pointsEarned'), `${attempt.raw_score ?? 0} / ${attempt.max_score}`] as [string, React.ReactNode]] : []),
    [t(lang, 'results.attempt'), t(lang, 'results.ofOnThisModule', { index, length: sameModule.length })],
    ...(sameModule.length > 1 ? [[t(lang, 'results.bestScore'), `${Math.round(best)}%`] as [string, React.ReactNode]] : []),
  ];
  return <Modal placement="side" title={t(lang, 'results.attemptResult')} subtitle={attempt.module_title} icon={<ClipboardCheck size={20} />} onClose={onClose}
    footer={<><ButtonLink href={attempt.course_kind === 'simulation' ? '#/simulations' : '#/courses/' + attempt.course_id}>{t(lang, attempt.course_kind === 'simulation' ? 'simulations.backToSimulations' : 'results.viewCourse')}</ButtonLink>
      <ButtonLink variant="primary" href={attempt.is_exam ? (attempt.course_kind === 'exam' ? '#/exams/' + attempt.course_id : '#/courses/' + attempt.course_id + '/exam') : (attempt.course_kind === 'simulation' ? '#/simulations/' : '#/modules/') + attempt.module_id} icon={RotateCcw}>{attempt.passed ? t(lang, 'results.reviewModule') : t(lang, 'results.retryModule')}</ButtonLink></>}>
    <div className="ui-form">
      <div className={'results-drawer-score' + (attempt.passed ? ' is-passed' : '')}>
        <span>{t(lang, 'generic.score')}</span><strong>{Math.round(attempt.score)}%</strong>
        <ProgressBar size="md" animate value={attempt.score} tone={attempt.passed ? 'success' : 'warning'} label={t(lang, 'generic.score')} />
        <OutcomeBadge passed={attempt.passed} lang={lang} />
      </div>
      <dl className="ui-details results-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {!attempt.passed && <p className="ui-hint">{t(lang, 'results.reviewTheModuleExplanationsThenRetake')}</p>}
    </div>
  </Modal>;
}
