import { useId, useState } from 'react';
import { CheckCheck, Crosshair, Layers3, PlayCircle, SearchX } from 'lucide-react';
import type { Lang } from '../types';
import { platform, type CourseSummary } from '../platform-api';
import { categoryLabel, t } from '../i18n';
import { dateLocale } from '../languages';
import { useContentLang } from '../contentLanguage';
import { useLoader } from '../hooks/useManagement';
import { useReveal } from '../animations';
import { Button, Card, EmptyState, ErrorNotice, PageHeader, Skeleton, Tabs, tabPanelProps } from '../components/ui';
import { CourseCard } from '../components/shared';
import './simulations.css';

type Tab = 'all' | 'todo' | 'passed';
const dateOf = (value: string) => new Date(value.length === 10 ? value + 'T12:00:00' : value);

/** Where a simulation opens: its next unfinished module (most simulations have exactly one). */
export function simulationHref(course: CourseSummary) {
  const next = course.modules.find(module => module.completion_pct < 100) || course.modules[0];
  return next ? '#/simulations/' + next.id : '#/courses/' + course.id;
}

/** "Simulations": the learner's simulations, separate from "Mes formations" (same catalogue and assignments). */
export function SimulationsPage({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  const contentLang = useContentLang(), idBase = useId();
  const state = useLoader<{ courses: CourseSummary[] }>(signal => platform.courses(contentLang, signal), lang + ':' + contentLang, onSessionExpired);
  const [tab, setTab] = useState<Tab>('all');
  const simulations = (state.data?.courses ?? []).filter(course => course.kind === 'simulation');
  const passed = (course: CourseSummary) => course.completion_pct >= 100;
  const visible = simulations.filter(course => tab === 'all' || (tab === 'passed') === passed(course));
  const formatDate = (value: string) => dateOf(value).toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'long' });
  const page = useReveal<HTMLDivElement>([state.loading]);

  return <div className="ds-page sim-library" ref={page}>
    <PageHeader eyebrow={t(lang, 'simulations.eyebrow')} title={t(lang, 'simulations.title')} description={t(lang, 'simulations.description')} />
    <Tabs idBase={idBase} label={t(lang, 'simulations.filter')} value={tab} onChange={setTab} items={[
      { id: 'all', label: t(lang, 'simulations.all'), icon: Layers3, count: state.loading ? undefined : simulations.length },
      { id: 'todo', label: t(lang, 'simulations.toDo'), icon: PlayCircle, count: state.loading ? undefined : simulations.filter(c => !passed(c)).length },
      { id: 'passed', label: t(lang, 'simulations.passedTab'), icon: CheckCheck, count: state.loading ? undefined : simulations.filter(passed).length },
    ]} />
    <div {...tabPanelProps(idBase, tab)}>
      {state.error != null ? <ErrorNotice error={state.error} lang={lang}><Button size="sm" onClick={state.reload}>{t(lang, 'retry')}</Button></ErrorNotice>
        : state.loading ? <div className="ui-course-grid" aria-busy="true">{[0, 1, 2].map(i => <Card key={i} padding="md" className="learner-skeleton">
            <Skeleton width={36} height={36} /><Skeleton width="70%" height={18} /><Skeleton width="90%" /><Skeleton height={6} /></Card>)}</div>
        : visible.length ? <div className="ui-course-grid">{visible.map(c => <CourseCard key={c.id} lang={lang} href={simulationHref(c)} formatDate={formatDate}
            course={{ id: c.id, title: c.title, description: c.description, category: c.category, categoryLabel: categoryLabel(c.category, lang), level: c.level,
              modulesCount: c.modules.length, progress: c.completion_pct, mandatory: c.assigned && c.is_mandatory, deadline: c.deadline, overdue: c.overdue, kind: 'simulation' }} />)}</div>
        : <Card padding="none">{simulations.length
            ? <EmptyState icon={SearchX} title={t(lang, 'simulations.noneInTab')} description={t(lang, 'simulations.noneInTabHint')} />
            : <EmptyState icon={Crosshair} title={t(lang, 'simulations.none')} description={t(lang, 'simulations.noneHint')} />}</Card>}
    </div>
  </div>;
}
