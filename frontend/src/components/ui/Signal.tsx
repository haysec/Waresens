import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { IconTile } from './IconTile';
import { cx, type Tone } from './cx';

/** Alert / recommendation item: icon, title, description and an optional link.
 * `variant="card"` is a standalone card with a colored left edge; `"row"` is a list row. */
export function Signal({ icon, tone = 'primary', title, description, href, action, variant = 'card' }: {
  icon: LucideIcon; tone?: Tone; title: ReactNode; description?: ReactNode; href?: string; action?: ReactNode; variant?: 'card' | 'row';
}) {
  return <div className={cx('ui-signal', 'ui-signal-' + variant, 'ui-tone-' + tone)}>
    <IconTile icon={icon} tone={tone} size="sm" />
    <div className="ui-signal-copy"><strong>{title}</strong>{description && <span>{description}</span>}</div>
    {href && action && <a className="ui-link" href={href}>{action}<ArrowRight size={14} aria-hidden="true" /></a>}
  </div>;
}

/** Inline arrow link (e.g. "Voir →"). */
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="ui-link" href={href}>{children}<ArrowRight size={14} aria-hidden="true" /></a>;
}
