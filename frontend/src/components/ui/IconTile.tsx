import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx, type Tone } from './cx';

/** Tinted square holding an icon (KPI cards, signals, modal headers, empty states, CTAs). */
export function IconTile({ icon: Icon, tone = 'primary', size = 'md', variant = 'soft', children }: {
  icon?: LucideIcon; tone?: Tone; size?: 'sm' | 'md' | 'lg'; variant?: 'soft' | 'raised'; children?: ReactNode;
}) {
  const px = size === 'sm' ? 16 : size === 'lg' ? 22 : 18;
  return <span className={cx('ui-icon-tile', 'ui-icon-tile-' + size, 'ui-icon-tile-' + variant, 'ui-tone-' + tone)} aria-hidden="true">{Icon ? <Icon size={px} strokeWidth={1.9} /> : children}</span>;
}
