import { useId, useState } from 'react';
import { Check, CircleHelp, Download, Eye, Link2, Pencil, Plus, RotateCcw, SearchX, Trash2, Upload, X } from 'lucide-react';
import type { Lang } from '../types';
import type { Course, ManagedModule, Question } from '../management-types';
import { managementApi, downloadText } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import { useReveal } from '../animations';
import {
  Badge, Button, Card, DataTable, Disclosure, EmptyState, ErrorNotice, Field, FilterBar, FormSection, IconButton, Input, Menu, Modal, PageHeader, Pagination,
  SearchInput, Select, StatusBadge, TextArea, toast, useErrorToast, type Column, type Tone,
} from '../components/ui';
import { CourseLevelBadge, LEVELS, levelName } from '../components/shared';
import { CATEGORIES, categoryName } from '../CourseEditor';
import './superadmin.css';
import { t, type TextKey } from '../i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
type Draft = Omit<Question, 'id'> & { id?: number };
const TYPES: Record<string, { tone: Tone }> = {
  mcq_single: { tone: 'primary' },
  mcq_multiple: { tone: 'indigo' },
  true_false: { tone: 'cyan' },
  scenario: { tone: 'violet' },
};
const LETTERS = 'ABCDEFGHIJKLMNOPQRST';
export function emptyQuestion(): Draft {
  return { module_id: null, exam_course_id: null, exam_module_id: null, question_text: '', question_type: 'mcq_single', choices: ['', ''], correct_answer: '0', level: 1, category: 'phishing', score: 1,
    explanation_text: '', explanation_course_ref: '', explanation_video_url_fr: '', explanation_video_url_en: '' };
}
const PAGE = 20;

