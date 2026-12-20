import type { LucideIcon } from 'lucide-react';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { ButtonLink, IconTile, Menu, cx, type MenuItem, type Tone } from '../ui';

/** One notification in a list: type icon, title, short detail, date, read/unread state, CTA and menu.
 * Unread rows get a light blue background, a dot and a stronger title. */
export function NotificationRow({ icon, tone, title, detail, meta, date, unread, href, cta, menu, menuLabel, unreadLabel }: {
  icon: LucideIcon; tone: Tone; title: ReactNode; detail?: ReactNode; meta?: ReactNode; date: ReactNode; unread: boolean;
  href?: string; cta?: string; menu?: MenuItem[]; menuLabel?: string; unreadLabel: string;
}) {
  return <li className={cx('ui-notification', unread && 'is-unread')} data-reveal>
    <IconTile icon={icon} tone={tone} size="sm" />
    <div className="ui-notification-body">
      <div className="ui-notification-head">
        <strong>{title}</strong>
        {unread && <span className="ui-notification-dot" role="img" aria-label={unreadLabel} />}
        <span className="ui-notification-date">{date}</span>
      </div>
      {detail && <p className="ui-notification-detail">{detail}</p>}
      {meta && <p className="ui-notification-meta">{meta}</p>}
      {href && cta && <ButtonLink size="sm" variant="ghost" iconRight={ArrowRight} href={href} className="ui-notification-cta">{cta}</ButtonLink>}
    </div>
    {menu && menu.length > 0 && <Menu label={menuLabel || ''} items={menu} />}
  </li>;
}
