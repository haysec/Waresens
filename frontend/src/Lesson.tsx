import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, CheckCheck, ChevronRight, CircleCheck, CircleHelp, Drama, FileText, Flag, Lightbulb, ListChecks, Mail, MousePointerClick, RotateCcw, ShieldCheck, SplitSquareHorizontal, TriangleAlert, Video, X } from 'lucide-react';
import { api, ApiError, type ProgressUpdate } from './api';
import { categoryLabel, i18next, t } from './i18n';
import { SafeText } from './SafeText';
import { ResumeVideo } from './ResumeVideo';
import { InteractiveBlocks } from './InteractiveBlocks';
import type { VideoContext } from './media-api';
import { ErrorNotice, SavedStatus, Spinner } from './ui';
import { useStaggerReveal } from './animations';
import { CourseHeroHeader, LearningProgressCard, ModuleStepItem } from './components/shared';
import { platform, type CourseSummary } from './platform-api';
import type { Answer, Answers, Lang, MailField, ModuleDetail, PhishingContent, Result, Slide, PublicLearningBlock } from './types';
import { useContentLang } from './contentLanguage';

const QUESTION_META = {
  mcq_single: { icon: CircleHelp, labelKey: 'questionTypeSingle' },
  mcq_multiple: { icon: ListChecks, labelKey: 'questionTypeMultiple' },
  true_false: { icon: SplitSquareHorizontal, labelKey: 'questionTypeTrueFalse' },
  scenario: { icon: Drama, labelKey: 'questionTypeScenario' },
} as const;

type CheckOutcome = { correct: boolean; explanation: string; expected: Answer };

/**
 * A scenario deliberately doesn't reuse the QCU/QCM choice cards: it reads as a narrative
 * decision, not a quiz question. Kept intentionally flat (one situation, one set of decisions,
 * one consequence) even though the props already separate "the situation", "the decisions" and
 * "the outcome" cleanly enough that a later multi-step scenario (step → decision → nextStep)
 * could compose several of these in sequence without reshaping this component.
 */
function ScenarioQuestion({ question, answer, outcome, isChecking, blocked, lang, module, onSelect, onValidate }: {
  question: { id: string; text: string; choices: string[] }; answer: Answer | undefined; outcome: CheckOutcome | undefined;
  isChecking: boolean; blocked: boolean; lang: Lang; module: ModuleDetail;
  onSelect: (value: number) => void; onValidate: () => void;
}) {
  const introRef = useStaggerReveal<HTMLDivElement>([question.id]);
  const outcomeRef = useStaggerReveal<HTMLDivElement>([outcome]);
  const selected = typeof answer === 'number' ? answer : null;
  return <fieldset className="scenario-card" disabled={blocked}>
    <div className="scenario-intro" ref={introRef}>
      <span className="question-badge"><Drama size={15} aria-hidden="true" />{t(lang, 'questionTypeScenario')}</span>
      <div className="scenario-situation"><SafeText text={question.text} className="ib-prose" /></div>
      <p className="scenario-prompt">{t(lang, 'lesson.whatDoYouDo')}</p>
      <div className={'decision-list' + (outcome ? ' is-settled' : '')}>
        {question.choices.map((choice, choiceIndex) => {
          const isSelected = selected === choiceIndex;
          const state = outcome && isSelected ? (outcome.correct ? ' correct' : ' wrong') : '';
          return <button key={choiceIndex} type="button" className={'decision-card' + (isSelected ? ' selected' : '') + state}
            aria-pressed={isSelected} onClick={() => onSelect(choiceIndex)}>
            <span className="decision-letter">{String.fromCharCode(65 + choiceIndex)}</span>
            <span className="decision-text">{choice}</span>
            <ChevronRight size={18} className="decision-chevron" aria-hidden="true" />
          </button>;
        })}
      </div>
      {!outcome && <button type="button" className="button check-answer-button scenario-cta"
        disabled={selected === null || isChecking} onClick={onValidate}>
        {isChecking ? <Spinner small label={t(lang, 'checking')} />
          : <>{t(lang, 'lesson.makeThisDecision')}<ArrowRight size={15} aria-hidden="true" /></>}
      </button>}
    </div>
    {outcome && <div className="scenario-outcome" ref={outcomeRef}>
      <div className={'scenario-consequence' + (outcome.correct ? ' is-good' : ' is-bad')}>
        <span className="scenario-consequence-icon" aria-hidden="true">{outcome.correct ? <ShieldCheck size={18} /> : <TriangleAlert size={18} />}</span>
        <div><strong>{t(lang, 'lesson.consequenceOfYourDecision')}</strong>
          <p>{outcome.correct
            ? (t(lang, 'lesson.youAvoidedTheTrap'))
            : (t(lang, 'lesson.thisChoiceExposesTheSituationTo'))}</p>
        </div>
      </div>
      <div className="scenario-debrief">
        <span className="scenario-debrief-icon" aria-hidden="true"><Lightbulb size={16} /></span>
        <div><strong>{t(lang, 'lesson.theRightReflex')}</strong>
          {!outcome.correct && <p className="expected-answer"><strong>{t(lang, 'expectedAnswer')} :</strong> {expectedLabel(module, question.id, outcome.expected, lang)}</p>}
          {outcome.explanation && <SafeText text={outcome.explanation} className="answer-feedback-prose" />}
        </div>
      </div>
    </div>}
  </fieldset>;
}