export function QuestionBankPage({ lang, onSessionExpired }: Props) {
  const resource = useResource<{ questions: Question[] }>('/studio/questions', onSessionExpired);
  const courses = useResource<{ courses: Course[] }>('/studio/courses', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [search, setSearch] = useState(''), [type, setType] = useState('all'), [category, setCategory] = useState('all'), [level, setLevel] = useState('all'), [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null), [importing, setImporting] = useState(false);
  useErrorToast(action.error, lang);
  const all = resource.data?.questions || [];
  const query = search.trim().toLowerCase();
  const rows = all.filter(q => (type === 'all' || q.question_type === type) && (category === 'all' || q.category === category) && (level === 'all' || q.level === Number(level))
    && (q.question_text + ' ' + (q.explanation_text || '')).toLowerCase().includes(query));
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)));
  const visible = rows.slice((current - 1) * PAGE, current * PAGE);
  const filtered = !!query || type !== 'all' || category !== 'all' || level !== 'all';
  const reset = () => { setSearch(''); setType('all'); setCategory('all'); setLevel('all'); setPage(1); };
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  async function remove(q: Question) {
    if (!window.confirm(t(lang, 'superadmin.deleteThisQuestionPastAttemptsAre'))) return;
    if (await action.run(async () => { await managementApi.remove('/studio/questions/' + q.id); resource.reload(); })) toast.success(t(lang, 'superadmin.questionDeleted'));
  }
  const columns: Column<Question>[] = [
    { id: 'question', header: t(lang, 'generic.question'), mobile: 'primary', className: 'sa-question-cell', cell: q => <span className="sa-question"><strong>{q.question_text}</strong>
      <small>{q.choices?.length ? t(lang, 'superadmin.answers', { length: q.choices.length }) : t(lang, 'superadmin.trueFalse')} · {t(lang, 'generic.points', { count: q.score })}</small></span> },
    { id: 'type', header: t(lang, 'generic.type'), cell: q => { const kind = TYPES[q.question_type]; return kind ? <Badge tone={kind.tone}>{t(lang, `superadmin.questionTypeShort.${q.question_type}` as TextKey)}</Badge> : <Badge>{q.question_type}</Badge>; } },
    { id: 'theme', header: t(lang, 'superadmin.topic'), cell: q => <span className="ui-muted">{categoryName(q.category, lang)}</span> },
    { id: 'level', header: t(lang, 'superadmin.level'), cell: q => <CourseLevelBadge level={q.level} lang={lang} /> },
    { id: 'status', header: t(lang, 'superadmin.status'), cell: q => q.module_id
      ? <StatusBadge tone="primary">{t(lang, 'superadmin.linkedToAModule')}</StatusBadge> : <StatusBadge tone="neutral">{t(lang, 'superadmin.standalone')}</StatusBadge> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: q => <span className="sa-row-actions">
      <IconButton icon={Pencil} size="sm" className="ui-reveal-on-hover" label={t(lang, 'superadmin.editQuestion')} onClick={() => setDraft({ ...q, choices: q.choices || [] })} />
      <Menu label={t(lang, 'superadmin.questionActions')} items={[
        { label: t(lang, 'superadmin.edit'), icon: Pencil, onSelect: () => setDraft({ ...q, choices: q.choices || [] }) },
        { label: t(lang, 'superadmin.delete'), icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void remove(q) },
      ]} /></span> },
  ];
  const option = (value: string, label: string) => ({ value, label });
  const pageRef = useReveal<HTMLDivElement>([resource.data, current]);

  return <div className="ds-page" ref={pageRef}>
    <PageHeader eyebrow={t(lang, 'superadmin.studioQuestions')} title={t(lang, 'superadmin.questionBank')}
      description={t(lang, 'superadmin.assessmentsWithEducationalFeedbackForEvery')}
      actions={<>
        <Button icon={Upload} onClick={() => setImporting(true)}>{t(lang, 'superadmin.import')}</Button>
        <Button variant="primary" icon={Plus} onClick={() => setDraft(emptyQuestion())}>{t(lang, 'superadmin.newQuestion')}</Button>
      </>} />

    <FilterBar count={resource.data ? `${rows.length} question${rows.length > 1 ? 's' : ''}` : undefined}
      actions={filtered && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'superadmin.reset')}</Button>}>
      <SearchInput value={search} onChange={changed(setSearch)} label={t(lang, 'superadmin.searchQuestions')} placeholder={t(lang, 'superadmin.searchAQuestion')} />
      <Select size="sm" aria-label={t(lang, 'generic.type')} value={type} onChange={e => changed(setType)(e.target.value)}
        options={[option('all', t(lang, 'superadmin.allTypes')), ...Object.keys(TYPES).map(value => option(value, t(lang, `superadmin.questionType.${value}` as TextKey)))]} />
      <Select size="sm" aria-label={t(lang, 'superadmin.topic')} value={category} onChange={e => changed(setCategory)(e.target.value)}
        options={[option('all', t(lang, 'superadmin.allTopics')), ...CATEGORIES.map(c => option(c, categoryName(c, lang)))]} />
      <Select size="sm" aria-label={t(lang, 'superadmin.level')} value={level} onChange={e => changed(setLevel)(e.target.value)}
        options={[option('all', t(lang, 'superadmin.allLevels')), ...LEVELS.map(n => option(String(n), levelName(n, lang)))]} />
    </FilterBar>

    {resource.error != null ? <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'superadmin.retry')}</Button></ErrorNotice>
      : <Card padding="none"><DataTable columns={columns} rows={visible} rowKey={q => q.id} loading={resource.loading && !resource.data} label={t(lang, 'superadmin.questionBank')}
          onRowClick={q => setDraft({ ...q, choices: q.choices || [] })}
          empty={all.length
            ? <EmptyState icon={SearchX} title={t(lang, 'superadmin.noResults')} description={t(lang, 'superadmin.noQuestionMatchesTheseFilters')}
                action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'superadmin.resetFilters')}</Button>} />
            : <EmptyState icon={CircleHelp} title={t(lang, 'superadmin.noQuestionsYet')} description={t(lang, 'superadmin.createAQuestionOrImportA')}
                action={<Button variant="primary" icon={Plus} onClick={() => setDraft(emptyQuestion())}>{t(lang, 'superadmin.newQuestion')}</Button>} />}
          footer={rows.length > PAGE && <Pagination page={current} pageSize={PAGE} total={rows.length} onPage={setPage}
            labels={{ range: (from, to, total) => t(lang, 'superadmin.ofQuestions', { from, to, total }), previous: t(lang, 'superadmin.previousPage'),
              next: t(lang, 'superadmin.nextPage'), perPage: t(lang, 'superadmin.questionsPagination'), page: n => `Page ${n}` }} />} /></Card>}

    {draft && <QuestionDialog lang={lang} onSessionExpired={onSessionExpired} initial={draft} courses={courses.data?.courses || []} onClose={() => setDraft(null)}
      onSaved={created => { setDraft(null); resource.reload(); toast.success(created ? t(lang, 'superadmin.questionCreated') : t(lang, 'superadmin.questionSaved')); }} />}
    {importing && <ImportQuestionsDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setImporting(false)}
      onImported={count => { setImporting(false); resource.reload(); toast.success(t(lang, 'superadmin.questionsImported', { count })); }} />}
  </div>;
}

