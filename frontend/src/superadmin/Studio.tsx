import { useEffect, useId, useRef, useState } from 'react';
import { Archive, ArrowLeftRight, BookOpen, Check, Copy, Library, ChevronDown, Crosshair, FileQuestion, Download, Eye, Globe, KeyRound, Pencil, Plug, Plus, RotateCcw, SearchX, Send, Sparkles, Trash2, TriangleAlert, Upload } from 'lucide-react';
import type { Lang } from '../types';
import type { Course, ImportedCourse } from '../management-types';
import { managementApi, downloadText, waitForJob } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import { useReveal } from '../animations';
import {
  Badge, Button, Card, CardHeader, CheckCard, Disclosure, EmptyState, ErrorNotice, Field, FilterBar, FormSection, Input, LoadingState, Modal, PageHeader, PasswordInput,
  Menu, SearchInput, Select, Skeleton, StatusBadge, Tabs, TextArea, tabPanelProps, toast, useErrorToast, type MenuItem,
} from '../components/ui';
import { CourseCard, LEVELS, levelName } from '../components/shared';
import { CATEGORIES, categoryName } from '../CourseEditor';
import { SimulationDraftReview } from '../studio/SimulationEditor';
import { StudioContext, studioScope, useStudio, type StudioRole } from '../studio/context';
import './superadmin.css';
import { t, tOr } from '../i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
const KIND_KEY = 'waresens-studio-kind';
type Kind = 'course' | 'simulation' | 'exam';
const AI_PROMPT = 'Create an original French-language cybersecurity training course for Waresens (translations are generated separately after review). Return only JSON: {"courses":[{"title":"","description":"","category":"phishing","level":1,"modules":[{"title":"","content_type":"learning_blocks","content":{"type":"learning_blocks","schema_version":2,"blocks":[{"id":"text_1","kind":"text","title":"","body":""},{"id":"quiz_1","kind":"mcq_single","title":"","body":"","choices":["",""],"correct_answer":0,"explanation":""}]}}]}]}. Use practical situations, actionable explanations, reserved .example/.invalid domains, no real secrets. No HTML, no remote tracking, no publication. Do not invent organization policies or sources. Theme and audience: ';

type Source = 'mine' | 'catalog';

/** Course studio, shown with the same CourseCard as the learner home (admin mode). The SUPERADMIN edits the
 *  shared catalogue; an Organization ADMIN edits its own courses and browses the catalogue read-only. */
