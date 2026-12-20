import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Archive, BookOpen, Copy, Download, Eye, FileQuestion, Globe, Info, Layers, ListTree, Plus, RotateCcw, Save, ShieldCheck, Trash2 } from 'lucide-react';
import type { Lang } from './types';
import { ApiError } from './api';
import { managementApi, downloadText } from './management-api';
import type { Course, ManagedModule, ModuleDraft } from './management-types';
import { useReveal } from './animations';
import {
  Badge, Button, Card, CardFooter, CardHeader, EmptyState, ErrorNotice, Field, FormSection, Input, LoadingState, Menu, Modal, PageHeader,
  Select, StatusBadge, Tabs, TextArea, tabPanelProps, toast, type Tone,
} from './components/ui';
import { CourseLevelBadge, LEVELS, levelName } from './components/shared';
import { CourseOutline, moduleNumber } from './studio/CourseOutline';
import { ModuleDialog, ModuleEditor, type ModuleInfo } from './studio/ModuleEditor';
import { TranslationWorkspace } from './studio/TranslationWorkspace';
import { PreviewModule, cloneBlock, contentTemplate, moduleBlocks, moduleDraft, normalizePayload, supportedContentTypes } from './studio/blocks';
import { SimulationPreview, simulationTemplate } from './studio/SimulationEditor';
import { ExamTab } from './studio/ExamTab';
import { useStudio } from './studio/context';
import './studio/studio.css';
import { t, categoryLabel } from './i18n';

// Shared catalog helpers, re-exported for existing imports (Studio, question bank, assignments…).
export { LEVELS, levelName };
export { BilingualFields, EditorField, blockLabel, makeBlock, supportedContentTypes } from './studio/blocks';
export { TRANSLATION_LANGUAGES } from './studio/TranslationWorkspace';

export const CATEGORIES = ['phishing', 'passwords', 'social_engineering', 'rgpd', 'ransomware', 'malware', 'network', 'ai_security', 'other'];
export const categoryName = categoryLabel;

type Tab = 'structure' | 'info' | 'translations' | 'preview' | 'exam';
type DialogState = { module: ManagedModule | null; focus?: 'position' };
const STATUS_TONES: Record<string, Tone> = { published: 'success', draft: 'neutral', archived: 'slate' };
const statusName = (status: string, lang: Lang) => t(lang, status === 'published' ? 'courseEditor.statusPublished' : status === 'archived' ? 'courseEditor.statusArchived' : 'courseEditor.statusDraft');

/** SuperAdmin course editor: header actions, then Structure (outline + module editor), Informations,
 *  Traductions and Aperçu tabs. Every surface comes from the shared Waresens UI library. */
