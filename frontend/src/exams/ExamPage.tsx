import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, BadgeCheck, Clock3, FileQuestion, ListChecks, Lock, Play, RotateCcw, Target } from 'lucide-react';
import type { Lang } from '../types';
import { ApiError } from '../api';
import { platform, type ExamAnswer, type ExamState } from '../platform-api';
import { categoryLabel, t } from '../i18n';
import { useContentLang } from '../contentLanguage';
import { Button, ButtonLink, Card, ErrorNotice, IconTile, LoadingState, StatusBadge } from '../components/ui';
import { CourseHeroHeader } from '../components/shared';
import { ExamResultView, ExamRunner } from './ExamRunner';
import './exams.css';

/** Learner page of an exam (#/exams/:courseId): the final exam of a course or a thematic exam. Intro, locked
 *  state, the running attempt (answers saved as the learner goes) and the result. */
export function ExamPage({ courseId, lang, onSessionExpired }: { courseId: number; lang: Lang; onSessionExpired: () => void }) {
  const contentLang = useContentLang();
  const [state, setState] = useState<ExamState | null>(null), [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Record<string, ExamAnswer>>({});
  const pending = useRef<Record<string, ExamAnswer | null>>({}), timer = useRef<number | undefined>(undefined);
  const failed = useCallback((e: unknown) => { if (e instanceof ApiError && e.status === 401) onSessionExpired(); else setError(e); }, [onSessionExpired]);
  const apply = (next: ExamState) => { setState(next); setAnswers(next.current?.answers || {}); setError(null); };
  const load = useCallback(() => platform.exam(courseId, contentLang).then(apply).catch(failed), [courseId, contentLang, failed]);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<ExamState>) {
    setBusy(true);
    try { apply(await fn()); } catch (e) { failed(e); if (e instanceof ApiError && e.status === 409) void load(); } finally { setBusy(false); }
  }
  function flush() {
    const current = state?.current, changes = pending.current;
    pending.current = {};
    if (current && Object.keys(changes).length) platform.saveExam(courseId, current.id, changes).catch(failed);
  }
  function answer(questionId: number, value: ExamAnswer | null) {
    setAnswers(previous => { const next = { ...previous }; if (value == null) delete next[String(questionId)]; else next[String(questionId)] = value; return next; });
    pending.current[String(questionId)] = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 700);  // saved shortly after each change: a closed tab loses nothing
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const submit = () => { const current = state?.current; if (!current) return; window.clearTimeout(timer.current); pending.current = {};
    void run(() => platform.submitExam(courseId, current.id, answers, contentLang)); };

  if (!state) return error != null ? <ErrorNotice error={error} lang={lang}><Button size="sm" onClick={() => void load()}>{t(lang, 'retry')}</Button></ErrorNotice>
    : <LoadingState label={t(lang, 'loading')} />;
  const back = state.course.kind === 'exam' ? '#/exams' : '#/courses/' + state.course.id;
  const left = Math.max(0, state.attempts_allowed - state.attempts_used);
  const certificate = '/api/native/courses/' + state.course.id + '/certificate?lang=' + contentLang;
  return <div className="lesson ex-page">
    <CourseHeroHeader lang={lang} backHref={back} backLabel={t(lang, state.course.kind === 'exam' ? 'exams.backToExams' : 'exams.backToCourse')}
      courseTitle={state.course.title} moduleTitle={state.course.kind === 'course' ? t(lang, 'exams.finalExam') : undefined}
      category={state.course.category} categoryLabel={categoryLabel(state.course.category, lang)} typeLabel={t(lang, 'exams.exam')} typeIcon={FileQuestion}
      icon={FileQuestion} level={state.course.level} />
    {error != null && <ErrorNotice error={error} lang={lang} />}
    {state.current ? <ExamRunner questions={state.current.questions} answers={answers} lang={lang} busy={busy}
        remainingSeconds={state.current.remaining_seconds} onAnswer={answer} onSubmit={submit} onExpire={submit} />
      : <div className="ex-overview">
        {state.last && <ExamResultView score={state.last.score} passed={state.last.passed} threshold={state.last.threshold} topics={state.passed ? [] : state.last.topics}
          corrections={state.last.corrections} lang={lang} actions={<>
            {state.passed && <ButtonLink variant="primary" icon={Award} href={certificate} target="_blank" rel="noreferrer">{t(lang, 'exams.downloadCertificate')}</ButtonLink>}
            {!state.passed && left > 0 && <Button variant="primary" icon={RotateCcw} loading={busy} onClick={() => void run(() => platform.startExam(courseId, contentLang))}>{t(lang, 'exams.tryAgain')}</Button>}
            <ButtonLink href={back}>{t(lang, state.course.kind === 'exam' ? 'exams.backToExams' : 'exams.backToCourse')}</ButtonLink></>} />}
        {!state.last && <Card padding="lg" className="ex-intro">
          <div className="sim-briefing-head"><IconTile icon={state.locked ? Lock : BadgeCheck} size="lg" tone={state.locked ? 'neutral' : 'primary'} />
            <div><p className="ui-eyebrow">{t(lang, 'exams.exam')}</p><h2>{t(lang, state.locked ? 'exams.lockedTitle' : 'exams.readyTitle')}</h2></div></div>
          <ul className="ex-facts">
            <li><ListChecks size={16} aria-hidden="true" />{t(lang, 'exams.questionsCount', { count: state.settings.question_count })}</li>
            <li><Target size={16} aria-hidden="true" />{t(lang, 'requiredScore', { score: state.settings.pass_score })}</li>
            <li><Clock3 size={16} aria-hidden="true" />{state.settings.time_limit_minutes ? t(lang, 'exams.timeLimit', { count: state.settings.time_limit_minutes }) : t(lang, 'exams.noTimeLimit')}</li>
            <li><RotateCcw size={16} aria-hidden="true" />{t(lang, 'exams.attemptsLeft', { count: left })}</li>
          </ul>
          {state.locked ? <div className="ex-locked"><p>{t(lang, state.course.kind === 'exam' ? 'exams.lockedSources' : 'exams.lockedModules')}</p>
              {state.sources.length > 0 && <ul>{state.sources.map(source => <li key={source.id}><a href={'#/courses/' + source.id}>{source.title}</a>
                <StatusBadge tone={source.done ? 'success' : 'neutral'}>{t(lang, source.done ? 'exams.done' : 'exams.toDo')}</StatusBadge></li>)}</ul>}
              {state.course.kind === 'course' && <ButtonLink href={back}>{t(lang, 'exams.backToCourse')}</ButtonLink>}</div>
            : <><p className="ui-info-note"><BadgeCheck size={16} aria-hidden="true" /><span>{t(lang, 'exams.rules')}</span></p>
              <div className="sim-briefing-actions"><Button variant="primary" icon={Play} loading={busy} disabled={!left}
                onClick={() => void run(() => platform.startExam(courseId, contentLang))}>{t(lang, 'exams.start')}</Button></div></>}
        </Card>}
        {state.last && !state.passed && left === 0 && <p className="ui-info-note"><Lock size={16} aria-hidden="true" /><span>{t(lang, 'exams.noAttemptLeft')}</span></p>}
      </div>}
  </div>;
}