export function StudioPage({ lang, onSessionExpired, role = 'superadmin' }: Props & { role?: StudioRole }) {
  const scope = studioScope(role), orgAdmin = role === 'admin';
  const [source, setSource] = useState<Source>('mine');
  const browsing = orgAdmin && source === 'catalog';
  const resource = useResource<{ courses: Course[] }>(browsing ? '/studio/catalog' : '/studio/courses', onSessionExpired);
  // An organisation exam may draw on the catalogue's courses as well as its own.
  const shared = useResource<{ courses: Course[] }>(orgAdmin ? '/studio/catalog' : null, onSessionExpired);
  const action = useAction(onSessionExpired);
  const sourceId = useId();
  const [search, setSearch] = useState(''), [category, setCategory] = useState('all'), [level, setLevel] = useState('all'), [status, setStatus] = useState('all');
  const [creating, setCreating] = useState(false), [aiExam, setAiExam] = useState(false), [importing, setImporting] = useState(false), [transfer, setTransfer] = useState(false);
  // Courses and simulations share the catalogue; the tab decides which kind is listed and created.
  // Remembered for this tab session so coming back from the editor lands on the same list.
  const [kind, setKindState] = useState<Kind>(() => { try { const saved = sessionStorage.getItem(KIND_KEY); return saved === 'simulation' || saved === 'exam' ? saved : 'course'; } catch { return 'course'; } });
  const setKind = (next: Kind) => { setKindState(next); try { sessionStorage.setItem(KIND_KEY, next); } catch { /* storage unavailable */ } };
  const idBase = useId(), simulations = kind === 'simulation', examsTab = kind === 'exam';
  const [bulk, setBulk] = useState(false);
  useErrorToast(action.error, lang);
  const catalogue = resource.data?.courses || [];
  const all = catalogue.filter(c => (c.kind || 'course') === kind);
  const query = search.trim().toLowerCase();
  const rows = all.filter(c => (status === 'all' || c.status === status) && (category === 'all' || c.category === category) && (level === 'all' || c.level === Number(level))
    && (c.title + ' ' + c.description).toLowerCase().includes(query));
  const filtered = !!query || status !== 'all' || category !== 'all' || level !== 'all';
  const reset = () => { setSearch(''); setCategory('all'); setLevel('all'); setStatus('all'); };
  const editor = (course: Course) => browsing ? '#/courses/' + course.id : scope.base + '/' + course.id;
  async function duplicate(course: Course) {
    await action.run(async () => {
      const { course: copy } = await managementApi.post<{ course: Course }>('/studio/courses/' + course.id + '/duplicate');
      toast.success(t(lang, 'courseEditor.courseDuplicated'), t(lang, 'courseEditor.theCopyIsADraft'));
      location.hash = scope.base + '/' + copy.id;
    });
  }

  async function lifecycle(course: Course, verb: 'publish' | 'archive' | 'restore') {
    const titles = { publish: t(lang, 'superadmin.coursePublished'), archive: t(lang, 'superadmin.courseArchived'), restore: t(lang, 'superadmin.courseRestored') };
    if (await action.run(async () => { await managementApi.post('/studio/courses/' + course.id + '/' + verb); resource.reload(); })) toast.success(titles[verb], course.title);
  }
  async function remove(course: Course) {
    if (!window.confirm(t(lang, 'superadmin.deleteThisCannotBeUndone', { title: course.title }))) return;
    if (await action.run(async () => { await managementApi.remove('/studio/courses/' + course.id); resource.reload(); })) toast.success(t(lang, 'superadmin.courseDeleted'), course.title);
  }
  const actionsFor = (course: Course): MenuItem[] => browsing ? [
    { label: t(lang, 'studio.preview'), icon: Eye, onSelect: () => { location.hash = editor(course); } },
    { label: t(lang, 'studio.duplicateToMyCourses'), icon: Copy, onSelect: () => void duplicate(course) },
  ] : [
    { label: t(lang, 'superadmin.edit'), icon: Pencil, onSelect: () => { location.hash = editor(course); } },
    { label: t(lang, 'studio.duplicate'), icon: Copy, onSelect: () => void duplicate(course) },
    { label: t(lang, 'superadmin.translations'), icon: Globe, onSelect: () => { location.hash = editor(course); } },
    ...(course.status !== 'published' && course.status !== 'archived' ? [{ label: t(lang, 'superadmin.publish'), icon: Send, onSelect: () => void lifecycle(course, 'publish') }] : []),
    course.status === 'archived'
      ? { label: t(lang, 'superadmin.restore'), icon: RotateCcw, onSelect: () => void lifecycle(course, 'restore') }
      : { label: t(lang, 'superadmin.archive'), icon: Archive, onSelect: () => void lifecycle(course, 'archive') },
    { label: t(lang, 'superadmin.delete'), icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void remove(course) },
  ];
  async function exportCatalogue() {
    if (await action.run(async () => {
      const data = await managementApi.get<{ courses: unknown[] }>('/superadmin/catalog/export');
      downloadText('waresens-catalogue-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data, null, 2), 'application/json');
    })) toast.success(t(lang, 'superadmin.catalogueExported'));
  }
  const option = (value: string, label: string) => ({ value, label });
  const page = useReveal<HTMLDivElement>([resource.data]);

  return <StudioContext.Provider value={scope}><div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'superadmin.studioCourses')} title={t(lang, 'superadmin.courseStudio')}
      description={t(lang, orgAdmin ? 'studio.orgStudioDescription' : 'superadmin.theCatalogSharedByEveryOrganization')}
      actions={!browsing && <>
        {!orgAdmin && <Menu label={t(lang, 'superadmin.catalogue')} triggerClassName="ui-button ui-button-secondary ui-button-md"
          trigger={<><ArrowLeftRight size={16} aria-hidden="true" />{t(lang, 'superadmin.catalogue')}<ChevronDown size={14} aria-hidden="true" /></>} items={[
            { label: t(lang, 'superadmin.exportCatalogue'), icon: Download, onSelect: () => void exportCatalogue() },
            { label: t(lang, 'superadmin.importCatalogue'), icon: Upload, onSelect: () => setTransfer(true) },
          ]} />}
        {kind === 'course' && <Button icon={FileQuestion} onClick={() => setBulk(true)}>{t(lang, 'exams.bulkGenerate')}</Button>}
        <Button icon={Sparkles} onClick={() => examsTab ? setAiExam(true) : setImporting(true)}>{t(lang, examsTab ? 'exams.aiCreate' : 'superadmin.aiImport')}</Button>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t(lang, simulations ? 'superadmin.createSimulation' : examsTab ? 'exams.createExam' : 'superadmin.createCourse')}</Button>
      </>} />

    {orgAdmin && <Tabs idBase={sourceId} label={t(lang, 'studio.courseSource')} value={source} onChange={next => { setSource(next); reset(); }} items={[
      { id: 'mine', label: t(lang, 'studio.myCourses'), icon: Pencil },
      { id: 'catalog', label: t(lang, 'studio.sharedCatalogue'), icon: Library },
    ]} />}
    {browsing && <p className="ui-hint">{t(lang, 'studio.sharedCatalogueHint')}</p>}
    <Tabs idBase={idBase} label={t(lang, 'superadmin.catalogueKind')} value={kind} onChange={next => { setKind(next); reset(); }} items={[
      { id: 'course', label: t(lang, 'superadmin.coursesTab'), icon: BookOpen, count: resource.data ? catalogue.filter(c => (c.kind || 'course') === 'course').length : undefined },
      { id: 'simulation', label: t(lang, 'superadmin.simulationsTab'), icon: Crosshair, count: resource.data ? catalogue.filter(c => c.kind === 'simulation').length : undefined },
      { id: 'exam', label: t(lang, 'exams.title'), icon: FileQuestion, count: resource.data ? catalogue.filter(c => c.kind === 'exam').length : undefined },
    ]} />
    <div {...tabPanelProps(idBase, kind)} className="sa-catalogue">

    <FilterBar count={resource.data ? t(lang, 'learnerHome.courseCount', { count: rows.length }) : undefined}
      actions={filtered && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'superadmin.reset')}</Button>}>
      <SearchInput value={search} onChange={setSearch} label={t(lang, 'superadmin.searchCourses')} placeholder={t(lang, 'superadmin.searchCourses2')} />
      <Select size="sm" aria-label={t(lang, 'superadmin.topic')} value={category} onChange={e => setCategory(e.target.value)}
        options={[option('all', t(lang, 'superadmin.allTopics')), ...CATEGORIES.map(c => option(c, categoryName(c, lang)))]} />
      <Select size="sm" aria-label={t(lang, 'superadmin.level')} value={level} onChange={e => setLevel(e.target.value)}
        options={[option('all', t(lang, 'superadmin.allLevels')), ...LEVELS.map(n => option(String(n), levelName(n, lang)))]} />
      {!browsing && <Select size="sm" aria-label={t(lang, 'superadmin.status')} value={status} onChange={e => setStatus(e.target.value)} options={[option('all', t(lang, 'superadmin.allStatuses')),
        option('draft', t(lang, 'superadmin.drafts')), option('published', t(lang, 'superadmin.published')), option('archived', t(lang, 'superadmin.archived'))]} />}
    </FilterBar>

    {resource.error != null && <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'superadmin.retry')}</Button></ErrorNotice>}
    {resource.loading && !resource.data ? <div className="ui-course-grid">{[0, 1, 2].map(i => <Card key={i} padding="md" className="sa-skeleton"><Skeleton width={36} height={36} /><Skeleton width="70%" height={18} /><Skeleton width="90%" /><Skeleton width="45%" /></Card>)}</div>
      : resource.data && (rows.length ? <div className="ui-course-grid">{rows.map(c => <CourseCard key={c.id} mode="admin" lang={lang} href={editor(c)} actions={actionsFor(c)}
          course={{ id: c.id, title: c.title, description: c.description, category: c.category, categoryLabel: categoryName(c.category, lang), level: c.level,
            modulesCount: c.modules_count || c.modules?.length || 0, status: c.status, needsConversion: c.requires_conversion, kind: c.kind }} />)}</div>
        : <Card padding="none">{all.length
          ? <EmptyState icon={SearchX} title={t(lang, 'superadmin.noMatchingCourse')} description={t(lang, 'superadmin.tryOtherFilters')}
              action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'superadmin.resetFilters')}</Button>} />
          : browsing ? <EmptyState icon={Library} title={t(lang, 'studio.sharedCatalogueEmpty')} />
          : simulations ? <EmptyState icon={Crosshair} title={t(lang, 'superadmin.noSimulationsYet')} description={t(lang, 'superadmin.createASimulationOrImport')}
              action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t(lang, 'superadmin.createSimulation')}</Button>} />
          : examsTab ? <EmptyState icon={FileQuestion} title={t(lang, 'exams.noExamsYet')} description={t(lang, 'exams.noExamsYetHint')}
              action={<Button variant="primary" icon={Sparkles} onClick={() => setAiExam(true)}>{t(lang, 'exams.aiCreate')}</Button>} />
          : <EmptyState icon={BookOpen} title={t(lang, 'superadmin.noCoursesYet')} description={t(lang, 'superadmin.createACourseOrImportA')}
              action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t(lang, 'superadmin.createCourse')}</Button>} />}</Card>)}
    </div>

    {transfer && <CatalogueImportDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setTransfer(false)}
      onImported={() => { resource.reload(); toast.success(t(lang, 'superadmin.catalogueImported')); }} />}
    {bulk && <BulkExamDialog lang={lang} onSessionExpired={onSessionExpired} courses={catalogue.filter(c => (c.kind || 'course') === 'course')} onClose={() => setBulk(false)} />}
    {aiExam && <AiExamDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setAiExam(false)} courses={[...catalogue,
      // Catalogue courses are offered only when their pool exists: an organisation cannot generate one for them.
      ...(shared.data?.courses || []).filter(c => c.exam_pool_count)].filter(c => (c.kind || 'course') === 'course')}
      ownIds={catalogue.map(c => c.id)} />}
    {creating && <CreateCourseDialog lang={lang} kind={kind} onSessionExpired={onSessionExpired} onClose={() => setCreating(false)} />}
    {importing && <CourseImportDialog lang={lang} kind={kind === 'exam' ? 'course' : kind} onSessionExpired={onSessionExpired} onClose={() => setImporting(false)}
      onImported={count => { resource.reload(); toast.success(t(lang, 'superadmin.draftsImported'), t(lang, 'superadmin.courseSToFinalizeInThe', { count })); }} />}
  </div></StudioContext.Provider>;
}

