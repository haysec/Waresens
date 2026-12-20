import type { ReactNode } from 'react';
import { Check, CircleHelp, Flag, Mail, RotateCcw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ProgressBar, cx } from '../ui';

/** Module progress for the learner reader: large percentage, animated bar, "x of y steps". */
export function LearningProgressCard({ value, label, caption }: { value: number; label: string; caption?: ReactNode }) {
  const rounded = Math.round(Math.max(0, Math.min(100, value)));
  return <section className="ui-learning-progress" aria-label={label}>
    <div className="ui-learning-progress-head"><span>{label}</span><strong>{rounded}<small>%</small></strong></div>
    <ProgressBar value={rounded} label={label} tone={rounded >= 100 ? 'success' : 'primary'} size="md" animate />
    {caption && <p>{caption}</p>}
  </section>;
}

export type StepState = 'done' | 'current' | 'upcoming';
export type StepKind = 'content' | 'question' | 'email' | 'result';
const KIND_ICONS: Partial<Record<StepKind, LucideIcon>> = { question: CircleHelp, email: Mail };

/** One step of a module outline: number, check when done, or a dedicated icon (question, email,
 *  attempt). The current step is highlighted; `onSelect` makes it a button. */
export function ModuleStepItem({ index, title, state, kind = 'content', attempted, onSelect }: {
  index: number; title: ReactNode; state: StepState; kind?: StepKind; attempted?: boolean; onSelect?: () => void;
}) {
  const KindIcon = kind === 'result' ? (attempted ? RotateCcw : Flag) : KIND_ICONS[kind];
  const marker = state === 'done' && kind !== 'result' ? <Check size={13} strokeWidth={2.6} aria-hidden="true" />
    : KindIcon ? <KindIcon size={14} aria-hidden="true" /> : <span>{index + 1}</span>;
  const body = <><span className="ui-step-marker">{marker}</span><span className="ui-step-title">{title}</span></>;
  return <li className={cx('ui-step', 'is-' + state, 'is-' + kind)} aria-current={state === 'current' ? 'step' : undefined}>
    {onSelect ? <button type="button" onClick={onSelect}>{body}</button> : <span className="ui-step-static">{body}</span>}
  </li>;
}