function isSlides(module: ModuleDetail): module is ModuleDetail & { content: { slides: Slide[] } } {
  return module.type === 'interactive_slides' && 'slides' in module.content;
}

export function getPhishingFields(content: PhishingContent): MailField[] {
  return [content.from, content.subject, ...content.segments].filter(field => field.interactive);
}

export function submissionAnswers(module: ModuleDetail): Answers {
  if (module.type !== 'phishing_sim') {
    const acks = (learningSteps(module, 'fr') || []).filter(step => step.ack_id)
      .map(step => [step.ack_id as string, true] as const);
    return { ...Object.fromEntries(acks), ...module.progress.answers };
  }
  return Object.fromEntries(getPhishingFields(module.content as PhishingContent).map(field =>
    [field.id, module.progress.answers[field.id] === true],
  ));
}

export function Lesson({ id, lang, online, onSessionExpired }: { id: number; lang: Lang; online: boolean; onSessionExpired: () => void }) {
  const contentLang = useContentLang();
  const [module, setModule] = useState<ModuleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, { correct: boolean; explanation: string; expected: Answer }>>({});
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const busyRef = useRef(false);
  const pendingSubmission = useRef<(ProgressUpdate & { idempotency_key: string }) | null>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const furthestRef = useRef(0);
  const answersRef = useRef<Answers>({});
  const resumedRef = useRef(false);
  // Course context for the hero (module count, level, course progress). Best effort: the reader works without it.
  const [course, setCourse] = useState<CourseSummary | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    api.module(id, contentLang, controller.signal).then(data => {
      if (data.type === 'simulation') { location.replace('#/simulations/' + id); return; }
      setModule(data); pendingSubmission.current = null;
      furthestRef.current = data.progress.position || 0;
      resumedRef.current = false;
      setChecked({}); setChecking({});
    }).catch(err => {
      if (err?.name === 'AbortError') return;
      if (err instanceof ApiError && err.status === 401) onSessionExpired();
      else setError(err);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, lang, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    platform.courses(contentLang, controller.signal)
      .then(data => setCourse(data.courses.find(c => c.modules.some(m => m.id === id)) || null))
      .catch(() => { /* optional context: the hero hides what it does not know */ });
    return () => controller.abort();
  }, [id, contentLang]);

  const conflict = error instanceof ApiError && error.status === 409;
  const blocked = busy || !online || conflict;
  const slides = module ? learningSteps(module, lang) : null;
  const position = module ? Math.max(0, Math.min(module.progress.position, (slides?.length || 1) - 1)) : 0;
  const answers = module?.progress.answers || {};
  const result = module?.progress.last_result;
  const allAnswered = !slides || slides.every(slide => stepAnswered(slide, answers));

  useEffect(() => { answersRef.current = answers; }, [answers]);
  // A step is done once the learner went past it (or answered its question); the active one is current.
  const reached = Math.max(position, furthestRef.current);
  const stepDone = (index: number, slide: ReaderStep) => !!result || (slide.question ? stepAnswered(slide, answers) : index < reached);
  const stepState = (index: number, slide: ReaderStep) => !result && activeId === slide.id ? 'current' as const : stepDone(index, slide) ? 'done' as const : 'upcoming' as const;
  const completedSteps = slides ? slides.filter((slide, index) => stepDone(index, slide)).length : 0;

  function onFailure(err: unknown) {
    if (err instanceof ApiError && err.status === 401) onSessionExpired();
    else setError(err);
  }

  async function save(nextAnswers: Answers, nextPosition = position) {
    if (!module || busyRef.current || !online || conflict) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const response = await api.save(module.id, {
        version: module.version, revision: module.progress.revision,
        answers: nextAnswers, position: nextPosition,
      }, contentLang);
      setModule({ ...module, progress: response.progress });
      pendingSubmission.current = null;
    } catch (err) { onFailure(err); }
    finally { busyRef.current = false; setBusy(false); }
  }

  function saveReached(nextAnswers: Answers, index: number) {
    furthestRef.current = Math.max(furthestRef.current, index);
    void save(nextAnswers, furthestRef.current);
  }
  const saveReachedRef = useRef(saveReached);
  saveReachedRef.current = saveReached;

  async function checkQuestion(questionId: string, value: Answer) {
    if (!module) return;
    setChecked(previous => { const next = { ...previous }; delete next[questionId]; return next; });
    setChecking(previous => ({ ...previous, [questionId]: true }));
    try {
      const outcome = await api.check(module.id, { version: module.version, question_id: questionId, answer: value }, contentLang);
      setChecked(previous => ({ ...previous, [questionId]: outcome }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSessionExpired();
      // Otherwise: immediate feedback is best-effort. Final submission stays authoritative.
    } finally {
      setChecking(previous => ({ ...previous, [questionId]: false }));
    }
  }

  async function submit() {
    if (!module || !slides || busyRef.current || !online || conflict || !allAnswered) return;
    busyRef.current = true; setBusy(true); setSubmitting(true); setError(null);
    if (!pendingSubmission.current) pendingSubmission.current = {
      version: module.version, revision: module.progress.revision,
      position: slides.length - 1, answers: submissionAnswers(module), idempotency_key: crypto.randomUUID(),
    };
    try {
      const response = await api.submit(module.id, pendingSubmission.current, contentLang);
      setModule({ ...module, progress: { ...response.progress, last_result: response.result } });
      pendingSubmission.current = null;
      requestAnimationFrame(() => {
        document.getElementById('result-heading')?.focus();
        document.getElementById('module-body')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    } catch (err) { onFailure(err); }
    finally { busyRef.current = false; setBusy(false); setSubmitting(false); }
  }

  const slideCount = slides?.length || 0;
  useEffect(() => {
    if (!slideCount || result || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting);
      if (!visible.length) return;
      const top = visible.reduce((a, b) => (a.boundingClientRect.top <= b.boundingClientRect.top ? a : b));
      const id = top.target.getAttribute('data-slide-id');
      if (id) setActiveId(id);
      const maxIndex = Math.max(...visible.map(entry => Number(entry.target.getAttribute('data-slide-index'))));
      if (maxIndex > furthestRef.current) saveReachedRef.current(answersRef.current, maxIndex);
    }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });
    Object.values(sectionRefs.current).forEach(el => el && observer.observe(el));
    return () => observer.disconnect();
  }, [slideCount, result]);

  useEffect(() => {
    if (!slides || result || resumedRef.current || position <= 0) return;
    resumedRef.current = true;
    const el = sectionRefs.current[slides[position]?.id];
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  }, [slides, result, position]);

  if (loading) return <><a className="back-link" href="#/"><ArrowLeft size={16} />{t(lang, 'backToModules')}</a><Spinner label={t(lang, 'loading')} /></>;
  if (!module) return <><a className="back-link" href="#/"><ArrowLeft size={16} />{t(lang, 'backToModules')}</a><ErrorNotice error={error} lang={lang} lesson><button className="button button-secondary" onClick={() => setRefresh(n => n + 1)}>{t(lang, 'retry')}</button></ErrorNotice></>;

  return <div className="lesson">
    <CourseHeroHeader lang={lang} backHref="#/" backLabel={t(lang, 'backToModules')}
      courseTitle={module.course_title} moduleTitle={module.title} description={module.description || undefined}
      category={module.category} categoryLabel={categoryLabel(module.category, lang)}
      typeLabel={t(lang, module.type === 'phishing_sim' ? 'simulation' : 'interactive')} typeIcon={module.type === 'phishing_sim' ? Mail : MousePointerClick}
      level={course?.level} moduleCount={course?.modules.length} moduleIndex={course?.modules.findIndex(m => m.id === module.id)}
      minutes={module.estimated_minutes} progress={course ? courseProgress(course, module) : undefined} />
    <div className="lesson-layout">
      <aside className="lesson-outline" aria-label={t(lang, 'path')}>
        <LearningProgressCard value={module.progress.completion_pct} label={t(lang, 'progress')}
          caption={slides ? i18next.t('stepsCompleted', { lng: lang, count: completedSteps, total: slides.length }) : undefined} />
        <div className="lesson-outline-steps">
          <h2>{t(lang, 'path')}</h2>
          <ol className="ui-steps">
            {slides ? slides.map((slide, index) => <ModuleStepItem key={slide.id} index={index} title={slide.title}
              kind={slide.question ? 'question' : 'content'} state={stepState(index, slide)}
              onSelect={() => sectionRefs.current[slide.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />)
              : <ModuleStepItem index={0} title={t(lang, 'emailTraining')} kind="email" state={result ? 'done' : 'current'} />}
            <ModuleStepItem index={slides ? slides.length : 1} title={t(lang, 'resultReview')} kind="result" attempted={!!result} state={result ? 'current' : 'upcoming'} />
          </ol>
        </div>
        <p className="ui-info-note"><ShieldCheck size={16} aria-hidden="true" /><span>{slides && !slides.some(step => step.question) ? (t(lang, 'lesson.completeByConfirmingEveryStep')) : t(lang, 'requiredScore', { score: module.threshold })}</span></p>
      </aside>

      <section className="lesson-workspace" id="module-body">
        {error != null && <ErrorNotice error={error} lang={lang} lesson>
          <button className="button button-secondary" disabled={busy} onClick={() => setRefresh(n => n + 1)}>{t(lang, 'reload')}</button>
        </ErrorNotice>}
        {result ? <ResultView module={module} result={result} lang={lang} busy={busy} blocked={blocked} onRestart={() => { furthestRef.current = 0; save({}, 0); }} /> : slides ? <>
          <div className="lesson-content-card">
            <div className="step-toolbar"><span><span className="tiny-dot" />{t(lang, 'training')}</span><SavedStatus saving={busy} lang={lang} /></div>
            {slides.map((slide, index) => <div key={slide.id} ref={el => { sectionRefs.current[slide.id] = el; }} data-slide-id={slide.id} data-slide-index={index} className="slide-content">
              <h2>{slide.title}</h2>
              {(!slide.question || slide.body !== slide.question.text) && <SafeText text={slide.body} />}
              <ReadonlyBlockPreview key={slide.id + lang} block={slide} lang={lang} showBody={false} videoContext={{ moduleId: module.id, version: module.version, lang: contentLang, onSessionExpired }} />
              {slide.question && slide.question.type === 'scenario' ? <ScenarioQuestion
                question={slide.question} answer={answers[slide.question.id]} outcome={checked[slide.question.id]}
                isChecking={!!checking[slide.question.id]} blocked={blocked} lang={lang} module={module}
                onSelect={value => {
                  saveReached({ ...answers, [slide.question!.id]: value }, index);
                  setChecked(previous => { const next = { ...previous }; delete next[slide.question!.id]; return next; });
                }}
                onValidate={() => void checkQuestion(slide.question!.id, answers[slide.question!.id])}
              /> : slide.question && <fieldset className={'question-block' + (slide.question.type === 'true_false' ? ' question-tf' : '')} disabled={blocked}>
                <legend>
                  <span className="question-badge">{(() => { const Icon = QUESTION_META[slide.question.type].icon; return <Icon size={15} aria-hidden="true" />; })()}{t(lang, QUESTION_META[slide.question.type].labelKey)}</span>
                  <strong>{slide.question.text}</strong>
                </legend>
                {slide.question.type === 'true_false' && <p className="question-hint question-hint-top">{t(lang, 'lesson.chooseYourAnswer')}</p>}
                <div className={'choices' + (slide.question.type === 'true_false' ? ' choices-tf' : '')}>
                  {slide.question.choices.map((choice, choiceIndex) => {
                    const question = slide.question!;
                    const isTf = question.type === 'true_false';
                    const isMultiple = question.type === 'mcq_multiple';
                    const value = isTf ? choiceIndex === 0 : choiceIndex;
                    const saved = answers[question.id];
                    const selected = isMultiple ? Array.isArray(saved) && saved.includes(choiceIndex) : saved === value;
                    const outcome = checked[question.id];
                    const missed = !selected && !!outcome && Array.isArray(outcome.expected) && outcome.expected.includes(choiceIndex);
                    const variant = outcome && selected ? (outcome.correct ? ' correct' : ' wrong') : missed ? ' missed' : '';
                    return <button key={choiceIndex} type="button" className={(isTf ? 'choice-tf' : 'choice') + (selected ? ' selected' : '') + variant} aria-pressed={selected}
                      onClick={() => {
                        const answer: Answer = isMultiple
                          ? (selected ? (saved as number[]).filter(value => value !== choiceIndex) : [...(Array.isArray(saved) ? saved : []), choiceIndex].sort((a, b) => a - b)) : value;
                        saveReached({ ...answers, [question.id]: answer }, index);
                        setChecked(previous => { const next = { ...previous }; delete next[question.id]; return next; });
                      }}>
                      {isTf
                        ? <><span className="choice-tf-icon">{choiceIndex === 0 ? <Check size={22} aria-hidden="true" /> : <X size={22} aria-hidden="true" />}</span><span className="choice-tf-label">{choice}</span></>
                        : <><span className="choice-letter">{String.fromCharCode(65 + choiceIndex)}</span><span className="choice-text">{choice}</span>
                          {isMultiple ? <span className="choice-checkbox">{selected && <Check size={13} aria-hidden="true" />}</span>
                            : <span className="choice-check">{selected && <Check size={14} />}</span>}</>}
                    </button>;
                  })}
                </div>
                {slide.question.type === 'mcq_multiple' && <p className="question-hint">{t(lang, 'lesson.selectEveryAnswerThatApplies')}</p>}
                {(() => {
                  const question = slide.question!;
                  const saved = answers[question.id];
                  const hasAnswer = question.type === 'mcq_multiple' ? Array.isArray(saved) && saved.length > 0 : saved !== undefined;
                  return <button type="button" className="button check-answer-button"
                    disabled={!hasAnswer || checking[question.id]}
                    onClick={() => void checkQuestion(question.id, saved)}>
                    {checking[question.id] ? <Spinner small label={t(lang, 'checking')} />
                      : <>{t(lang, question.type === 'mcq_multiple' ? 'checkAnswers' : 'checkAnswer')}<Check size={15} aria-hidden="true" /></>}
                  </button>;
                })()}
                {checked[slide.question.id] && <div className={'answer-feedback' + (checked[slide.question.id].correct ? ' is-correct' : ' is-incorrect')}>
                  <span className="feedback-icon">{checked[slide.question.id].correct ? <Check size={16} /> : <Lightbulb size={16} />}</span>
                  <div><strong>{t(lang, checked[slide.question.id].correct ? 'correct' : 'toReview')}</strong>
                    {!checked[slide.question.id].correct && <p className="expected-answer"><strong>{t(lang, 'expectedAnswer')} :</strong> {expectedLabel(module, slide.question.id, checked[slide.question.id].expected, lang)}</p>}
                    {checked[slide.question.id].explanation && <SafeText text={checked[slide.question.id].explanation} className="answer-feedback-prose" />}</div>
                </div>}
              </fieldset>}
            </div>)}
            <div className="lesson-controls">
              <span className="step-fraction" aria-hidden="true">{slides.filter(slide => stepAnswered(slide, answers)).length}<span>/ {slides.length}</span></span>
              <button className="button button-primary" disabled={blocked || !allAnswered} onClick={submit}>{submitting ? <Spinner small label={t(lang, 'submitting')} /> : <>{t(lang, 'finish')}<CheckCheck size={17} /></>}</button>
            </div>
          </div>
          {!allAnswered && <p className="exercise-note"><CircleHelp size={15} />{t(lang, 'incomplete')}</p>}
        </> : <PhishingView module={module} lang={lang} blocked={blocked} busy={busy} submitting={submitting}
          onToggle={field => save({ ...answers, [field]: answers[field] !== true })} onSubmit={submit} />}
      </section>
    </div>
  </div>;
}

function PhishingView({ module, lang, blocked, busy, submitting, onToggle, onSubmit }: {
  module: ModuleDetail; lang: Lang; blocked: boolean; busy: boolean; submitting: boolean;
  onToggle: (id: string) => void; onSubmit: () => void;
}) {
  const content = module.content as PhishingContent;
  const answers = module.progress.answers;
  const selected = getPhishingFields(content).filter(field => answers[field.id] === true).length;
  function fieldElement(field: MailField) {
    if (!field.interactive) return <span>{field.text}</span>;
    const flagged = answers[field.id] === true;
    return <button type="button" disabled={blocked} className={'mail-clue' + (flagged ? ' flagged' : '')}
      aria-pressed={flagged} aria-label={field.text + ' — ' + t(lang, flagged ? 'removeFlag' : 'markSuspicious')}
      onClick={() => onToggle(field.id)}><Flag size={12} /><span>{field.text}</span></button>;
  }
  return <div className="lesson-content-card phishing-card">
    <div className="step-toolbar"><span><span className="tiny-dot" />{t(lang, 'exercise')}</span><SavedStatus saving={busy} lang={lang} /></div>
    <div className="phishing-intro"><h2>{t(lang, 'emailExercise')}</h2><p>{t(lang, 'emailInstructions')}</p></div>
    <div className="email-window">
      <div className="email-window-bar"><div className="window-dots" aria-hidden="true"><i /><i /><i /></div><span><Mail size={13} />{t(lang, 'emailInbox')}</span><span className="sim-tag">{t(lang, 'emailTraining')}</span></div>
      <div className="email-inner">
        <div className="email-person"><span className="mail-avatar"><Mail size={21} /></span><div><span className="email-label">{t(lang, 'from')}</span><div>{fieldElement(content.from)}</div><span className="email-to">{t(lang, 'to')} : {t(lang, 'recipient')}</span></div></div>
        <div className="email-subject"><span className="email-label">{t(lang, 'subject')}</span><div>{fieldElement(content.subject)}</div></div>
        <div className="email-body">{content.segments.map(segment => segment.is_break ? <br key={segment.id} /> :
          <span key={segment.id}>{fieldElement(segment)}</span>)}</div>
      </div>
    </div>
    <div className="email-safety-note"><ShieldCheck size={14} />{t(lang, 'noLink')}</div>
    <div className="lesson-controls phishing-controls"><span className="clue-count"><Flag size={15} />{t(lang, 'selectedClues', { count: selected })}</span>
      <button className="button button-primary" disabled={blocked} onClick={onSubmit}>{submitting ? <Spinner small label={t(lang, 'submitting')} /> : <>{t(lang, 'submitAnswers')}<ArrowRight size={17} /></>}</button>
    </div>
  </div>;
}

/** Course progress with this module's live completion (the course list was loaded with the page). */
function courseProgress(course: CourseSummary, module: ModuleDetail) {
  if (!course.modules.length) return course.completion_pct;
  return course.modules.reduce((sum, m) => sum + (m.id === module.id ? module.progress.completion_pct : m.completion_pct), 0) / course.modules.length;
}

function feedbackLabel(module: ModuleDetail, id: string): string {
  const step = learningSteps(module, 'fr')?.find(item => item.question?.id === id);
  if (step?.question) return step.question.text;
  if (module.type === 'phishing_sim') return getPhishingFields(module.content as PhishingContent).find(field => field.id === id)?.text || id;
  return id;
}
function expectedLabel(module: ModuleDetail, id: string, expected: Answer, lang: Lang): string {
  const question = learningSteps(module, lang)?.find(item => item.question?.id === id)?.question;
  if (Array.isArray(expected)) return expected.map(index => question?.choices[index] || String(index + 1)).join(' · ');
  if (typeof expected === 'boolean') return question?.type === 'true_false'
    ? t(lang, expected ? 'lesson.true' : 'lesson.false')
    : t(lang, expected ? 'unsafe' : 'safe');
  return question?.choices[expected] || String(expected + 1);
}

function ResultView({ module, result, lang, blocked, busy, onRestart }: {
  module: ModuleDetail; result: Result; lang: Lang; blocked: boolean; busy: boolean; onRestart: () => void;
}) {
  const feedbackRef = useStaggerReveal<HTMLDivElement>([result]);
  return <div className="result-view">
    <div className={'result-card ' + (result.passed ? 'passed' : 'needs-review')}>
      <span className="result-icon">{result.passed ? <ShieldCheck size={34} /> : <Lightbulb size={33} />}</span>
      <span className="eyebrow"><Check size={13} />{t(lang, 'resultSaved')}</span>
      <h2 id="result-heading" tabIndex={-1}>{result.max_score === 0 ? (t(lang, 'lesson.learningPathCompleted')) : t(lang, result.passed ? 'passedTitle' : 'failedTitle')}</h2>
      <p>{t(lang, result.passed ? 'passedDescription' : 'failedDescription')}</p>
      {result.max_score > 0 && <div className="score-grid">
        <div><span>{t(lang, 'yourScore')}</span><strong>{Math.round(result.score)}<small>%</small></strong></div>
        <div><span>{t(lang, 'required')}</span><strong>{result.threshold}<small>%</small></strong></div>
        <div><span>{t(lang, 'correctAnswers')}</span><strong>{result.raw_score}<small> / {result.max_score}</small></strong></div>
      </div>}
    </div>
    {result.feedback.length > 0 && <div className="feedback-list" ref={feedbackRef}><h3>{t(lang, 'feedback')}</h3>
      {result.feedback.map((feedback, index) => <article key={feedback.id} className={'feedback-card' + (feedback.correct ? ' correct' : '')}>
        <span className="feedback-icon">{feedback.correct ? <Check size={16} /> : <Lightbulb size={16} />}</span>
        <div><span className="feedback-status">{String(index + 1).padStart(2, '0')} · {t(lang, feedback.correct ? 'correct' : 'toReview')}</span>
          <h4>{feedbackLabel(module, feedback.id)}</h4>
          <p className="expected-answer"><strong>{t(lang, 'expectedAnswer')} :</strong> {expectedLabel(module, feedback.id, feedback.expected, lang)}</p>
          <p>{feedback.explanation}</p>
        </div>
      </article>)}
    </div>}
    <div className="result-actions"><button className="button button-secondary" onClick={onRestart} disabled={blocked}>
      {busy ? <Spinner small label={t(lang, 'saving')} /> : <><RotateCcw size={16} />{t(lang, 'restart')}</>}
    </button><a className="button button-primary" href="#/">{t(lang, 'backToModules')}<ArrowRight size={16} /></a></div>
    {module.progress.completion_pct >= 100 && <p className="exercise-note"><CircleCheck size={14} />{t(lang, 'completedKept')}</p>}
  </div>;
}













type ReaderStep = Omit<PublicLearningBlock, 'question'> & {
  question: null | { id: string; type: 'mcq_single' | 'mcq_multiple' | 'true_false' | 'scenario'; text: string; choices: string[] };
};

export function learningSteps(module: ModuleDetail, lang: Lang): ReaderStep[] | null {
  if (isSlides(module)) return module.content.slides.map(slide => ({
    ...slide, kind: 'text', question: slide.question ? { ...slide.question, type: 'mcq_single' } : null,
  }));
  if ('blocks' in module.content) return module.content.blocks.map(block => ({
    ...block,
    question: block.question ? {
      ...block.question,
      choices: block.question.type === 'true_false' ? [t(lang, 'lesson.true'), t(lang, 'lesson.false')] : block.question.choices || [],
    } : null,
  }));
  return null;
}

export function stepAnswered(step: ReaderStep, answers: Answers): boolean {
  if (step.ack_id) return true;
  if (!step.question) return true;
  const value = answers[step.question.id];
  if (step.question.type === 'true_false') return typeof value === 'boolean';
  if (step.question.type === 'mcq_multiple') return Array.isArray(value) && value.length > 0;
  return typeof value === 'number';
}

export function ReadonlyBlockPreview({ block, lang, showBody = true, videoContext }: {
  block: Omit<PublicLearningBlock, 'question'>; lang: Lang; showBody?: boolean; videoContext?: VideoContext;
}) {
  const [mediaError, setMediaError] = useState(false);
  useEffect(() => setMediaError(false), [block.url]);
  return <div className="native-block">
    {showBody && block.body && <SafeText text={block.body} />}
    {block.kind === 'video' && block.url && <div className="media-card">
      <div className="media-card-header"><span className="media-badge"><Video size={15} aria-hidden="true" />{t(lang, 'lesson.video')}</span>
        <a className="media-open-link" href={block.url} target="_blank" rel="noopener noreferrer">{t(lang, 'lesson.open')}<ArrowUpRight size={14} aria-hidden="true" /></a></div>
      <div className="video-frame">
        <ResumeVideo key={`${videoContext?.moduleId}:${block.id}:${block.url}:${videoContext?.version}:${lang}`} block={block} lang={lang} context={videoContext} onError={() => setMediaError(true)} />
      </div>
      {mediaError && <p className="notice" role="status">{t(lang, 'lesson.theVideoCannotBePlayedHere')}</p>}
      {block.transcript ? <details open className="native-transcript"><summary>{t(lang, 'lesson.videoTranscript')}</summary><SafeText text={block.transcript} /></details> :
        <p className="question-hint">{t(lang, 'lesson.noTranscriptIsAvailableForThis')}</p>}
    </div>}
    {block.kind === 'pdf' && block.url && <div className="media-card">
      <div className="media-card-header"><span className="media-badge"><FileText size={15} aria-hidden="true" />PDF</span>
        <a className="media-open-link" href={block.url} target="_blank" rel="noopener noreferrer">{t(lang, 'lesson.open')}<ArrowUpRight size={14} aria-hidden="true" /></a></div>
      <object data={block.url} type="application/pdf" aria-label={block.title} className="pdf-frame">
        <p className="slide-prose">{t(lang, 'lesson.thePdfPreviewIsUnavailableOpen')}</p>
      </object>
    </div>}
    {['flashcards', 'accordion', 'tabs', 'carousel'].includes(block.kind) && <div data-learning-interaction><InteractiveBlocks block={block} lang={lang} /></div>}
  </div>;
}