type CataloguePlan = { create: { title: string; kind: string; translations: number }[]; update: { title: string; kind: string; translations: number }[];
  translations: number; skipped_translations: number; warnings: string[] };

/** Imports a catalogue exported from another instance (courses, simulations and their translations): a first
 *  call previews what would change, nothing is written until the import is confirmed. */
function CatalogueImportDialog({ lang, onSessionExpired, onClose, onImported }: Props & { onClose: () => void; onImported: () => void }) {
  const action = useAction(onSessionExpired);
  const [data, setData] = useState<Record<string, unknown> | null>(null), [plan, setPlan] = useState<CataloguePlan | null>(null), [name, setName] = useState('');
  async function choose(file: File) {
    setName(file.name); setPlan(null); setData(null);
    await action.run(async () => {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
      const result = await managementApi.post<{ plan: CataloguePlan }>('/superadmin/catalog/import', { data: parsed, dry_run: true });
      setData(parsed); setPlan(result.plan);
    });
  }
  async function confirm() {
    if (data && await action.run(async () => { await managementApi.post('/superadmin/catalog/import', { data, dry_run: false }); })) { onImported(); onClose(); }
  }
  const row = (item: { title: string; kind: string; translations: number }, index: number) => <li key={index}>
    {item.kind === 'simulation' ? <Crosshair size={14} aria-hidden="true" /> : <BookOpen size={14} aria-hidden="true" />}
    <span>{item.title}</span><small>{t(lang, 'superadmin.translationCount', { count: item.translations })}</small></li>;
  return <Modal size="lg" title={t(lang, 'superadmin.importCatalogue')} subtitle={t(lang, 'superadmin.importCatalogueHint')}
    icon={<ArrowLeftRight size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
      <Button variant="primary" icon={Upload} loading={action.busy && !!plan} disabled={!plan || action.busy} onClick={() => void confirm()}>{t(lang, 'superadmin.confirmImport')}</Button></>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <label className="ui-button ui-button-secondary ui-button-md sa-file-button"><Upload size={16} aria-hidden="true" />{name || t(lang, 'superadmin.chooseAJsonFile')}
        <input type="file" accept=".json,application/json" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void choose(file); }} /></label>
      {plan && <FormSection title={t(lang, 'superadmin.reviewBeforeImport')}>
        <div className="ui-chips">
          <Badge tone="success">{t(lang, 'superadmin.toCreate', { count: plan.create.length })}</Badge>
          <Badge tone="primary">{t(lang, 'superadmin.toUpdate', { count: plan.update.length })}</Badge>
          <Badge tone="neutral">{t(lang, 'superadmin.translationCount', { count: plan.translations })}</Badge>
        </div>
        {plan.create.length > 0 && <div className="sa-plan"><h4>{t(lang, 'superadmin.newInCatalogue')}</h4><ul>{plan.create.map(row)}</ul></div>}
        {plan.update.length > 0 && <div className="sa-plan"><h4>{t(lang, 'superadmin.updatedInCatalogue')}</h4><ul>{plan.update.map(row)}</ul></div>}
        {plan.warnings.map((warning, index) => <p key={index} className="ui-hint"><TriangleAlert size={14} aria-hidden="true" /> {warning}</p>)}
        <p className="ui-hint">{t(lang, 'superadmin.catalogueImportRules')}</p>
      </FormSection>}
    </div>
  </Modal>;
}

