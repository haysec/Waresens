import type { HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { IconTile } from './IconTile';
import { cx } from './cx';

/** Surface container. `interactive` adds the light hover lift; `tone="primary"` is the soft blue
 * call-to-action surface. */
export function Card({ as: Tag = 'section', padding = 'lg', interactive, tone = 'default', className, children, ...rest }: {
  as?: 'section' | 'article' | 'div' | 'aside'; padding?: 'none' | 'md' | 'lg'; interactive?: boolean; tone?: 'default' | 'primary';
} & HTMLAttributes<HTMLElement>) {
  return <Tag className={cx('ui-card', 'ui-card-pad-' + padding, interactive && 'ui-card-interactive', tone === 'primary' && 'ui-card-primary', className)} {...rest}>{children}</Tag>;
}

/** Title row of a card: optional icon, heading + description on the left, actions on the right. */
export function CardHeader({ title, description, actions, id, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; id?: string; icon?: LucideIcon }) {
  return <div className="ui-card-header">
    {icon && <IconTile icon={icon} />}
    <div className="ui-card-header-text"><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>
    {actions && <div className="ui-card-header-actions">{actions}</div>}
  </div>;
}

/** Action bar at the bottom of a card (e.g. "Annuler les modifications" / "Enregistrer"). `status` sits on the left. */
export function CardFooter({ children, status }: { children: ReactNode; status?: ReactNode }) {
  return <div className="ui-card-footer">{status && <span className="ui-card-footer-status">{status}</span>}<div className="ui-card-footer-actions">{children}</div></div>;
}
