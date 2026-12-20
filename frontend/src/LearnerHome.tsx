import { ArrowRight, BookOpen, CalendarClock, CheckCheck, Gauge, KeyRound, Layers3, MailCheck, RotateCcw, SearchX, ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { Lang, User } from './types';
import type { CourseSummary } from './platform-api';
import { categoryLabel, t } from './i18n';
import { dateLocale } from './languages';
import { useReveal } from './animations';
import {
  Button, ButtonLink, Card, EmptyState, ErrorNotice, FilterBar, IconTile, KpiCard, ProgressBar, SearchInput, Segmented, Select, Signal, Skeleton,
} from './components/ui';
import { CourseCard, LEVELS, LearnerHero, ShieldIllustration, courseTheme, levelName } from './components/shared';
import './learner-home.css';

type Tab = 'all' | 'mandatory' | 'progress' | 'completed';
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const dateOf = (value: string) => new Date(value.length === 10 ? value + 'T12:00:00' : value);

/** Learner home ("Mes formations"). Same data and filters as before; only the presentation changed. */
export function LearnerHome({ lang, user, courses, loading, error, reload }: {
  lang: Lang; user: User; courses: CourseSummary[]; loading: boolean; error: unknown; reload: () => void;
}) {
  const [search, setSearch] = useState(''), [tab, setTab] = useState<Tab>('all'), [category, setCategory] = useState('all'), [level, setLevel] = useState('all');
  const formatDate = (value: string) => dateOf(value).toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'long' });

  const completed = courses.filter(c => c.completion_pct >= 100);
  const mandatory = courses.filter(c => c.is_mandatory && c.assigned && c.completion_pct < 100);
  const started = courses.filter(c => c.completion_pct > 0 && c.completion_pct < 100);
  const overall = courses.length ? Math.round(courses.reduce((sum, c) => sum + c.completion_pct, 0) / courses.length) : 0;
  const upcoming = [...mandatory].sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999')).slice(0, 3);
  const nextDeadline = upcoming.find(c => c.deadline)?.deadline;

  const inTab = (c: CourseSummary, value: Tab) => value === 'all' || (value === 'mandatory' && c.is_mandatory && c.assigned)
    || (value === 'progress' && c.completion_pct > 0 && c.completion_pct < 100) || (value === 'completed' && c.completion_pct >= 100);
  const query = normalize(search.trim());
  const visible = courses.filter(c => inTab(c, tab) && (category === 'all' || c.category === category)
    && (level === 'all' || c.level === Number(level)) && normalize(c.title + ' ' + c.description).includes(query));
  const filtered = !!query || tab !== 'all' || category !== 'all' || level !== 'all';
  const reset = () => { setSearch(''); setTab('all'); setCategory('all'); setLevel('all'); };
  const count = (value: Tab) => courses.filter(c => inTab(c, value)).length;

  const page = useReveal<HTMLDivElement>([loading]);
  const firstName = user.name.trim().split(/\s+/)[0];

  return <div className="ds-page learner-home" ref={page}>
    <LearnerHero greeting={t(lang, 'learnerHome.hello', { firstName })} eyebrow={t(lang, 'learnerHome.yourLearningSpace')}
      title={t(lang, 'learnerHome.betterHabits')} accent={t(lang, 'learnerHome.whenTheyMatter')}
      description={t(lang, 'learnerHome.shortPracticalCoursesToStrengthenYour')}
      footnote={<><ShieldCheck size={14} aria-hidden="true" />{t(lang, 'learnerHome.yourProgressIsSavedAutomatically')}</>}
      art={<ShieldIllustration chips={[
        { icon: MailCheck, label: t(lang, 'learnerHome.suspiciousEmailReported') },
        { icon: KeyRound, label: t(lang, 'learnerHome.strongerPassword'), tone: 'cyan' },
      ]} />} />

    <section className="ui-kpi-grid" aria-label={t(lang, 'learnerHome.yourProgress')}>
      <KpiCard loading={loading} title={t(lang, 'learnerHome.availableCourses')} icon={Layers3} value={courses.length}
        meta={t(lang, 'learnerHome.inProgress', { length: started.length })} />
      <KpiCard loading={loading} title={t(lang, 'learnerHome.completedCourses')} icon={CheckCheck} tone="success" value={completed.length}
        meta={t(lang, 'learnerHome.outOfCourses', { length: courses.length })}
        progress={{ value: courses.length ? completed.length / courses.length * 100 : 0, tone: 'success', label: t(lang, 'learnerHome.completedCourses') }} />
      <KpiCard loading={loading} title={t(lang, 'learnerHome.requiredToComplete')} icon={CalendarClock}
        tone={mandatory.some(c => c.overdue) ? 'warning' : 'primary'} value={mandatory.length}
        meta={mandatory.length ? (nextDeadline ? t(lang, 'learnerHome.nextDeadline', { value: formatDate(nextDeadline) }) : t(lang, 'learnerHome.noDeadlineSet')) : t(lang, 'learnerHome.allCaughtUp')} />
      <KpiCard loading={loading} title={t(lang, 'learnerHome.overallProgress')} icon={Gauge} value={overall} suffix="%"
        meta={t(lang, 'learnerHome.averageAcrossYourCourses')}
        progress={{ value: overall, tone: overall >= 100 ? 'success' : 'primary', label: t(lang, 'learnerHome.overallProgress') }} />
    </section>

    {!loading && (started.length > 0 || upcoming.length > 0) && <div className="learner-focus" data-reveal>
      {started.length > 0 && <ContinueLearning courses={started.slice(0, 3)} lang={lang} />}
      {upcoming.length > 0 && <Card className="learner-deadlines" aria-labelledby="learner-deadlines">
        <h2 id="learner-deadlines" className="ui-section-title">{t(lang, 'learnerHome.yourUpcomingDeadlines')}</h2>
        {upcoming.map(c => <Signal key={c.id} variant="row" icon={CalendarClock} tone={c.overdue ? 'warning' : 'primary'} title={c.title}
          description={c.overdue ? t(lang, 'learnerHome.overdue') + (c.deadline ? ' · ' + formatDate(c.deadline) : '') : c.deadline ? t(lang, 'learnerHome.due') + formatDate(c.deadline) : t(lang, 'learnerHome.noDeadline')}
          href={'#/courses/' + c.id} action={t(lang, 'learnerHome.open')} />)}
      </Card>}
    </div>}

    <section className="learner-library" aria-labelledby="learner-library-title">
      <div className="learner-library-head" data-reveal>
        <div><h2 id="learner-library-title">{t(lang, 'learnerHome.exploreCourses')}</h2>
          <p>{t(lang, 'learnerHome.quicklyFindYourNextCourse')}</p></div>
        {!loading && <span className="learner-library-count">{t(lang, 'learnerHome.courseCount', { count: courses.length })}</span>}
      </div>
      <Segmented label={t(lang, 'learnerHome.filterByState')} value={tab} onChange={setTab} options={([
        ['all', t(lang, 'learnerHome.all')], ['mandatory', t(lang, 'learnerHome.required')], ['progress', t(lang, 'learnerHome.inProgress2')], ['completed', t(lang, 'learnerHome.completed')],
      ] as const).map(([value, label]) => ({ value, label: <>{label}{!loading && <span className="learner-tab-count">{count(value)}</span>}</> }))} />
      <FilterBar count={loading ? undefined : t(lang, 'learnerHome.courseCount', { count: visible.length })}
        actions={filtered && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'learnerHome.reset')}</Button>}>
        <SearchInput value={search} onChange={setSearch} label={t(lang, 'learnerHome.searchCourses')} placeholder={t(lang, 'learnerHome.searchCourses2')} />
        <Select size="sm" aria-label={t(lang, 'learnerHome.topic')} value={category} onChange={e => setCategory(e.target.value)}
          options={[{ value: 'all', label: t(lang, 'learnerHome.allTopics') }, ...[...new Set(courses.map(c => c.category))].map(value => ({ value, label: categoryLabel(value, lang) }))]} />
        <Select size="sm" aria-label={t(lang, 'learnerHome.level')} value={level} onChange={e => setLevel(e.target.value)}
          options={[{ value: 'all', label: t(lang, 'learnerHome.allLevels') }, ...LEVELS.map(n => ({ value: String(n), label: levelName(n, lang) }))]} />
      </FilterBar>

      {error != null ? <ErrorNotice error={error} lang={lang}><Button size="sm" onClick={reload}>{t(lang, 'learnerHome.retry')}</Button></ErrorNotice>
        : loading ? <div className="ui-course-grid" aria-busy="true">{[0, 1, 2].map(i => <Card key={i} padding="md" className="learner-skeleton">
            <Skeleton width={36} height={36} /><Skeleton width="70%" height={18} /><Skeleton width="90%" /><Skeleton width="50%" /><Skeleton height={6} /></Card>)}</div>
        : visible.length ? <div className="ui-course-grid">{visible.map(c => <CourseCard key={c.id} lang={lang} href={'#/courses/' + c.id} formatDate={formatDate}
            course={{ id: c.id, title: c.title, description: c.description, category: c.category, categoryLabel: categoryLabel(c.category, lang), level: c.level,
              modulesCount: c.modules.length, progress: c.completion_pct, mandatory: c.assigned && c.is_mandatory, deadline: c.deadline, overdue: c.overdue }} />)}</div>
        : <Card padding="none">{courses.length
            ? <EmptyState icon={SearchX} title={t(lang, 'learnerHome.noMatchingCourse')} description={t(lang, 'learnerHome.tryAnotherSearchOrOtherFilters')}
                action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'learnerHome.resetFilters')}</Button>} />
            : <EmptyState icon={BookOpen} title={t(lang, 'learnerHome.noCoursesYet')} description={t(lang, 'learnerHome.yourCoursesWillAppearHereAs')} />}</Card>}
    </section>
  </div>;
}

