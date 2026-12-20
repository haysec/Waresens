import { cloneElement, forwardRef, isValidElement, useId, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cx } from './cx';

/** Label + control + helper text. The label is tied to the control by id and the helper/error text by
 * aria-describedby, so the accessible name is just the label. */
export function Field({ label, hint, optional, error, children, className }: {
  label: ReactNode; hint?: ReactNode; optional?: string; error?: ReactNode; children: ReactNode; className?: string;
}) {
  const fallbackId = useId(), hintId = useId();
  const note = error || hint;
  let control = children, controlId = fallbackId;
  if (isValidElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>(children)) {
    controlId = children.props.id || fallbackId;
    control = cloneElement(children, { id: controlId, ...(note ? { 'aria-describedby': hintId } : {}), ...(error ? { 'aria-invalid': true } : {}) });
  }
  return <div className={cx('ui-field', className)}>
    <label className="ui-label" htmlFor={controlId}>{label}{optional && <em>{optional}</em>}</label>
    {control}
    {note && <small id={hintId} className={cx('ui-hint', !!error && 'ui-hint-error')}>{note}</small>}
  </div>;
}

/** Group of fields under a small uppercase title, separated from the previous section. */
export function FormSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className="ui-form-section" aria-labelledby={id}><h3 id={id}>{title}</h3>{children}</section>;
}

/** Text, email, date… input. `size="sm"` is the compact toolbar variant (e.g. date filters). */
export const Input = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: 'sm' | 'md' }>(function Input({ className, size = 'md', ...rest }, ref) {
  return <input ref={ref} className={cx('ui-control ui-input', size === 'sm' && 'ui-input-sm', className)} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }>(function TextArea({ className, mono, ...rest }, ref) {
  return <textarea ref={ref} className={cx('ui-control ui-input ui-textarea', mono && 'ui-textarea-mono', className)} {...rest} />;
});

type Option = { value: string | number; label: ReactNode };
/** Styled native select. Pass `options`, or <option> children for custom cases. `size="sm"` is the
 * compact toolbar variant. */
export const Select = forwardRef<HTMLSelectElement, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { options?: Option[]; size?: 'sm' | 'md' }>(function Select(
  { className, options, size = 'md', children, ...rest }, ref) {
  return <select ref={ref} className={cx('ui-control ui-input ui-select', size === 'sm' && 'ui-input-sm', className)} {...rest}>
    {options ? options.map(option => <option key={option.value} value={option.value}>{option.label}</option>) : children}
  </select>;
});

/** Password input with a show/hide toggle. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { showLabel: string; hideLabel: string }>(function PasswordInput(
  { showLabel, hideLabel, className, ...rest }, ref) {
  const [visible, setVisible] = useState(false);
  return <span className="ui-password">
    <input ref={ref} type={visible ? 'text' : 'password'} className={cx('ui-control ui-input', className)} {...rest} />
    <button type="button" className="ui-icon-button ui-icon-button-sm" onClick={() => setVisible(v => !v)} aria-label={visible ? hideLabel : showLabel}>
      {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
    </button>
  </span>;
});

/** On/off switch backed by a checkbox (role="switch"). */
export function Switch({ checked, onChange, label, description, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean;
}) {
  return <label className="ui-switch">
    <input className="ui-control" type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    <span className="ui-switch-track" aria-hidden="true" />
    <span className="ui-switch-text"><strong>{label}</strong>{description && <small>{description}</small>}</span>
  </label>;
}

/** Single choice shown as selectable cards (radio group), e.g. the role picker. */
export function ChoiceCards<T extends string>({ name, value, onChange, options, label, columns = 3 }: {
  name: string; value: T; onChange: (value: T) => void; label: string; columns?: 1 | 2 | 3;
  options: { value: T; title: ReactNode; description?: ReactNode }[];
}) {
  return <div className={cx('ui-choice-cards', 'ui-cols-' + columns)} role="radiogroup" aria-label={label}>
    {options.map(option => <label key={option.value} className={cx('ui-choice-card', value === option.value && 'is-selected')}>
      <input className="ui-control" type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
      <strong>{option.title}</strong>{option.description && <small>{option.description}</small>}
    </label>)}
  </div>;
}

/** Checkbox styled as a selectable row (multi-select lists such as supervised teams). */
export function CheckCard({ checked, onChange, disabled, children, description, aside }: {
  checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; children: ReactNode; description?: ReactNode; aside?: ReactNode;
}) {
  return <label className={cx('ui-check-card', checked && 'is-checked', description != null && 'has-description')}>
    <input className="ui-control" type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    <span className="ui-check-card-label">{children}{description != null && <small>{description}</small>}</span>{aside}
  </label>;
}

/** Plain checkbox with an inline label. */
export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="ui-checkbox"><input className="ui-control" type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{children}</label>;
}