/** Exam pools for several courses at once, generated in the background and stored (every exam stays disabled
 *  until the author reviews its pool in the course's Examen tab). */
function BulkExamDialog({ lang, onSessionExpired, courses, onClose }: Props & { courses: Course[]; onClose: () => void }) {
  const action = useAction(onSessionExpired);
  const [selected, setSelected] = useState<number[]>([]), [count, setCount] = useState(20), [progress, setProgress] = useState<{ done: number[]; total: number } | null>(null);
  const [result, setResult] = useState<{ done: number[]; failed: Record<string, string> } | null>(null);
  async function run() {
    setProgress({ done: [], total: selected.length });
    await action.run(async () => {
      const { job } = await managementApi.post<{ job: { id: string } }>('/integration/exam-drafts', { course_ids: selected, count });
      setResult(await waitForJob(job.id, undefined, { first: 5000, interval: 5000, onProgress: p => setProgress(p as { done: number[]; total: number }) }));
    });
    setProgress(null);
  }
  const title = (id: number | string) => courses.find(c => c.id === Number(id))?.title || String(id);
  return <Modal size="lg" title={t(lang, 'exams.bulkGenerate')} subtitle={t(lang, 'exams.bulkHint')} icon={<FileQuestion size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.close')}</Button>
      {!result && <Button variant="primary" icon={Sparkles} loading={action.busy} disabled={!selected.length} onClick={() => void run()}>{t(lang, 'exams.generateFor', { count: selected.length })}</Button>}</>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      {result ? <><p className="ui-hint">{t(lang, 'exams.bulkDone', { count: result.done.length })}</p>
          {Object.entries(result.failed).map(([id, reason]) => <p key={id} className="ui-hint"><TriangleAlert size={14} aria-hidden="true" /> {title(id)} : {reason}</p>)}</>
        : <><Field label={t(lang, 'exams.howMany')}><Input type="number" min={5} max={60} value={count} onChange={e => setCount(Number(e.target.value) || 20)} /></Field>
          {progress && <p className="ui-hint">{t(lang, 'exams.bulkProgress', { done: progress.done.length, total: progress.total })}</p>}
          <div className="ce-exam-sources">{courses.map(course => <CheckCard key={course.id} checked={selected.includes(course.id)} disabled={action.busy}
            onChange={checked => setSelected(checked ? [...selected, course.id] : selected.filter(id => id !== course.id))}>{course.title}</CheckCard>)}</div></>}
    </div>
  </Modal>;
}

/** A thematic exam drafted with AI: the exam is created with its source courses, and the sources without exam
 *  questions get a pool generated in the background. The exam stays disabled until the author reviews it. */
function AiExamDialog({ lang, onSessionExpired, courses, ownIds, onClose }: Props & { courses: Course[]; ownIds: number[]; onClose: () => void }) {
  const action = useAction(onSessionExpired), formId = useId(), { base } = useStudio();
  const [draft, setDraft] = useState({ title: '', description: '', category: 'phishing', level: 1 });
  const [selected, setSelected] = useState<number[]>([]), [count, setCount] = useState(20), [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Courses of the chosen topic first: they are the likely sources.
  const sorted = [...courses].sort((a, b) => Number(b.category === draft.category) - Number(a.category === draft.category) || a.title.localeCompare(b.title));
  const empty = selected.filter(id => ownIds.includes(id) && !courses.find(c => c.id === id)?.exam_pool_count);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.title.trim() || !selected.length) return;
    await action.run(async () => {
      const { course } = await managementApi.post<{ course: Course }>('/studio/courses', { ...draft, kind: 'exam' });
      await managementApi.put('/studio/courses/' + course.id + '/exam', { enabled: false, question_count: 10, max_attempts: 3, corrections: 'after_pass',
        source_course_ids: selected, require_sources_completed: true });
      if (empty.length) {
        setProgress({ done: 0, total: empty.length });
        const { job } = await managementApi.post<{ job: { id: string } }>('/integration/exam-drafts', { course_ids: empty, count });
        await waitForJob(job.id, undefined, { first: 5000, interval: 5000, onProgress: p => setProgress({ done: (p as { done: number[] }).done.length, total: empty.length }) });
      }
      location.hash = base + '/' + course.id;
    });
    setProgress(null);
  }
  return <Modal size="lg" title={t(lang, 'exams.aiCreate')} subtitle={t(lang, 'exams.aiCreateHint')} icon={<Sparkles size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Sparkles} loading={action.busy} disabled={!draft.title.trim() || !selected.length}>{t(lang, 'exams.aiCreateSubmit')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <Field label={t(lang, 'superadmin.title')}><Input required value={draft.title} disabled={action.busy} onChange={e => setDraft({ ...draft, title: e.target.value })} /></Field>
      <Field label={t(lang, 'superadmin.description')} optional={t(lang, 'superadmin.optional')}><TextArea rows={2} value={draft.description} disabled={action.busy} onChange={e => setDraft({ ...draft, description: e.target.value })} /></Field>
      <div className="ui-cols-2">
        <Field label={t(lang, 'superadmin.topic')}><Select value={draft.category} disabled={action.busy} onChange={e => setDraft({ ...draft, category: e.target.value })} options={CATEGORIES.map(c => ({ value: c, label: categoryName(c, lang) }))} /></Field>
        <Field label={t(lang, 'superadmin.level')}><Select value={draft.level} disabled={action.busy} onChange={e => setDraft({ ...draft, level: Number(e.target.value) })} options={LEVELS.map(n => ({ value: n, label: levelName(n, lang) }))} /></Field>
      </div>
      <Field label={t(lang, 'exams.sources')} hint={t(lang, 'exams.sourcesHint')}>
        <div className="ce-exam-sources">{sorted.map(course => <CheckCard key={course.id} checked={selected.includes(course.id)} disabled={action.busy}
          onChange={checked => setSelected(checked ? [...selected, course.id] : selected.filter(id => id !== course.id))}
          description={course.exam_pool_count ? t(lang, 'exams.poolSize', { count: course.exam_pool_count }) : t(lang, 'exams.emptyPool')}>{course.title}</CheckCard>)}</div>
      </Field>
      {empty.length > 0 && <Field label={t(lang, 'exams.howMany')} hint={t(lang, 'exams.aiCreateGenerates', { count: empty.length })}>
        <Input type="number" min={5} max={60} value={count} disabled={action.busy} onChange={e => setCount(Number(e.target.value) || 20)} /></Field>}
      {progress && <p className="ui-hint">{t(lang, 'exams.bulkProgress', { done: progress.done, total: progress.total })}</p>}
    </form>
  </Modal>;
}

function CreateCourseDialog({ lang, kind, onSessionExpired, onClose }: Props & { kind: Kind; onClose: () => void }) {
  const action = useAction(onSessionExpired), formId = useId(), simulation = kind === 'simulation', exam = kind === 'exam', { base } = useStudio();
  const [draft, setDraft] = useState({ title: '', description: '', category: 'phishing', level: 1, kind });
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) return;
    await action.run(async () => { const result = await managementApi.post<{ course: Course }>('/studio/courses', draft); location.hash = base + '/' + result.course.id; });
  }
  return <Modal title={t(lang, simulation ? 'superadmin.createSimulation' : exam ? 'exams.createExam' : 'superadmin.createCourse')}
    subtitle={t(lang, simulation ? 'superadmin.theSimulationStartsAsADraft' : exam ? 'exams.theExamStartsAsADraft' : 'superadmin.theCourseStartsAsADraft')}
    icon={simulation ? <Crosshair size={20} /> : exam ? <FileQuestion size={20} /> : <BookOpen size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button><Button type="submit" form={formId} variant="primary" icon={Plus} loading={action.busy} disabled={!draft.title.trim()}>{t(lang, 'superadmin.createAndCompose')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <Field label={t(lang, 'superadmin.title')}><Input required value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></Field>
      <Field label={t(lang, 'superadmin.description')} optional={t(lang, 'superadmin.optional')}><TextArea rows={3} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></Field>
      <div className="ui-cols-2">
        <Field label={t(lang, 'superadmin.topic')}><Select value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} options={CATEGORIES.map(c => ({ value: c, label: categoryName(c, lang) }))} /></Field>
        <Field label={t(lang, 'superadmin.level')} hint={t(lang, 'superadmin.decidesWhichTeamsReceiveIt')}>
          <Select value={draft.level} onChange={e => setDraft({ ...draft, level: Number(e.target.value) })} options={LEVELS.map(n => ({ value: n, label: levelName(n, lang) }))} /></Field>
      </div>
    </form>
  </Modal>;
}

