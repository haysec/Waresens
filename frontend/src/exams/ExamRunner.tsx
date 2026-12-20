import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleCheck, CircleX, Clock3, Lightbulb, Send, X } from 'lucide-react';
import type { Lang } from '../types';
import type { ExamAnswer, ExamCorrection, ExamQuestion, ExamTopic } from '../platform-api';
import { useEnterAnimation } from '../animations';
import { Badge, Button, Card, IconTile, ProgressBar, StatusBadge, cx } from '../components/ui';
import { t } from '../i18n';
import './exams.css';

const LETTERS = 'ABCDEFGHIJ';
const answered = (value: ExamAnswer | null | undefined) => value != null && !(Array.isArray(value) && !value.length);

/** Countdown to a server deadline; calls `onExpire` once when it reaches zero. */
function Countdown({ seconds, lang, onExpire }: { seconds: number; lang: Lang; onExpire: () => void }) {
  const [left, setLeft] = useState(seconds), fired = useRef(false);
  useEffect(() => { setLeft(seconds); }, [seconds]);
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(value => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { if (left === 0 && !fired.current) { fired.current = true; onExpire(); } }, [left, onExpire]);
  const minutes = Math.floor(left / 60), rest = String(left % 60).padStart(2, '0');
  return <span className={cx('ex-timer', left <= 60 && 'is-urgent')} role="timer" aria-label={t(lang, 'exams.timeLeft')}><Clock3 size={15} aria-hidden="true" />{minutes}:{rest}</span>;
}

/** The exam itself: one question per screen, free navigation between questions, a map of the questions, and a
 *  confirmation before submitting. No correction is shown while the exam is running. */
export function ExamRunner({ questions, answers, lang, busy, remainingSeconds, onAnswer, onSubmit, onExpire }: {
  questions: ExamQuestion[]; answers: Record<string, ExamAnswer>; lang: Lang; busy: boolean; remainingSeconds?: number | null;
  onAnswer: (questionId: number, value: ExamAnswer | null) => void; onSubmit: () => void; onExpire?: () => void;
}) {
  const [index, setIndex] = useState(0), [confirming, setConfirming] = useState(false);
  const question = questions[index], value = answers[String(question.id)];
  const done = questions.filter(q => answered(answers[String(q.id)])).length;
  const ref = useEnterAnimation<HTMLDivElement>(true, 'rise');
  function pick(choice: number) {
    if (question.type === 'mcq_multiple') {
      const current = Array.isArray(value) ? value : [];
      const next = current.includes(choice) ? current.filter(item => item !== choice) : [...current, choice].sort((a, b) => a - b);
      onAnswer(question.id, next.length ? next : null);
    } else onAnswer(question.id, choice);
  }
  const options: { key: string; label: string; selected: boolean; onSelect: () => void }[] = question.type === 'true_false'
    ? [true, false].map(option => ({ key: String(option), label: t(lang, option ? 'exams.true' : 'exams.false'), selected: value === option, onSelect: () => onAnswer(question.id, option) }))
    : (question.choices || []).map((choice, choiceIndex) => ({ key: String(choiceIndex), label: choice,
        selected: question.type === 'mcq_multiple' ? Array.isArray(value) && value.includes(choiceIndex) : value === choiceIndex, onSelect: () => pick(choiceIndex) }));

  return <div className="ex-runner">
    <div className="ex-runner-bar">
      <span className="ex-runner-count">{t(lang, 'exams.questionOf', { index: index + 1, total: questions.length })}</span>
      <ProgressBar size="md" value={done / questions.length * 100} label={t(lang, 'exams.answeredCount', { count: done, total: questions.length })} />
      <span className="ui-hint">{t(lang, 'exams.answeredCount', { count: done, total: questions.length })}</span>
      {remainingSeconds != null && onExpire && <Countdown seconds={remainingSeconds} lang={lang} onExpire={onExpire} />}
    </div>
    <Card padding="lg" className="ex-question" key={question.id}>
      <div ref={ref}>
        <p className="ui-eyebrow">{t(lang, question.type === 'mcq_multiple' ? 'exams.severalAnswers' : question.type === 'true_false' ? 'exams.trueOrFalse' : 'exams.oneAnswer')}</p>
        <h2>{question.text}</h2>
        <ol className={cx('ex-options', question.type === 'true_false' && 'is-binary')} role={question.type === 'mcq_multiple' ? 'group' : 'radiogroup'} aria-label={question.text}>
          {options.map((option, optionIndex) => <li key={option.key}>
            <button type="button" className={cx('sim-choice', option.selected && 'is-chosen')} aria-pressed={option.selected} disabled={busy} onClick={option.onSelect}>
              <span className="sim-choice-key" aria-hidden="true">{question.type === 'true_false' ? (optionIndex ? 'F' : 'V') : LETTERS[optionIndex]}</span><span>{option.label}</span>
            </button></li>)}
        </ol>
      </div>
    </Card>
    <nav className="ex-map" aria-label={t(lang, 'exams.questions')}>{questions.map((item, itemIndex) =>
      <button key={item.id} type="button" className={cx('ex-map-dot', itemIndex === index && 'is-current', answered(answers[String(item.id)]) && 'is-answered')}
        aria-current={itemIndex === index ? 'step' : undefined} aria-label={t(lang, 'exams.goToQuestion', { index: itemIndex + 1 })} onClick={() => setIndex(itemIndex)}>{itemIndex + 1}</button>)}
    </nav>
    <div className="ex-runner-actions">
      <Button icon={ArrowLeft} disabled={index === 0} onClick={() => setIndex(index - 1)}>{t(lang, 'exams.previous')}</Button>
      {index < questions.length - 1 ? <Button variant="primary" iconRight={ArrowRight} onClick={() => setIndex(index + 1)}>{t(lang, 'exams.next')}</Button>
        : <Button variant="primary" icon={Send} loading={busy} onClick={() => setConfirming(true)}>{t(lang, 'exams.submit')}</Button>}
    </div>
    {confirming && <Card padding="md" className="ex-confirm" role="alertdialog" aria-labelledby="ex-confirm-title">
      <h3 id="ex-confirm-title">{t(lang, 'exams.confirmTitle')}</h3>
      <p>{done < questions.length ? t(lang, 'exams.unansweredWarning', { count: questions.length - done }) : t(lang, 'exams.allAnswered')}</p>
      <div className="ex-runner-actions"><Button onClick={() => setConfirming(false)}>{t(lang, 'exams.keepWorking')}</Button>
        <Button variant="primary" icon={Send} loading={busy} onClick={() => { setConfirming(false); onSubmit(); }}>{t(lang, 'exams.submitNow')}</Button></div>
    </Card>}
  </div>;
}

