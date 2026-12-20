import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconTile } from './IconTile';
import { cx, type Tone } from './cx';

/** Empty / no-result / all-clear state: icon, title, short text and an optional action. */
export function EmptyState({ icon, title, description, action, tone = 'primary', compact }: {
  icon: LucideIcon; title: ReactNode; description?: ReactNode; action?: ReactNode; tone?: Tone; compact?: boolean;
}) {
  return <div className={cx('ui-empty', compact && 'ui-empty-compact')}>
    <IconTile icon={icon} tone={tone} size="lg" />
    <h3>{title}</h3>{description && <p>{description}</p>}{action}
  </div>;
}
