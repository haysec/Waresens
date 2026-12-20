import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx, type Tone } from './cx';

/** Pill label. `dot` adds a status dot, `variant="chip"` gives the squarer outlined chip used for
 * tags such as teams, and `dashed` marks an indirect relation (e.g. a supervised team). */
export function Badge({ tone = 'neutral', variant = 'pill', dot, dashed, icon: Icon, title, className, children }: {
  tone?: Tone; variant?: 'pill' | 'chip'; dot?: boolean; dashed?: boolean; icon?: LucideIcon; title?: string; className?: string; children: ReactNode;
}) {
  return <span className={cx('ui-badge', 'ui-badge-' + variant, 'ui-tone-' + tone, dashed && 'ui-badge-dashed', className)} title={title}>
    {dot && <i className="ui-badge-dot" aria-hidden="true" />}{Icon && <Icon size={12} aria-hidden="true" />}{children}
  </span>;
}

/** Semantic status (Actif, En retard, Publié…): a pill with a dot. Green only means success. */
export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <Badge tone={tone} dot>{children}</Badge>;
}