/** "Continuer votre parcours": the courses in progress (up to three), each resuming at its next module. */
function ContinueLearning({ courses, lang }: { courses: CourseSummary[]; lang: Lang }) {
  return <Card className="learner-continue" aria-labelledby="learner-continue">
    <div className="learner-continue-head"><IconTile icon={Sparkles} /><h2 id="learner-continue" className="ui-section-title">{t(lang, 'learnerHome.continueLearning')}</h2></div>
    <div className={'learner-continue-list' + (courses.length > 1 ? ' is-multi' : '')}>
      {courses.map(course => {
        const index = Math.max(0, course.modules.findIndex(m => m.completion_pct < 100));
        const next = course.modules[index], theme = courseTheme(course.category);
        return <article key={course.id} className={'learner-continue-item ui-tone-' + theme.tone}>
          <span className="learner-continue-category">{categoryLabel(course.category, lang)}</span>
          <h3>{course.title}</h3>
          <p>{t(lang, 'learnerHome.moduleOf', { value: index + 1, length: course.modules.length })}{next ? ' · ' + next.title : ''}</p>
          <div className="learner-continue-progress"><span>{t(lang, 'learnerHome.progress')} <b>{Math.round(course.completion_pct)}%</b></span>
            <ProgressBar size="md" animate value={course.completion_pct} tone="primary" label={course.title + ' — ' + t(lang, 'learnerHome.progress2')} /></div>
          <ButtonLink variant="primary" size="sm" iconRight={ArrowRight} href={next ? '#/modules/' + next.id : '#/courses/' + course.id}>{t(lang, 'learnerHome.continue')}</ButtonLink>
        </article>;
      })}
    </div>
  </Card>;
}