/** Question editor. With `pool`, the question belongs to a course's exam pool: the module it covers replaces the
 *  link to a module's quiz. */
export function QuestionDialog({ lang, onSessionExpired, initial, courses, pool, onClose, onSaved }: Props & {
  initial: Draft; courses: Course[]; pool?: { courseId: number; modules: { id: number; title: string }[] }; onClose: () => void; onSaved: (created: boolean) => void;
}) {
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState<Draft>(initial), [courseId, setCourseId] = useState(''), [modules, setModules] = useState<ManagedModule[]>([]);
  const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));
  const multiple = draft.question_type === 'mcq_multiple', trueFalse = draft.question_type === 'true_false';
  const selected = (): number[] => { try { return multiple ? JSON.parse(draft.correct_answer) : [Number(draft.correct_answer)]; } catch { return []; } };
  const valid = !!draft.question_text.trim() && !!(draft.explanation_text || '').trim() && (trueFalse || (draft.choices.length >= 2 && draft.choices.every(c => c.trim()) && selected().length > 0));

  function changeType(value: string) {
    set({ question_type: value, correct_answer: value === 'true_false' ? 'true' : value === 'mcq_multiple' ? '[0]' : '0',
      choices: value === 'true_false' ? [] : draft.choices.length >= 2 ? draft.choices : ['', ''] });
  }
  function toggleCorrect(index: number) {
    const indexes = selected();
    set({ correct_answer: multiple ? JSON.stringify(indexes.includes(index) ? indexes.filter(i => i !== index) : [...indexes, index]) : String(index) });
  }
  function removeChoice(index: number) {
    const correct = selected().filter(i => i !== index).map(i => i > index ? i - 1 : i);
    set({ choices: draft.choices.filter((_, i) => i !== index), correct_answer: multiple ? JSON.stringify(correct) : String(correct[0] || 0) });
  }
  async function loadModules(id: string) {
    setCourseId(id);
    if (!id) { setModules([]); set({ module_id: null }); return; }
    await action.run(async () => { const r = await managementApi.get<{ course: Course }>('/studio/courses/' + id); setModules(r.course.modules || []); });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const body: Record<string, unknown> = Object.fromEntries(Object.keys(emptyQuestion()).map(key => [key, (draft as unknown as Record<string, unknown>)[key]]));
    if (pool) Object.assign(body, { exam_course_id: pool.courseId, module_id: null });
    if (await action.run(async () => { if (draft.id) await managementApi.patch('/studio/questions/' + draft.id, body); else await managementApi.post('/studio/questions', body); })) onSaved(!draft.id);
  }

  return <Modal size="lg" title={draft.id ? t(lang, 'superadmin.editQuestion') : t(lang, 'superadmin.newQuestion')}
    subtitle={t(lang, 'superadmin.explanationsAreShownToTheLearner')} icon={<CircleHelp size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{t(lang, 'superadmin.saveQuestion')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'superadmin.setup')}>
        <div className="sa-question-config">
          <Field label={t(lang, 'generic.type')}><Select value={draft.question_type} onChange={e => changeType(e.target.value)} options={Object.keys(TYPES).map(value => ({ value, label: t(lang, `superadmin.questionType.${value}` as TextKey) }))} /></Field>
          <Field label={t(lang, 'superadmin.topic')}><Select value={draft.category} onChange={e => set({ category: e.target.value })} options={CATEGORIES.map(c => ({ value: c, label: categoryName(c, lang) }))} /></Field>
          <Field label={t(lang, 'superadmin.level')}><Select value={draft.level} onChange={e => set({ level: Number(e.target.value) })} options={LEVELS.map(n => ({ value: n, label: levelName(n, lang) }))} /></Field>
          <Field label={t(lang, 'generic.points')}><Input type="number" min={1} max={100} value={draft.score} onChange={e => set({ score: Number(e.target.value) })} /></Field>
        </div>
      </FormSection>
      <FormSection title={t(lang, 'generic.question')}>
        <Field label={t(lang, 'superadmin.questionText')}><TextArea rows={3} required value={draft.question_text} onChange={e => set({ question_text: e.target.value })} /></Field>
      </FormSection>
      <FormSection title={t(lang, 'superadmin.answers2')}>
        {trueFalse ? <div className="sa-tf" role="radiogroup" aria-label={t(lang, 'superadmin.correctAnswer')}>
          {(['true', 'false'] as const).map(value => <label key={value} className={'sa-answer' + (draft.correct_answer === value ? ' is-correct' : '')}>
            <input className="ui-control" type="radio" name={formId + '-tf'} checked={draft.correct_answer === value} onChange={() => set({ correct_answer: value })} />
            <span className="sa-answer-letter">{value === 'true' ? 'V' : 'F'}</span><span>{value === 'true' ? t(lang, 'superadmin.true') : t(lang, 'superadmin.false')}</span>
            {draft.correct_answer === value && <span className="sa-answer-flag">{t(lang, 'superadmin.correct')}</span>}
          </label>)}
        </div> : <>
          <p className="ui-hint">{multiple ? t(lang, 'superadmin.tickEveryCorrectAnswer') : t(lang, 'superadmin.selectTheCorrectAnswer')}</p>
          <ol className="sa-answers">{draft.choices.map((choice, index) => {
            const correct = selected().includes(index);
            return <li key={index} className={'sa-answer' + (correct ? ' is-correct' : '')}>
              <label className="sa-answer-pick" title={t(lang, 'superadmin.correctAnswer')}>
                <input className="ui-control" type={multiple ? 'checkbox' : 'radio'} name={formId + '-correct'} checked={correct} onChange={() => toggleCorrect(index)}
                  aria-label={t(lang, 'superadmin.correctAnswer2') + LETTERS[index]} />
                <span className="sa-answer-letter">{LETTERS[index]}</span></label>
              <Input aria-label={t(lang, 'superadmin.answer') + LETTERS[index]} value={choice} onChange={e => set({ choices: draft.choices.map((c, i) => i === index ? e.target.value : c) })} placeholder={t(lang, 'superadmin.answerText')} />
              <IconButton icon={X} size="sm" label={t(lang, 'superadmin.removeAnswer') + LETTERS[index]} disabled={draft.choices.length <= 2} onClick={() => removeChoice(index)} />
            </li>;
          })}</ol>
          <Button size="sm" variant="ghost" icon={Plus} disabled={draft.choices.length >= 20} onClick={() => set({ choices: [...draft.choices, ''] })}>{t(lang, 'superadmin.addAnAnswer')}</Button>
        </>}
      </FormSection>
      <FormSection title={t(lang, 'generic.feedback')}>
        <Field label={t(lang, 'superadmin.explanation')} hint={t(lang, 'superadmin.whyThisIsTheRightAnswer')}>
          <TextArea rows={3} required value={draft.explanation_text || ''} onChange={e => set({ explanation_text: e.target.value })} /></Field>
      </FormSection>
      {pool && <Field label={t(lang, 'exams.coveredModule')} optional={t(lang, 'superadmin.optional')}><Select value={draft.exam_module_id || ''}
        onChange={e => set({ exam_module_id: e.target.value ? Number(e.target.value) : null })}
        options={[{ value: '', label: t(lang, 'exams.wholeCourse') }, ...pool.modules.map(m => ({ value: m.id, label: m.title }))]} /></Field>}
      {!pool && <Disclosure summary={<><Link2 size={15} aria-hidden="true" />{t(lang, 'superadmin.linkAndResources')}</>}>
        <div className="ui-form">
          <div className="ui-cols-2">
            <Field label={t(lang, 'superadmin.course')}><Select value={courseId} onChange={e => void loadModules(e.target.value)}
              options={[{ value: '', label: t(lang, 'superadmin.selectACourse') }, ...courses.map(c => ({ value: c.id, label: c.title }))]} /></Field>
            <Field label={t(lang, 'generic.module')} optional={t(lang, 'superadmin.optional')}><Select value={draft.module_id || ''} onChange={e => set({ module_id: e.target.value ? Number(e.target.value) : null })}
              options={[{ value: '', label: t(lang, 'superadmin.standaloneQuestion') },
                ...(draft.module_id && !modules.some(m => m.id === draft.module_id) ? [{ value: draft.module_id, label: t(lang, 'superadmin.existingLinkKept') }] : []),
                ...modules.map(m => ({ value: m.id, label: m.title }))]} /></Field>
          </div>
          <div className="ui-cols-2">
            <Field label={t(lang, 'superadmin.explanationVideoFr')} optional={t(lang, 'superadmin.optional')}><Input value={draft.explanation_video_url_fr || ''} onChange={e => set({ explanation_video_url_fr: e.target.value })} placeholder="https://…" /></Field>
            <Field label={t(lang, 'superadmin.explanationVideoEn')} optional={t(lang, 'superadmin.optional')}><Input value={draft.explanation_video_url_en || ''} onChange={e => set({ explanation_video_url_en: e.target.value })} placeholder="https://…" /></Field>
          </div>
          <Field label={t(lang, 'superadmin.chapterReference')} optional={t(lang, 'superadmin.optional')}><Input value={draft.explanation_course_ref || ''} onChange={e => set({ explanation_course_ref: e.target.value })} /></Field>
        </div>
      </Disclosure>}
    </form>
  </Modal>;
}