const show = (question: ExamQuestion, value: ExamAnswer | null, lang: Lang) => value == null ? t(lang, 'exams.noAnswer')
  : typeof value === 'boolean' ? t(lang, value ? 'exams.true' : 'exams.false')
  : (Array.isArray(value) ? value : [value]).map(index => question.choices?.[index] ?? '?').join(' · ');

/** Result of an attempt: score against the minimum, topics to review, and the corrections when they may be shown. */
export function ExamResultView({ score, passed, threshold, topics, corrections, lang, actions }: {
  score: number; passed: boolean; threshold: number; topics: ExamTopic[]; corrections: ExamCorrection[] | null; lang: Lang; actions?: React.ReactNode;
}) {
  const ref = useEnterAnimation<HTMLDivElement>(true, 'rise');
  return <div ref={ref}><Card padding="lg" className="ex-result">
    <header className="sim-debrief-head">
      <IconTile icon={passed ? CircleCheck : CircleX} tone={passed ? 'success' : 'danger'} size="lg" />
      <div><p className="ui-eyebrow">{t(lang, 'exams.result')}</p><h2>{t(lang, passed ? 'exams.passedTitle' : 'exams.failedTitle')}</h2></div>
      <StatusBadge tone={passed ? 'success' : 'danger'}>{t(lang, passed ? 'exams.passed' : 'exams.failed')}</StatusBadge>
    </header>
    <div className="sim-score">
      <div><span>{t(lang, 'exams.score')}</span><strong>{Math.round(score)}<small>%</small></strong></div>
      <ProgressBar value={score} label={t(lang, 'exams.score')} tone={passed ? 'success' : 'danger'} size="md" animate />
      <p>{t(lang, 'requiredScore', { score: threshold })}</p>
    </div>
    {topics.length > 0 && <section className="ex-topics" aria-labelledby="ex-topics-title">
      <h3 id="ex-topics-title"><Lightbulb size={16} aria-hidden="true" />{t(lang, 'exams.toReview')}</h3>
      <ul>{topics.map((topic, index) => <li key={index}><strong>{topic.module_title || topic.course_title}</strong>
        {topic.module_title && topic.course_title && <small>{topic.course_title}</small>}
        <Badge tone="warning">{t(lang, 'exams.missed', { count: topic.missed })}</Badge></li>)}</ul>
    </section>}
    {corrections ? <section className="sim-review" aria-labelledby="ex-corrections-title">
      <h3 id="ex-corrections-title">{t(lang, 'exams.corrections')}</h3>
      <ol>{corrections.map((item, index) => <li key={item.id} className={'sim-review-item ui-tone-' + (item.correct ? 'success' : 'danger')}>
        <span className="sim-review-marker">{item.correct ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}</span>
        <div><small className="ui-hint">{t(lang, 'exams.questionNumber', { index: index + 1 })}</small><strong>{item.text}</strong>
          <p>{t(lang, 'exams.yourAnswer')} {show(item, item.answer, lang)}</p>
          {!item.correct && <p className="sim-best">{t(lang, 'exams.expected')} <strong>{show(item, item.expected, lang)}</strong></p>}
          {item.explanation && <p>{item.explanation}</p>}</div>
      </li>)}</ol>
    </section> : !passed && <p className="ui-info-note"><Lightbulb size={16} aria-hidden="true" /><span>{t(lang, 'exams.correctionsLater')}</span></p>}
    {actions && <div className="sim-debrief-actions">{actions}</div>}
  </Card></div>;
}