interface IntegrationInfo { configured: boolean; base_url: string | null; model: string | null; has_key: boolean }
// A remote AI generation keeps running server-side; its job id survives closing the tab so the draft is not lost.
const jobKey = (kind: 'course' | 'simulation') => kind === 'simulation' ? 'waresens-simulation-draft-job' : 'waresens-course-draft-job';
const readJob = (kind: 'course' | 'simulation') => { try { return localStorage.getItem(jobKey(kind)); } catch { return null; } };
const storeJob = (kind: 'course' | 'simulation', id: string | null) => { try { if (id) localStorage.setItem(jobKey(kind), id); else localStorage.removeItem(jobKey(kind)); } catch { /* storage unavailable */ } };
type Engine = '' | 'chat_simulation' | 'phishing_email' | 'sms_simulation' | 'fake_login' | 'branching_scenario';

/** AI draft or JSON import, for a course or a simulation (`kind`, the Studio tab): a simulation is generated
 *  by the AI connection only, with the engine to use, and validated server-side before it is shown here. */
function CourseImportDialog({ lang, kind, onSessionExpired, onClose, onImported }: Props & { kind: 'course' | 'simulation'; onClose: () => void; onImported: (count: number) => void }) {
  const simulation = kind === 'simulation', local = useStudio().role === 'superadmin';  // the server's own model serves the catalogue only
  const [engine, setEngine] = useState<Engine>('');
  const action = useAction(onSessionExpired);
  const status = useResource<{ enabled: boolean; provider: string | null; model: string | null }>(local ? '/ai/status' : null, onSessionExpired);
  const connection = useResource<{ integration: IntegrationInfo }>('/integration', onSessionExpired).data?.integration;
  const [text, setText] = useState(''), [prompt, setPrompt] = useState(''), [courses, setCourses] = useState<ImportedCourse[] | null>(null), [generating, setGenerating] = useState<'local' | 'remote' | null>(null);
  const polling = useRef<AbortController | null>(null);
  function showDraft(course: ImportedCourse) { setCourses([course]); setText(JSON.stringify({ courses: [course] }, null, 2)); }
  async function followJob(id: string, resumed = false) {
    const controller = new AbortController(); polling.current = controller;
    try { showDraft((await waitForJob<{ course: ImportedCourse }>(id, controller.signal, resumed ? { first: 0 } : undefined)).course); storeJob(kind, null); }
    catch (e) { if (!controller.signal.aborted) storeJob(kind, null); throw e; }
  }
  async function generate(source: 'local' | 'remote', path: string) {
    setGenerating(source);
    try {
      await action.run(async () => {
        if (source === 'local') { showDraft((await managementApi.post<{ course: ImportedCourse }>(path, { prompt, lang })).course); return; }
        const { job } = await managementApi.post<{ job: { id: string } }>(path, simulation ? { prompt, ...(engine ? { engine } : {}) } : { prompt, lang });
        storeJob(kind, job.id);
        await followJob(job.id);
      });
    }
    finally { setGenerating(null); }
  }
  useEffect(() => {
    const pending = readJob(kind);
    if (pending) { setGenerating('remote'); void action.run(() => followJob(pending, true)).finally(() => setGenerating(null)); }
    return () => polling.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resume once when the dialog opens
  }, []);
  function review(raw: string) {
    try {
      const data = JSON.parse(raw) as { courses?: ImportedCourse[] };
      if (!Array.isArray(data.courses) || !data.courses.length || data.courses.some(c => !c.title || !Array.isArray(c.modules)))
        throw new Error(t(lang, 'superadmin.theDocumentMustContainACourses'));
      setCourses(data.courses); action.setError(null);
      toast.success(t(lang, 'superadmin.contentChecked'), t(lang, 'superadmin.courseSToFinalizeInThe', { count: data.courses.length }));
    } catch (e) { action.setError(e); setCourses(null); }
  }
  async function importAll() {
    if (!courses) return;
    if (await action.run(async () => { await managementApi.post('/studio/courses/import', { courses }); })) { onImported(courses.length); onClose(); }
  }
  return <Modal size="lg" title={t(lang, simulation ? 'superadmin.prepareASimulationWithAiOr' : 'superadmin.prepareACourseWithAiOr')} subtitle={t(lang, 'superadmin.importedCoursesStayAsDraftsUntil')}
    icon={<Sparkles size={20} />} onClose={onClose} busy={action.busy && generating !== 'remote'}
    footer={<><Button onClick={onClose} disabled={action.busy && generating !== 'remote'}>{t(lang, 'superadmin.close')}</Button>
      {courses && <Button variant="primary" icon={Upload} disabled={action.busy} onClick={() => void importAll()}>{t(lang, 'superadmin.importReviewedDrafts')}</Button>}</>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'superadmin.generate')}>
        <p className="ui-hint">{simulation ? (connection?.configured ? t(lang, 'superadmin.simulationGenerationHint') : t(lang, 'superadmin.simulationNeedsAiConnection'))
          : connection?.configured ? t(lang, 'superadmin.aiConnectionReady', { model: connection.model })
          : status.data?.enabled ? t(lang, 'superadmin.localModelAvailable', { provider: status.data.provider, model: status.data.model })
          : t(lang, 'superadmin.localGenerationIsOffUseAiConnection')}</p>
        <Field label={t(lang, simulation ? 'superadmin.simulationBrief' : 'superadmin.learningGoalAudienceAndContext')}>
          <TextArea rows={3} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={t(lang, simulation ? 'superadmin.simulationBriefExample' : 'superadmin.eGRecognizeFraudulentPaymentRequests')} /></Field>
        {simulation && <Field label={t(lang, 'superadmin.simulationType')}>
          <Select value={engine} onChange={e => setEngine(e.target.value as Engine)} options={[
            { value: '', label: t(lang, 'superadmin.engineAuto') },
            ...(['chat_simulation', 'phishing_email', 'sms_simulation', 'fake_login', 'branching_scenario'] as const).map(value => ({ value, label: tOr(lang, `simulations.engine.${value}`, value) })),
          ]} /></Field>}
        <div className="ui-page-actions">
          {!simulation && local && <Button icon={Sparkles} loading={generating === 'local'} disabled={action.busy || !prompt.trim() || !status.data?.enabled} onClick={() => void generate('local', '/superadmin/ai/course-draft')}>{t(lang, 'superadmin.localDraft')}</Button>}
          <Button icon={Sparkles} loading={generating === 'remote'} disabled={action.busy || prompt.trim().length < 15 || !connection?.configured}
            onClick={() => void generate('remote', simulation ? '/integration/simulation-draft' : '/integration/course-draft')}>{t(lang, 'superadmin.generateWithAi')}</Button>
          {!simulation && <Button variant="ghost" icon={Download} onClick={() => downloadText('waresens-course-prompt.txt', AI_PROMPT + prompt)}>{t(lang, 'superadmin.downloadPrompt')}</Button>}
        </div>
        {generating && <p className="ui-hint">{t(lang, generating === 'remote' ? 'superadmin.generationResumable' : 'superadmin.generationKeepOpen')}</p>}
      </FormSection>
      <Disclosure summary={t(lang, 'superadmin.importAFileOrPasteGenerated')}>
        <div className="ui-form">
          <label className="ui-button ui-button-secondary ui-button-md"><Upload size={16} aria-hidden="true" />{t(lang, 'superadmin.chooseAJsonFile')}
            <input type="file" accept=".json,application/json" hidden onChange={async e => { const file = e.target.files?.[0]; if (file) { const raw = await file.text(); setText(raw); review(raw); } }} /></label>
          <Field label={t(lang, 'superadmin.generatedDocument')}><TextArea mono rows={7} value={text} onChange={e => { setText(e.target.value); setCourses(null); }} /></Field>
          <Button icon={Eye} disabled={!text.trim() || action.busy} onClick={() => review(text)}>{t(lang, 'superadmin.reviewContent')}</Button>
        </div>
      </Disclosure>
      {courses && <FormSection title={t(lang, 'superadmin.reviewBeforeImport')}>
        {courses.map((course, index) => <Card key={index} padding="md" className="sa-import-course">
          <div className="sa-import-head"><strong>{course.title}</strong><StatusBadge tone="neutral">{t(lang, 'superadmin.draft')}</StatusBadge></div>
          {course.description && <p className="ui-hint">{course.description}</p>}
          <ol>{course.modules?.map((module, i) => <li key={i}>{module.title}
            {module.content_type === 'simulation' && module.content && <SimulationDraftReview content={module.content} lang={lang} />}</li>)}</ol>
        </Card>)}
        <p className="ui-hint">{t(lang, 'superadmin.checkTheContentAnswersAndMedia')}</p>
      </FormSection>}
    </div>
  </Modal>;
}

