import { useEffect, useState } from 'react';
import { ArrowDownToLine, BadgeCheck, Eye, FileQuestion, Pencil, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import type { Lang } from '../types';
import type { Course, Question } from '../management-types';
import type { ExamAnswer, ExamCorrection, ExamQuestion, ExamTopic } from '../platform-api';
import { managementApi, waitForJob } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import {
  Badge, Button, Card, CardHeader, CheckCard, Checkbox, EmptyState, ErrorNotice, Field, IconButton, Input, LoadingState, Modal, Select, Switch, toast, useErrorToast,
} from '../components/ui';
import { LevelBadge } from '../components/shared';
import { QuestionDialog, emptyQuestion } from '../superadmin/QuestionBank';
import { ExamResultView, ExamRunner } from '../exams/ExamRunner';
import { t, type TextKey } from '../i18n';

type Settings = { enabled: boolean; question_count: number; pass_score: number | null; time_limit_minutes: number | null; max_attempts: number;
  corrections: 'after_pass' | 'always' | 'never'; source_course_ids: number[]; require_sources_completed: boolean };
type PoolQuestion = Question & { asked: number; success_rate: number | null };
type ExamData = { settings: Settings; pool: PoolQuestion[]; kind: 'course' | 'exam'; modules: { id: number; title: string }[]; attached_module_questions: number;
  sources: { id: number; title: string; category: string; status: string; questions: number }[] };
type Generated = Omit<Question, 'id'> & { keep?: boolean };
type Props = { courseId: number; lang: Lang; onSessionExpired: () => void };
const number = (value: string) => value.trim() ? Number(value) : null;

/** Course editor tab "Examen": settings, the question pool (course) or the source courses (thematic exam), AI
 *  generation for review, adoption of the old module questions, and a trial exam. */
export function ExamTab({ courseId, lang, onSessionExpired }: Props) {
  const resource = useResource<ExamData>('/studio/courses/' + courseId + '/exam', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [settings, setSettings] = useState<Settings | null>(null), [editing, setEditing] = useState<Question | null>(null);
  const [generating, setGenerating] = useState(false), [trial, setTrial] = useState(false);
  useErrorToast(action.error, lang);
  const data = resource.data;
  useEffect(() => { if (data) setSettings(data.settings); }, [data]);
  if (!data || !settings) return resource.error != null ? <ErrorNotice error={resource.error} lang={lang} /> : <LoadingState label={t(lang, 'loading')} />;
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const thematic = data.kind === 'exam', moduleTitle = (id?: number | null) => data.modules.find(m => m.id === id)?.title;
  const available = thematic ? data.sources.filter(s => settings.source_course_ids.includes(s.id)).reduce((sum, s) => sum + s.questions, 0) : data.pool.length;

  async function save() {
    if (await action.run(async () => { await managementApi.put('/studio/courses/' + courseId + '/exam', settings); resource.reload(); })) toast.success(t(lang, 'exams.settingsSaved'));
  }
  async function adopt() {
    if (!window.confirm(t(lang, 'exams.adoptConfirm', { count: data!.attached_module_questions }))) return;
    if (await action.run(async () => { await managementApi.post('/studio/courses/' + courseId + '/exam/adopt'); resource.reload(); })) toast.success(t(lang, 'exams.adopted'));
  }
  async function remove(question: Question) {
    if (!window.confirm(t(lang, 'exams.deleteQuestion'))) return;
    if (await action.run(async () => { await managementApi.remove('/studio/questions/' + question.id); resource.reload(); })) toast.success(t(lang, 'superadmin.questionDeleted'));
  }

  return <div className="ce-exam ui-form">
    <Card aria-labelledby="exam-settings-title">
      <CardHeader id="exam-settings-title" icon={BadgeCheck} title={t(lang, thematic ? 'exams.thematicSettings' : 'exams.finalSettings')}
        description={t(lang, thematic ? 'exams.thematicSettingsHint' : 'exams.finalSettingsHint')} />
      <div className="ui-form">
        <Switch checked={settings.enabled} onChange={enabled => set({ enabled })} label={t(lang, 'exams.enabled')}
          description={available ? t(lang, 'exams.enabledHint') : t(lang, 'exams.emptyPoolHint')} disabled={!available && !settings.enabled} />
        <div className="ui-cols-2">
          <Field label={t(lang, 'exams.questionCount')} hint={t(lang, 'exams.poolSize', { count: available })}>
            <Input type="number" min={1} max={100} value={settings.question_count} onChange={e => set({ question_count: Number(e.target.value) || 1 })} /></Field>
          <Field label={t(lang, 'exams.passScore')} hint={t(lang, 'exams.passScoreHint')}>
            <Input type="number" min={0} max={100} value={settings.pass_score ?? ''} onChange={e => set({ pass_score: number(e.target.value) })} /></Field>
          <Field label={t(lang, 'exams.maxAttempts')}><Input type="number" min={1} max={20} value={settings.max_attempts} onChange={e => set({ max_attempts: Number(e.target.value) || 1 })} /></Field>
          <Field label={t(lang, 'exams.timeLimitField')} hint={t(lang, 'exams.timeLimitHint')}>
            <Input type="number" min={1} max={600} value={settings.time_limit_minutes ?? ''} onChange={e => set({ time_limit_minutes: number(e.target.value) })} /></Field>
        </div>
        <Field label={t(lang, 'exams.correctionsField')}><Select value={settings.corrections} onChange={e => set({ corrections: e.target.value as Settings['corrections'] })}
          options={(['after_pass', 'always', 'never'] as const).map(value => ({ value, label: t(lang, `exams.correctionsRule.${value}` as TextKey) }))} /></Field>
        {thematic && <Field label={t(lang, 'exams.sources')} hint={t(lang, 'exams.sourcesHint')}>
          <div className="ce-exam-sources">{data.sources.map(source => <CheckCard key={source.id} checked={settings.source_course_ids.includes(source.id)}
            onChange={checked => set({ source_course_ids: checked ? [...settings.source_course_ids, source.id] : settings.source_course_ids.filter(id => id !== source.id) })}
            description={t(lang, 'exams.poolSize', { count: source.questions })}>{source.title}</CheckCard>)}</div></Field>}
        {thematic && <Checkbox checked={settings.require_sources_completed} onChange={require_sources_completed => set({ require_sources_completed })}>{t(lang, 'exams.requireSources')}</Checkbox>}
        <div className="ui-page-actions">
          <Button icon={Eye} disabled={!available} onClick={() => setTrial(true)}>{t(lang, 'exams.trial')}</Button>
          <Button variant="primary" icon={Save} loading={action.busy} onClick={() => void save()}>{t(lang, 'superadmin.save')}</Button>
        </div>
      </div>
    </Card>

    {!thematic && <Card aria-labelledby="exam-pool-title">
      <CardHeader id="exam-pool-title" icon={FileQuestion} title={t(lang, 'exams.pool')} description={t(lang, 'exams.poolHint')}
        actions={<>
          <Button size="sm" icon={Sparkles} onClick={() => setGenerating(true)}>{t(lang, 'exams.generate')}</Button>
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing({ ...emptyQuestion(), id: 0, exam_course_id: courseId } as Question)}>{t(lang, 'exams.addQuestion')}</Button>
        </>} />
      {data.attached_module_questions > 0 && <div className="ce-callout"><p>{t(lang, 'exams.adoptHint', { count: data.attached_module_questions })}</p>
        <Button size="sm" icon={ArrowDownToLine} onClick={() => void adopt()}>{t(lang, 'exams.adopt')}</Button></div>}
      {data.pool.length ? <ul className="ce-exam-pool">{data.pool.map(question => <li key={question.id}>
        <div><strong>{question.question_text}</strong>
          <span><Badge tone="neutral">{t(lang, `superadmin.questionType.${question.question_type}` as TextKey)}</Badge><LevelBadge level={question.level} lang={lang} />
            {moduleTitle(question.exam_module_id) && <small>{moduleTitle(question.exam_module_id)}</small>}
            {question.success_rate != null && <Badge tone={question.success_rate < 40 ? 'warning' : 'success'}>{t(lang, 'exams.successRate', { value: Math.round(question.success_rate), count: question.asked })}</Badge>}</span></div>
        <IconButton icon={Pencil} size="sm" label={t(lang, 'superadmin.edit')} onClick={() => setEditing(question)} />
        <IconButton icon={Trash2} size="sm" label={t(lang, 'superadmin.delete')} onClick={() => void remove(question)} />
      </li>)}</ul> : <EmptyState compact icon={FileQuestion} title={t(lang, 'exams.emptyPool')} description={t(lang, 'exams.emptyPoolHint')} />}
    </Card>}

    {editing && <QuestionDialog lang={lang} onSessionExpired={onSessionExpired} courses={[] as Course[]} pool={{ courseId, modules: data.modules }}
      initial={editing.id ? { ...editing, correct_answer: String(editing.correct_answer) } : { ...emptyQuestion(), exam_course_id: courseId }}
      onClose={() => setEditing(null)} onSaved={() => { setEditing(null); resource.reload(); }} />}
    {generating && <GenerateDialog courseId={courseId} lang={lang} onSessionExpired={onSessionExpired} modules={data.modules}
      onClose={() => setGenerating(false)} onAdded={() => { setGenerating(false); resource.reload(); }} />}
    {trial && <TrialDialog courseId={courseId} lang={lang} onSessionExpired={onSessionExpired} onClose={() => setTrial(false)} />}
  </div>;
}

/** AI questions for the pool: generated in the background, reviewed (each one can be left out), then stored. */
function GenerateDialog({ courseId, lang, onSessionExpired, modules, onClose, onAdded }: Props & { modules: { id: number; title: string }[]; onClose: () => void; onAdded: () => void }) {
  const action = useAction(onSessionExpired);
  const [count, setCount] = useState(20), [rows, setRows] = useState<Generated[] | null>(null), [running, setRunning] = useState(false);
  async function generate() {
    setRunning(true);
    try {
      await action.run(async () => {
        const { job } = await managementApi.post<{ job: { id: string } }>('/integration/exam-draft', { course_id: courseId, count });
        const result = await waitForJob<{ questions: Generated[] }>(job.id, undefined, { first: 5000, interval: 5000 });
        setRows(result.questions.map(row => ({ ...row, keep: true })));
      });
    } finally { setRunning(false); }
  }
  async function add() {
    const kept = (rows || []).filter(row => row.keep).map(({ keep: _keep, ...row }) => row);
    if (kept.length && await action.run(async () => { await managementApi.post('/studio/courses/' + courseId + '/exam/questions', { questions: kept }); }))
    { toast.success(t(lang, 'exams.questionsAdded', { count: kept.length })); onAdded(); }
  }
  const title = (id?: number | null) => modules.find(m => m.id === id)?.title;
  return <Modal size="lg" title={t(lang, 'exams.generate')} subtitle={t(lang, 'exams.generateHint')} icon={<Sparkles size={20} />} onClose={onClose} busy={action.busy && !running}
    footer={<><Button onClick={onClose}>{t(lang, 'superadmin.close')}</Button>
      {rows && <Button variant="primary" icon={Plus} disabled={action.busy || !rows.some(row => row.keep)} onClick={() => void add()}>{t(lang, 'exams.addSelected', { count: rows.filter(row => row.keep).length })}</Button>}</>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      {!rows && <><Field label={t(lang, 'exams.howMany')}><Input type="number" min={5} max={60} value={count} onChange={e => setCount(Number(e.target.value) || 20)} /></Field>
        <div><Button variant="primary" icon={Sparkles} loading={running} onClick={() => void generate()}>{t(lang, 'superadmin.generateWithAi')}</Button></div>
        {running && <p className="ui-hint">{t(lang, 'exams.generating')}</p>}</>}
      {rows && <ul className="ce-exam-pool">{rows.map((row, index) => <li key={index}>
        <Checkbox checked={!!row.keep} onChange={keep => setRows(rows.map((item, i) => i === index ? { ...item, keep } : item))}>
          <span className="ce-exam-generated"><strong>{row.question_text}</strong>
            <small>{row.question_type === 'true_false' ? t(lang, row.correct_answer === 'true' ? 'exams.true' : 'exams.false')
              : row.choices.map((choice, i) => (String(row.correct_answer).includes(String(i)) ? '✓ ' : '') + choice).join(' · ')}</small>
            <span><LevelBadge level={row.level} lang={lang} />{title(row.exam_module_id) && <small>{title(row.exam_module_id)}</small>}</span>
            <small>{row.explanation_text}</small></span>
        </Checkbox></li>)}</ul>}
    </div>
  </Modal>;
}

/** Trial exam for the author: a fresh draw from the pool, graded by the server, nothing recorded. */
function TrialDialog({ courseId, lang, onSessionExpired, onClose }: Props & { onClose: () => void }) {
  const action = useAction(onSessionExpired);
  const [questions, setQuestions] = useState<ExamQuestion[] | null>(null), [answers, setAnswers] = useState<Record<string, ExamAnswer>>({});
  const [result, setResult] = useState<{ score: number; passed: boolean; threshold: number; topics: ExamTopic[]; corrections: ExamCorrection[] } | null>(null);
  useEffect(() => { void action.run(async () => { setQuestions((await managementApi.post<{ questions: ExamQuestion[] }>('/studio/courses/' + courseId + '/exam/preview', {})).questions); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function submit() {
    await action.run(async () => { setResult(await managementApi.post('/studio/courses/' + courseId + '/exam/preview', { question_ids: questions!.map(q => q.id), answers })); });
  }
  return <Modal size="lg" title={t(lang, 'exams.trial')} subtitle={t(lang, 'studio.authorPreviewNoProgressRecorded')} icon={<Eye size={20} />} onClose={onClose}
    footer={<Button onClick={onClose}>{t(lang, 'superadmin.close')}</Button>}>
    {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
    {result ? <ExamResultView {...result} lang={lang} /> : questions ? questions.length ? <ExamRunner questions={questions} answers={answers} lang={lang} busy={action.busy}
        onAnswer={(id, value) => setAnswers(previous => { const next = { ...previous }; if (value == null) delete next[String(id)]; else next[String(id)] = value; return next; })}
        onSubmit={() => void submit()} /> : <EmptyState compact icon={FileQuestion} title={t(lang, 'exams.emptyPool')} />
      : <LoadingState label={t(lang, 'loading')} />}
  </Modal>;
}
