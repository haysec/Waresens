import type { LucideIcon } from 'lucide-react';
import { Lock } from 'lucide-react';
import type { Lang } from '../../types';
import { useEnterAnimation } from '../../animations';
import { ProgressBar, StatusBadge, cx, type Tone } from '../ui';
import { t } from '../../i18n';

/** Gamified achievement: icon, title, goal, progress towards it and locked/unlocked state.
 * Locked badges stay readable (neutral tone, progress visible); unlocked ones get colour and a small pop. */
export function AchievementBadge({ icon: Icon, title, goal, current, target, unit = '', tone = 'primary', lang }: {
  icon: LucideIcon; title: string; goal: string; current: number; target: number; unit?: string; tone?: Tone; lang: Lang;
}) {
  const earned = current >= target;
  const pop = useEnterAnimation<HTMLSpanElement>(earned, 'pop');
  const shown = Math.min(current, target);
  return <article className={cx('ui-card ui-achievement', earned ? 'is-earned ui-tone-' + tone : 'is-locked ui-tone-slate')} data-reveal aria-label={title}>
    <span className="ui-achievement-icon" ref={pop} aria-hidden="true"><Icon size={24} strokeWidth={1.9} />{!earned && <i><Lock size={11} strokeWidth={2.4} /></i>}</span>
    <div className="ui-achievement-copy"><h3>{title}</h3><p>{goal}</p></div>
    <div className="ui-achievement-progress">
      <div><span>{Math.round(shown)}{unit} / {target}{unit}</span>{earned ? <StatusBadge tone="success">{t(lang, 'shared.unlocked')}</StatusBadge> : <span className="ui-achievement-lock">{t(lang, 'shared.locked')}</span>}</div>
      <ProgressBar size="md" animate value={(shown / target) * 100} tone={earned ? 'success' : 'primary'} label={title} />
    </div>
  </article>;
}