export function CourseEditor({ courseId, lang, onSessionExpired, onBack }: { courseId: number; lang: Lang; onSessionExpired: () => void; onBack: () => void }) {
  const { base } = useStudio();
  const [course, setCourse] = useState<Course | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>('structure');
  const [draft, setDraft] = useState<ModuleDraft | null>(null), [moduleId, setModuleId] = useState<number | null>(null), [dirty, setDirty] = useState(false);
  const [details, setDetails] = useState({ title: '', description: '', category: 'other', level: 1 }), [courseDirty, setCourseDirty] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null), [dialogError, setDialogError] = useState<unknown>(null), [showDelete, setShowDelete] = useState(false);
  const dirtyRef = useRef(false); dirtyRef.current = dirty || courseDirty;
  const courseIdRef = useRef(courseId); courseIdRef.current = courseId;
  const idBase = useId();
  const panel = useReveal<HTMLDivElement>([tab, !!course]);

  function failure(e: unknown) { if (e instanceof ApiError && e.status === 401) onSessionExpired(); else setError(e); }
  async function load() {
    setLoading(true);
    try {
      const r = await managementApi.get<{ course: Course }>('/studio/courses/' + courseId);
      if (courseIdRef.current !== courseId) return;
      setCourse(r.course);
      if (r.course.kind === 'exam') setTab(current => current === 'structure' || current === 'preview' ? 'exam' : current);
      setDetails({ title: r.course.title, description: r.course.description || '', category: r.course.category, level: r.course.level });
      return r.course;
    } catch (e) { failure(e); } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const handler = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', handler); return () => window.removeEventListener('beforeunload', handler); }, []);
  useEffect(() => {
    const click = (event: MouseEvent) => { const link = (event.target as Element | null)?.closest('a[href]') as HTMLAnchorElement | null; if (!dirtyRef.current || !link || link.hash === location.hash || !link.hash.startsWith('#/')) return; if (!window.confirm(t(lang, 'courseEditor.discardUnsavedChanges'))) { event.preventDefault(); event.stopPropagation(); } else dirtyRef.current = false; };
    document.addEventListener('click', click, true); return () => document.removeEventListener('click', click, true);
  }, [lang]);

  const confirmDiscard = () => !dirty || window.confirm(t(lang, 'courseEditor.discardUnsavedChanges'));
  async function action(fn: () => Promise<void>, success?: string) {
    setBusy(true); setError(null);
    try { await fn(); if (success) toast.success(success); return true; } catch (e) { failure(e); return false; } finally { setBusy(false); }
  }
  function select(module: ManagedModule) { if (module.id === moduleId || !confirmDiscard()) return; setModuleId(module.id); setDraft(moduleDraft(module)); setDirty(false); setError(null); setTab('structure'); }
  function changeDraft(next: ModuleDraft) { setDraft(next); setDirty(true); }
  async function reorderTo(ids: number[]) { await managementApi.post('/studio/courses/' + courseId + '/reorder', { module_ids: ids }); }
  const modules = course?.modules || [];
  const placeAt = (ids: number[], id: number, position: number) => { const rest = ids.filter(other => other !== id); rest.splice(position, 0, id); return rest; };

  async function saveModule() {
    if (!draft || !moduleId) return;
    await action(async () => {
      const result = await managementApi.patch<{ module: ManagedModule }>('/studio/modules/' + moduleId, normalizePayload(draft));
      setDraft(moduleDraft(result.module)); setDirty(false); await load();
    }, t(lang, 'courseEditor.moduleSaved'));
  }
  async function saveDialog(info: ModuleInfo) {
    setBusy(true); setDialogError(null);
    try {
      const target = dialog?.module;
      if (!target) {
        const payload = normalizePayload({ title: info.title, content_type: info.content_type, content: info.content_type === 'simulation' ? simulationTemplate() : contentTemplate(info.content_type) });
        const { module } = await managementApi.post<{ module: ManagedModule }>('/studio/courses/' + courseId + '/modules', payload);
        if (info.position < modules.length) await reorderTo(placeAt([...modules.map(m => m.id), module.id], module.id, info.position));
        await load(); setModuleId(module.id); setDraft(moduleDraft(module)); setDirty(false);
        toast.success(t(lang, 'courseEditor.moduleCreated'), info.title);
      } else {
        const base = target.id === moduleId && draft ? draft : moduleDraft(target);
        const { module } = await managementApi.patch<{ module: ManagedModule }>('/studio/modules/' + target.id, normalizePayload({ ...base, title: info.title }));
        const current = modules.findIndex(m => m.id === target.id);
        if (info.position !== current) await reorderTo(placeAt(modules.map(m => m.id), target.id, info.position));
        if (target.id === moduleId) { setDraft(moduleDraft(module)); setDirty(false); }
        await load();
        toast.success(t(lang, 'courseEditor.moduleUpdated'), info.title);
      }
      setDialog(null);
    } catch (e) { if (e instanceof ApiError && e.status === 401) onSessionExpired(); else setDialogError(e); } finally { setBusy(false); }
  }
  async function duplicateModule(module: ManagedModule) {
    const copy = moduleDraft(module);
    if (copy.content_type === 'learning_blocks') copy.content = { ...copy.content, blocks: moduleBlocks(copy).map(cloneBlock) };
    await action(async () => {
      const { module: created } = await managementApi.post<{ module: ManagedModule }>('/studio/courses/' + courseId + '/modules', normalizePayload({ ...copy, title: copy.title + t(lang, 'courseEditor.copy') }));
      await reorderTo(placeAt([...modules.map(m => m.id), created.id], created.id, modules.findIndex(m => m.id === module.id) + 1));
      await load();
    }, t(lang, 'courseEditor.moduleDuplicated'));
  }
  async function deleteModule(module: ManagedModule) {
    if (!window.confirm(t(lang, 'courseEditor.permanentlyDeleteTheModule', { title: module.title }))) return;
    await action(async () => {
      await managementApi.remove('/studio/modules/' + module.id);
      if (module.id === moduleId) { setModuleId(null); setDraft(null); setDirty(false); }
      await load();
    }, t(lang, 'courseEditor.moduleDeleted'));
  }
  async function reorder(from: number, to: number) {
    if (!course || busy) return;
    const next = [...modules]; const [item] = next.splice(from, 1); next.splice(to, 0, item);
    await action(async () => { await reorderTo(next.map(m => m.id)); setCourse({ ...course, modules: next }); });
  }
  async function saveDetails(event: React.FormEvent) {
    event.preventDefault();
    await action(async () => { await managementApi.patch('/studio/courses/' + courseId, details); setCourseDirty(false); await load(); }, t(lang, 'courseEditor.courseDetailsSaved'));
  }
  const lifecycle = (verb: 'publish' | 'archive' | 'restore') => action(async () => { await managementApi.post('/studio/courses/' + courseId + '/' + verb); await load(); },
    verb === 'publish' ? t(lang, 'courseEditor.coursePublished') : verb === 'archive' ? t(lang, 'courseEditor.courseArchived') : t(lang, 'courseEditor.courseRestoredAsDraft'));
  const exportCourse = () => action(async () => { const data = await managementApi.get<unknown>('/studio/courses/' + courseId + '/export'); downloadText('waresens-course-' + courseId + '.json', JSON.stringify(data, null, 2), 'application/json'); });
  // Server-side copy: modules, questions, exam settings and translations (the export would drop the latter).
  const duplicateCourse = () => action(async () => {
    const { course: created } = await managementApi.post<{ course: Course }>('/studio/courses/' + courseId + '/duplicate');
    toast.success(t(lang, 'courseEditor.courseDuplicated'), t(lang, 'courseEditor.theCopyIsADraft'));
    if (created?.id) location.hash = base + '/' + created.id;
  });

  if (loading && !course) return <LoadingState label={t(lang, 'courseEditor.loadingCourse')} />;
  if (!course) return <ErrorNotice error={error} lang={lang}><Button size="sm" onClick={() => void load()}>{t(lang, 'courseEditor.retry')}</Button></ErrorNotice>;

  const locked = busy || dirty || courseDirty, exam = course.kind === 'exam';
  const needsConversion = Boolean(course.requires_conversion || modules.some(module => !supportedContentTypes.includes(module.content_type)));
  const selectedIndex = modules.findIndex(m => m.id === moduleId);
  const dialogModule = dialog?.module, dialogIndex = dialogModule ? modules.findIndex(m => m.id === dialogModule.id) : modules.length;

  return <div className="ds-page ce-page">
    <Button variant="ghost" size="sm" icon={ArrowLeft} className="ce-back" onClick={() => { if (!dirtyRef.current || window.confirm(t(lang, 'courseEditor.discardUnsavedChanges'))) onBack(); }}>{t(lang, course.kind === 'simulation' ? 'courseEditor.allSimulations' : course.kind === 'exam' ? 'courseEditor.allExams' : 'courseEditor.allCourses')}</Button>
    <PageHeader eyebrow={t(lang, course.kind === 'simulation' ? 'courseEditor.simulationStudio' : course.kind === 'exam' ? 'courseEditor.examStudio' : 'courseEditor.courseStudio')} title={course.title}
      description={t(lang, 'courseEditor.manageTheCourseStructureContentAnd')}
      meta={<><StatusBadge tone={STATUS_TONES[course.status] || 'neutral'}>{statusName(course.status, lang)}</StatusBadge><CourseLevelBadge level={course.level} lang={lang} /><Badge tone="slate">{categoryName(course.category, lang)}</Badge></>}
      actions={<>
        <Button icon={Eye} onClick={() => setTab('preview')}>{t(lang, 'courseEditor.coursePreview')}</Button>
        <Button icon={Download} disabled={locked} onClick={() => void exportCourse()}>{t(lang, 'courseEditor.export')}</Button>
        {course.status === 'draft' && <Button variant="primary" icon={ShieldCheck} disabled={locked || needsConversion} onClick={() => void lifecycle('publish')}>{t(lang, 'courseEditor.publishCourse')}</Button>}
        <Menu label={t(lang, 'courseEditor.moreCourseActions')} items={[
          { label: t(lang, 'courseEditor.duplicate'), icon: Copy, disabled: locked, onSelect: () => void duplicateCourse() },
          ...(course.status === 'published' ? [{ label: t(lang, 'courseEditor.archive'), icon: Archive, disabled: locked, onSelect: () => void lifecycle('archive') }] : []),
          ...(course.status === 'archived' ? [{ label: t(lang, 'courseEditor.restoreAsDraft'), icon: RotateCcw, disabled: locked, onSelect: () => void lifecycle('restore') }] : []),
          { label: t(lang, 'courseEditor.deleteCourse'), icon: Trash2, danger: true, separatorBefore: true, disabled: locked, onSelect: () => setShowDelete(true) },
        ]} />
      </>} />

    {needsConversion && <Card padding="md" className="ce-callout is-warning" role="status"><AlertTriangle size={18} aria-hidden="true" /><div><strong>{t(lang, 'courseEditor.exportNeedsConversion')}</strong>
      <p>{t(lang, 'courseEditor.thisCourseRemainsAvailableInThe')}</p></div></Card>}
    {error != null && <ErrorNotice error={error} lang={lang} detail />}

    <Tabs idBase={idBase} label={t(lang, 'courseEditor.courseSections')} value={tab} onChange={next => setTab(next)} items={exam ? [
      { id: 'exam', label: t(lang, 'exams.exam'), icon: FileQuestion },
      { id: 'info', label: t(lang, 'courseEditor.details'), icon: Info },
      { id: 'translations', label: t(lang, 'courseEditor.translations'), icon: Globe },
    ] : [
      { id: 'structure', label: t(lang, 'courseEditor.structure'), icon: ListTree, count: modules.length },
      { id: 'info', label: t(lang, 'courseEditor.details'), icon: Info },
      ...(course.kind === 'simulation' ? [] : [{ id: 'exam' as Tab, label: t(lang, 'exams.finalExam'), icon: FileQuestion }]),
      { id: 'translations', label: t(lang, 'courseEditor.translations'), icon: Globe },
      { id: 'preview', label: t(lang, 'courseEditor.preview'), icon: Eye },
    ]} />

    <div {...tabPanelProps(idBase, tab)} className="ce-panel" ref={panel}>
      {tab === 'structure' && <div className="ce-structure" data-reveal>
        <Card padding="none" className="ce-outline-card">
          <CourseOutline modules={modules} selectedId={moduleId} creating={false} lang={lang} disabled={busy} onSelect={select}
            onCreate={() => { setDialogError(null); setDialog({ module: null }); }} onEdit={module => { setDialogError(null); setDialog({ module }); }}
            onMove={module => { setDialogError(null); setDialog({ module, focus: 'position' }); }}
            onDuplicate={module => void duplicateModule(module)} onDelete={module => void deleteModule(module)} onReorder={(from, to) => void reorder(from, to)} />
        </Card>
        <div className="ce-workspace">{draft && moduleId != null
          ? <ModuleEditor key={moduleId} draft={draft} moduleId={moduleId} index={selectedIndex < 0 ? 0 : selectedIndex} lang={lang} busy={busy} dirty={dirty} onChange={changeDraft} onSave={() => void saveModule()}
              onEditInfo={() => { const module = modules.find(m => m.id === moduleId); if (module) { setDialogError(null); setDialog({ module }); } }} onError={failure} />
          : <Card padding="none"><EmptyState icon={Layers} title={t(lang, 'courseEditor.buildYourLearningJourney')}
              description={modules.length ? t(lang, 'courseEditor.selectAModuleOrCreateA') : t(lang, 'courseEditor.createAFirstModuleThenCombine')}
              action={<Button variant="primary" icon={Plus} onClick={() => { setDialogError(null); setDialog({ module: null }); }}>{t(lang, 'courseEditor.createModule')}</Button>} /></Card>}</div>
      </div>}

      {tab === 'info' && <Card padding="none" data-reveal className="ce-info-card"><form onSubmit={saveDetails}>
        <div className="ce-info-body">
          <CardHeader icon={BookOpen} title={t(lang, 'courseEditor.courseDetails')} description={t(lang, 'courseEditor.titleDescriptionTopicAndLevelShown')} />
          <div className="ui-form">
            <FormSection title={t(lang, 'courseEditor.presentation')}>
              <Field label={t(lang, 'courseEditor.courseTitle')}><Input required value={details.title} onChange={e => { setDetails({ ...details, title: e.target.value }); setCourseDirty(true); }} /></Field>
              <Field label={t(lang, 'courseEditor.description')} optional={t(lang, 'courseEditor.optional')}><TextArea rows={4} value={details.description} onChange={e => { setDetails({ ...details, description: e.target.value }); setCourseDirty(true); }} /></Field>
            </FormSection>
            <FormSection title={t(lang, 'courseEditor.classification')}>
              <div className="ui-cols-2">
                <Field label={t(lang, 'courseEditor.topic')}><Select value={details.category} onChange={e => { setDetails({ ...details, category: e.target.value }); setCourseDirty(true); }} options={CATEGORIES.map(c => ({ value: c, label: categoryName(c, lang) }))} /></Field>
                <Field label={t(lang, 'courseEditor.level')} hint={t(lang, 'courseEditor.decidesWhichTeamsReceiveIt')}><Select value={details.level} onChange={e => { setDetails({ ...details, level: Number(e.target.value) }); setCourseDirty(true); }} options={LEVELS.map(n => ({ value: n, label: levelName(n, lang) }))} /></Field>
              </div>
            </FormSection>
          </div>
        </div>
        <CardFooter status={courseDirty ? t(lang, 'courseEditor.unsavedChanges') : undefined}>
          <Button disabled={!courseDirty || busy} onClick={() => { setDetails({ title: course.title, description: course.description || '', category: course.category, level: course.level }); setCourseDirty(false); }}>{t(lang, 'courseEditor.discardChanges')}</Button>
          <Button type="submit" variant="primary" icon={Save} loading={busy} disabled={!courseDirty || !details.title.trim()}>{t(lang, 'courseEditor.saveCourseDetails')}</Button>
        </CardFooter>
      </form></Card>}

      {tab === 'exam' && <div data-reveal><ExamTab courseId={courseId} lang={lang} onSessionExpired={onSessionExpired} /></div>}

      {tab === 'translations' && <div data-reveal><TranslationWorkspace courseId={courseId} modules={modules} lang={lang} onError={failure} /></div>}

      {tab === 'preview' && <div className="ce-course-preview" data-reveal>
        <p className="ce-preview-banner"><Eye size={15} aria-hidden="true" />{t(lang, 'courseEditor.authorPreviewOfTheWholeCourse')}</p>
        {modules.length ? modules.map((module, index) => <Card key={module.id} padding="md" className="ce-preview-module">
          <span className="ce-eyebrow">{t(lang, 'courseEditor.module')} {moduleNumber(index)}</span><h2>{module.title}</h2>
          {module.content_type === 'simulation' ? <SimulationPreview moduleId={module.id} lang={lang} />
            : supportedContentTypes.includes(module.content_type) ? <PreviewModule draft={moduleDraft(module)} lang={lang} /> : <p className="ui-hint">{t(lang, 'courseEditor.thisModuleMustBeConvertedBefore')}</p>}
        </Card>) : <Card padding="none"><EmptyState compact icon={Layers} title={t(lang, 'courseEditor.nothingToPreview')} description={t(lang, 'courseEditor.addModulesInTheStructureTab')} /></Card>}
      </div>}
    </div>

    {dialog && <ModuleDialog lang={lang} isNew={!dialogModule} count={modules.length} busy={busy} focus={dialog.focus} simulation={course.kind === 'simulation'}
      initial={{ title: dialogModule ? (dialogModule.id === moduleId && draft ? draft.title : dialogModule.title) : '', content_type: course.kind === 'simulation' ? 'simulation' : 'learning_blocks', position: dialogIndex < 0 ? 0 : dialogIndex }}
      error={dialogError != null && <ErrorNotice error={dialogError} lang={lang} detail />} onSave={info => void saveDialog(info)} onClose={() => setDialog(null)} />}
    {showDelete && <DeleteCourseDialog course={course} lang={lang} onSessionExpired={onSessionExpired} onDeleted={onBack} onClose={() => setShowDelete(false)} />}
  </div>;
}

