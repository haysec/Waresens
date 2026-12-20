import { Check, Circle } from 'lucide-react';
import { ProgressBar } from './ProgressBar';
import { cx, type Tone } from './cx';

export type PasswordRule = { label: string; met: boolean; optional?: boolean };

/** Rough strength estimate (length + character variety). Advisory only: the server enforces the rules. */
export function passwordStrength(value: string) {
  if (!value) return 0;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(pattern => pattern.test(value)).length;
  return Math.min(4, (value.length >= 12 ? 1 : 0) + (value.length >= 16 ? 1 : 0) + Math.max(0, variety - 1));
}

/** Live password feedback: a strength meter and a checklist of rules (met rules turn green).
 * No red here: a weak password is a warning, not an error. */
export function PasswordStrength({ value, rules, labels }: { value: string; rules: PasswordRule[]; labels: [weak: string, fair: string, good: string, strong: string]; }) {
  const score = passwordStrength(value);
  const tone: Tone = score >= 4 ? 'success' : score >= 3 ? 'primary' : 'warning';
  const label = score >= 4 ? labels[3] : score >= 3 ? labels[2] : score >= 2 ? labels[1] : labels[0];
  return <div className="ui-password-strength">
    {value && <div className="ui-password-meter"><ProgressBar size="md" value={(score / 4) * 100} tone={tone} label={label} /><span className={'ui-tone-' + tone}>{label}</span></div>}
    <ul>{rules.map(rule => <li key={rule.label} className={cx(rule.met && 'is-met', rule.optional && 'is-optional')}>
      {rule.met ? <Check size={14} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}<span>{rule.label}</span>
      <span className="sr-only">{rule.met ? ' ✓' : ''}</span></li>)}</ul>
  </div>;
}