/** Endpoint suggestions only: any OpenAI-compatible URL is accepted. Labels are product names (i18n-ignore below). */
const AI_ENDPOINTS = [
  { url: 'https://openrouter.ai/api/v1', label: 'OpenRouter' }, // i18n-ignore
  { url: 'https://api.openai.com/v1', label: 'OpenAI' }, // i18n-ignore
  { url: 'https://api.anthropic.com/v1', label: 'Anthropic' }, // i18n-ignore
  { url: 'https://api.mistral.ai/v1', label: 'Mistral' }, // i18n-ignore
  { url: 'https://api.deepseek.com/v1', label: 'DeepSeek' }, // i18n-ignore
  { url: 'https://generativelanguage.googleapis.com/v1beta/openai', label: 'Google Gemini' }, // i18n-ignore
  { url: 'http://localhost:11434/v1', label: 'Ollama' }, // i18n-ignore
];
type TestResult = { ok: true; model: string; reply: string; latency_ms: number } | { ok: false; error: string };

/** The single AI connection: endpoint, optional key and model, with a live test (the key is never shown again). */
export function IntegrationsCard({ lang, onSessionExpired }: Props) {
  const resource = useResource<{ integration: IntegrationInfo }>('/integration', onSessionExpired);
  const current = resource.data?.integration;
  const action = useAction(onSessionExpired);
  const endpointsId = useId();
  const [editing, setEditing] = useState(false), [baseUrl, setBaseUrl] = useState(''), [apiKey, setApiKey] = useState(''), [model, setModel] = useState('');
  const [testing, setTesting] = useState(false), [test, setTest] = useState<TestResult | null>(null);
  useErrorToast(action.error, lang);
  // A saved key is only reused for the endpoint it was saved with.
  const keepsKey = !!current?.has_key && baseUrl.trim().replace(/\/+$/, '') === current.base_url;
  const values = () => ({ base_url: baseUrl.trim(), model: model.trim(), ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}) });
  function open() { setBaseUrl(current?.base_url || ''); setApiKey(''); setModel(current?.model || ''); setTest(null); setEditing(true); }
  function change(setter: (value: string) => void) { return (e: { target: { value: string } }) => { setter(e.target.value); setTest(null); }; }
  async function runTest() {
    setTesting(true); setTest(null);
    try { setTest({ ok: true, ...await managementApi.post<{ model: string; reply: string; latency_ms: number }>('/integration/test', values()) }); }
    catch (e) { setTest({ ok: false, error: e instanceof Error && e.message && !['network', 'request_failed'].includes(e.message) ? e.message : t(lang, 'superadmin.aiTestFailed') }); }
    finally { setTesting(false); }
  }
  async function save() {
    if (await action.run(async () => { await managementApi.put('/integration', values()); resource.reload(); }))
    { toast.success(t(lang, 'superadmin.integrationSaved'), model.trim()); setEditing(false); }
  }
  async function remove() {
    if (!window.confirm(t(lang, 'superadmin.removeThisIntegration'))) return;
    if (await action.run(async () => { await managementApi.remove('/integration'); resource.reload(); })) toast.success(t(lang, 'superadmin.integrationRemoved'));
  }
  const ready = !!baseUrl.trim() && !!model.trim();
  return <Card aria-labelledby="sa-integrations" data-reveal>
    <CardHeader id="sa-integrations" icon={Sparkles} title={t(lang, 'superadmin.aiConnection')}
      description={t(lang, 'superadmin.aiConnectionDescription')} />
    {resource.loading && !resource.data ? <LoadingState label={t(lang, 'superadmin.loading')} />
      : <div className="sa-integrations"><div className="sa-integration">
        <div><strong>{current?.configured ? current.model : t(lang, 'superadmin.notConfigured')}</strong>
          {current?.configured && <span className="ui-hint">{current.base_url}{current.has_key ? '' : ' · ' + t(lang, 'superadmin.noApiKey')}</span>}</div>
        {current?.configured && <StatusBadge tone="success">{t(lang, 'superadmin.configured')}</StatusBadge>}
        <div className="sa-integration-actions">
          <Button size="sm" icon={KeyRound} onClick={open}>{current?.configured ? t(lang, 'superadmin.edit') : t(lang, 'superadmin.configure')}</Button>
          {current?.configured && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void remove()}>{t(lang, 'superadmin.remove')}</Button>}
        </div>
      </div></div>}
    {editing && <Modal size="sm" title={t(lang, 'superadmin.aiConnection')} icon={<KeyRound size={20} />} onClose={() => setEditing(false)} busy={action.busy || testing}
      footer={<><Button onClick={() => setEditing(false)} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
        <Button icon={Plug} loading={testing} disabled={!ready || action.busy} onClick={() => void runTest()}>{t(lang, 'superadmin.testConnection')}</Button>
        <Button variant="primary" icon={Check} loading={action.busy} disabled={!ready || testing} onClick={() => void save()}>{t(lang, 'superadmin.save')}</Button></>}>
      <div className="ui-form">
        <Field label={t(lang, 'superadmin.aiEndpoint')} hint={t(lang, 'superadmin.aiEndpointHint')}>
          <Input required type="url" list={endpointsId} value={baseUrl} onChange={change(setBaseUrl)} placeholder="https://api.openai.com/v1" /></Field>
        <datalist id={endpointsId}>{AI_ENDPOINTS.map(e => <option key={e.url} value={e.url}>{e.label}</option>)}</datalist>
        <Field label={t(lang, 'superadmin.apiKey')} optional={t(lang, 'superadmin.optional')}
          hint={keepsKey ? t(lang, 'superadmin.leaveBlankToKeepTheCurrent') : t(lang, 'superadmin.aiKeyHint')}>
          <PasswordInput autoComplete="off" value={apiKey} onChange={change(setApiKey)} placeholder="sk-…" showLabel={t(lang, 'superadmin.show')} hideLabel={t(lang, 'superadmin.hide')} /></Field>
        <Field label={t(lang, 'superadmin.modelName')} hint={t(lang, 'superadmin.aiModelHint')}><Input required value={model} onChange={change(setModel)} placeholder="gpt-5-mini" /></Field>
        {test && <p role="status" className={'sa-ai-test ' + (test.ok ? 'sa-ai-test-ok' : 'sa-ai-test-error')}>
          {test.ok ? t(lang, 'superadmin.aiTestSucceeded', { model: test.model, ms: test.latency_ms }) : test.error}</p>}
      </div>
    </Modal>}
  </Card>;
}