function ImportQuestionsDialog({ lang, onSessionExpired, onClose, onImported }: Props & { onClose: () => void; onImported: (count: number) => void }) {
  const action = useAction(onSessionExpired);
  const [text, setText] = useState(''), [reviewed, setReviewed] = useState<Question[] | null>(null);
  function review() {
    try {
      const data = JSON.parse(text) as { questions: Question[] };
      if (!Array.isArray(data.questions) || !data.questions.length) throw new Error(t(lang, 'superadmin.noQuestionsInThisDocument'));
      setReviewed(data.questions); action.setError(null);
    } catch (e) { action.setError(e); setReviewed(null); }
  }
  async function importAll() {
    if (!reviewed) return;
    let created = 0;
    if (await action.run(async () => {
      const result = await managementApi.post<{ created: number; errors?: { row: number; message: string }[] }>('/studio/questions/import', { questions: reviewed });
      if (result.errors?.length) throw new Error(result.errors.map(e => t(lang, 'superadmin.row') + e.row + ' : ' + e.message).join(' · '));
      created = result.created;
    })) onImported(created);
  }
  return <Modal size="lg" title={t(lang, 'superadmin.importQuestions')} subtitle={t(lang, 'superadmin.reviewTheDocumentBeforeImporting')} icon={<Upload size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.close')}</Button>
      {reviewed ? <Button variant="primary" icon={Upload} loading={action.busy} onClick={() => void importAll()}>{t(lang, 'superadmin.importReviewedQuestions')}</Button>
        : <Button variant="primary" icon={Eye} disabled={!text.trim()} onClick={review}>{t(lang, 'superadmin.review')}</Button>}</>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <div className="ui-page-actions"><Button icon={Download} onClick={() => downloadText('waresens-questions-template.json', JSON.stringify({ questions: [emptyQuestion()] }, null, 2), 'application/json')}>{t(lang, 'superadmin.downloadTemplate')}</Button></div>
      <Field label={t(lang, 'superadmin.jsonDocument')}><TextArea mono rows={10} value={text} onChange={e => { setText(e.target.value); setReviewed(null); }} /></Field>
      {reviewed && <Card padding="md" className="sa-import-course"><div className="sa-import-head"><strong>{t(lang, 'superadmin.questionsReady', { length: reviewed.length })}</strong></div>
        <ol>{reviewed.slice(0, 20).map((q, i) => <li key={i}>{q.question_text}</li>)}</ol>{reviewed.length > 20 && <p className="ui-hint">… +{reviewed.length - 20}</p>}</Card>}
    </div>
  </Modal>;
}
