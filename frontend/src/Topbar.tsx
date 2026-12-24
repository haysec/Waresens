import { Bell, Menu as MenuIcon, ShieldCheck } from 'lucide-react';
import type { Appearance, Lang, User } from './types';
import { adminViewOf, navEntry } from './Sidebar';
import { Logo } from './ui';
import { Breadcrumb, IconButton, type Crumb } from './components/ui';
import { LanguageSwitcher, ThemeToggle, UserMenu, roleName } from './components/shared';
import './topbar.css';
import { t, type TextKey } from './i18n';

/** Home of each role's space: the first breadcrumb level links back to it. */
export function roleHome(role: User['role']) {
  return role === 'superadmin' ? 'superadmin/dashboard' : role === 'admin' ? 'admin/dashboard' : role === 'manager' ? 'manager/dashboard' : 'courses';
}

// Detail pages one level below a navigation entry: the entry becomes a link, the detail is current.
const DETAILS: [RegExp, TextKey][] = [
  [/^superadmin\/courses\/\d+$/, 'topbar.courseEditor'],
  [/^courses\/\d+$/, 'topbar.course'],
  [/^profile\/preferences$/, 'topbar.preferences'],
];

/** Breadcrumb levels for a route: role space › section (› detail). Every level but the last links. */
export function topbarCrumbs(route: string, role: User['role'], roleLabel: string, lang: Lang): Crumb[] {
  // An admin's own training is its own space: "Apprendre › Mes formations", not "Administration › …".
  const crumbs: Crumb[] = role === 'admin' && adminViewOf(route, null) === 'learn'
    ? [{ label: t(lang, 'sidebar.learn'), href: '#/courses' }] : [{ label: roleLabel, href: '#/' + roleHome(role) }];
  if (/^modules\/\d+$/.test(route)) return [...crumbs, { label: t(lang, 'topbar.myCourses'), href: '#/courses' }, { label: t(lang, 'topbar.module') }];
  const entry = navEntry(route, lang);
  if (!entry) return [...crumbs, { label: t(lang, 'topbar.training') }];
  const detail = DETAILS.find(([pattern]) => pattern.test(route));
  if (detail) return [...crumbs, { label: entry.label, href: '#/' + entry.path }, { label: t(lang, detail[1]) }];
  // The role home itself: "Administration › Vue d'ensemble" keeps the space as a link to the same page.
  return [...crumbs, { label: entry.label }];
}

/** The single global topbar, for every role: breadcrumb on the left, preferences and account on the right. */
export function Topbar({ lang, user, route, roleLabel, unreadCount, appearance, onAppearance, onLanguage, onLogout, onOpenMenu, menuOpen, busy }: {
  lang: Lang; user: User; route: string; roleLabel: string; unreadCount: number; appearance: Appearance;
  onAppearance: (appearance: Appearance) => void; onLanguage: (lang: Lang) => void; onLogout: () => void;
  onOpenMenu: () => void; menuOpen: boolean; busy: { appearance: boolean; language: boolean; logout: boolean; offline: boolean };
}) {
  const locked = busy.logout || busy.offline;
  return <header className="topbar app-topbar">
    <IconButton icon={MenuIcon} label={t(lang, 'topbar.openMenu')} aria-expanded={menuOpen} className="mobile-menu-toggle" onClick={onOpenMenu} />
    <div className="mobile-brand"><Logo /></div>
    <Breadcrumb items={topbarCrumbs(route, user.role, roleLabel, lang)} label={t(lang, 'topbar.breadcrumb')} icon={ShieldCheck} />
    <div className="topbar-actions">
      <ThemeToggle appearance={appearance} lang={lang} onChange={onAppearance} disabled={busy.appearance || locked} />
      <LanguageSwitcher lang={lang} onChange={onLanguage} disabled={busy.language || locked} />
      <a className="ui-icon-button ui-icon-button-md topbar-bell" href="#/notifications"
        aria-label={unreadCount > 0 ? t(lang, 'topbar.notificationsUnread', { unreadCount }) : t(lang, 'topbar.notifications')}>
        <Bell size={18} aria-hidden="true" />{unreadCount > 0 && <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </a>
      <span className="topbar-divider" aria-hidden="true" />
      <UserMenu name={user.name} email={user.email} seed={user.id} role={roleName(user.role, lang)} lang={lang}
        onProfile={() => { location.hash = '#/profile'; }} onPreferences={() => { location.hash = '#/profile/preferences'; }}
        onLogout={onLogout} logoutDisabled={busy.logout || busy.language || busy.offline} />
    </div>
  </header>;
}
