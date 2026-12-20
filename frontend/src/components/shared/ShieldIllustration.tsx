import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { cx } from '../ui';

/** Waresens brand illustration: blue→cyan shield on a dotted panel, with floating status chips.
 * Used by the sign-in page and the learner home; decorative only (aria-hidden). */
export function ShieldIllustration({ chips = [], className }: { chips?: { icon: LucideIcon; label: string; tone?: 'primary' | 'cyan' }[]; className?: string }) {
  const gradient = useId();
  return <div className={cx('ui-shield-art', className)} aria-hidden="true">
    <div className="ui-shield-panel">
      <svg className="ui-shield" viewBox="0 0 92 106" fill="none">
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="92" y2="106" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: 'var(--color-primary-solid)' }} /><stop offset="1" style={{ stopColor: 'var(--color-brand-cyan)' }} /></linearGradient></defs>
        <path d="M46 3 86 17v32c0 26-17 45-40 54C23 94 6 75 6 49V17L46 3Z" fill={`url(#${gradient})`} />
        <path d="M46 12 78 23v26c0 21-13 36-32 44" stroke="currentColor" strokeOpacity=".28" strokeWidth="2" strokeLinecap="round" />
        <path d="m31 53 10 10 21-22" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="ui-shield-lines"><span /><span /><span /></div>
    </div>
    {chips.map((chip, index) => <span key={chip.label} className={cx('ui-shield-chip', 'ui-shield-chip-' + index, chip.tone === 'cyan' && 'is-cyan')}>
      <i><chip.icon size={15} strokeWidth={2} /></i>{chip.label}</span>)}
  </div>;
}