function DeleteCourseDialog({ course, lang, onSessionExpired, onDeleted, onClose }: { course: Course; lang: Lang; onSessionExpired: () => void; onDeleted: () => void; onClose: () => void }) {
  const [confirmText, setConfirmText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  async function remove() {
    setBusy(true); setError(null);
    try { await managementApi.remove('/studio/courses/' + course.id); toast.success(t(lang, 'courseEditor.courseDeleted'), course.title); onDeleted(); }
    catch (e) { if (e instanceof ApiError && e.status === 401) onSessionExpired(); else setError(e); } finally { setBusy(false); }
  }
  return <Modal size="sm" title={t(lang, 'courseEditor.deleteThisCourse')} subtitle={course.title} icon={<Trash2 size={20} />} onClose={onClose} busy={busy}
    footer={<><Button onClick={onClose} disabled={busy}>{t(lang, 'courseEditor.cancel')}</Button>
      <Button variant="danger" icon={Trash2} loading={busy} disabled={confirmText !== course.title} onClick={() => void remove()}>{t(lang, 'courseEditor.deletePermanently')}</Button></>}>
    <div className="ui-form">
      {error != null && (error instanceof ApiError && error.status === 409
        ? <div className="notice notice-error" role="alert"><AlertTriangle size={19} /><p>{t(lang, 'courseEditor.aCourseWithLearnerHistoryCannot')}</p></div>
        : <ErrorNotice error={error} lang={lang} />)}
      <p className="ui-hint">{t(lang, 'courseEditor.thisActionIsPermanentAndCannot')}</p>
      {course.status === 'published' && <p className="ui-hint ui-hint-error">{t(lang, 'courseEditor.thisCourseIsPublishedItWill')}</p>}
      <Field label={t(lang, 'courseEditor.typeTheCourseNameToConfirm')} hint={course.title}><Input value={confirmText} onChange={e => setConfirmText(e.target.value)} autoComplete="off" /></Field>
    </div>
  </Modal>;
}
