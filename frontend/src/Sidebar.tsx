import { useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { Award, Bell, BookOpen, Fish, Lightbulb, Megaphone, Building2, CircleHelp, ClipboardList, Crosshair, FileQuestion, KeyRound, LayoutDashboard, Mail, Network, ScrollText, Settings, UserRound, UsersRound, X } from 'lucide-react';
import type { Lang, User } from './types';
import { t, type TextKey } from './i18n';
import { Logo } from './ui';
import { Segmented } from './components/ui';
import { prefersReducedMotion } from './animations';
import './sidebar.css';

type NavLink = readonly [path: string, label: TextKey, icon: typeof BookOpen];
type Brand = { company_name: string; logo_url: string | null; logo_url_dark: string | null; simulations_enabled?: boolean; can_author_courses?: boolean };

// Route lists and role conditions are unchanged from the previous sidebar; only presentation moved here.
const adminLinks: readonly NavLink[] = [['admin/dashboard', 'nav.adminDashboard', LayoutDashboard], ['admin/users', 'nav.adminUsers', UsersRound], ['admin/teams', 'nav.adminTeams', Network], ['admin/assignments', 'nav.adminAssignments', ClipboardList], ['admin/studio', 'nav.adminStudio', BookOpen], ['admin/capsules', 'nav.capsules', Megaphone], ['admin/phishing', 'nav.phishing', Fish], ['admin/logs', 'nav.adminLogs', ScrollText], ['admin/settings', 'nav.adminSettings', Settings]];
const superadminLinks: readonly NavLink[] = [['superadmin/dashboard', 'nav.superadminDashboard', LayoutDashboard], ['superadmin/organizations', 'nav.superadminOrganizations', Building2], ['superadmin/courses', 'nav.superadminCourses', BookOpen], ['superadmin/capsules', 'nav.capsules', Megaphone], ['superadmin/phishing', 'nav.phishing', Fish], ['superadmin/logs', 'nav.superadminLogs', ScrollText], ['superadmin/outbox', 'nav.superadminOutbox', Mail], ['superadmin/superadmins', 'nav.superadminSuperadmins', KeyRound], ['superadmin/settings', 'nav.superadminSettings', Settings]];
const managerLinks: readonly NavLink[] = [['manager/dashboard', 'nav.managerDashboard', LayoutDashboard], ['manager/members', 'nav.managerMembers', UsersRound]];
const learnerLinks: readonly NavLink[] = [['courses', 'nav.courses', BookOpen], ['simulations', 'nav.simulations', Crosshair], ['exams', 'nav.exams', FileQuestion], ['history', 'nav.history', Award], ['tips', 'nav.tips', Lightbulb], ['notifications', 'nav.notifications', Bell], ['profile', 'nav.profile', UserRound]];
/** Navigation entry matching `route` (path and label, used by the topbar breadcrumb), or null. */
export function navEntry(route: string, lang: Lang) {
  const link = [...superadminLinks, ...adminLinks, ...managerLinks, ...learnerLinks]
    .find(([path]) => route === path || route.startsWith(path + '/'));
  return link ? { path: link[0], label: t(lang, link[1]) } : null;
}
/** Label of the navigation entry matching `route`, or null. */
export function navLabel(route: string, lang: Lang) {
  return navEntry(route, lang)?.label ?? null;
}
type AdminView = 'manage' | 'learn';
const VIEW_KEY = 'waresens.adminView.';
/** Which of an admin's two views a route belongs to: the learner pages (and an open course) are "learn". */
export function adminViewOf(route: string, moduleId: number | null): AdminView {
  return moduleId !== null || /^modules\/\d+$/.test(route) || learnerLinks.some(([path]) => route === path || route.startsWith(path + '/')) ? 'learn' : 'manage';
}
// Names that only mean "nothing customized yet" — the product name is shown instead.
const DEFAULT_ORG_NAMES = ['Waresens', 'Sensyware', 'HayAware'];

function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || 'W';
}

export function Sidebar({ lang, user, route, moduleId, brand, brandLogo, unreadCount, roleLabel, onClose, onHelp }: {
  lang: Lang; user: User; route: string; moduleId: number | null; brand: Brand | null; brandLogo: string | null | false;
  unreadCount: number; roleLabel: string; onClose: () => void; onHelp: () => void;
}) {
  const admin = user.role === 'admin', manager = user.role === 'manager' || admin, superadmin = user.role === 'superadmin';
  // An admin has two views, so the sidebar only lists one of them at a time: administration ("Piloter") or
  // their own training ("Apprendre"). The view follows the current page; the switch opens the other one.
  const view = adminViewOf(route, moduleId);
  useEffect(() => {
    if (admin) try { sessionStorage.setItem(VIEW_KEY + view, route); } catch { /* storage disabled */ }
  }, [admin, view, route]);
  function switchView(next: AdminView) {
    if (next === view) return;
    let last: string | null = null;
    try { last = sessionStorage.getItem(VIEW_KEY + next); } catch { /* storage disabled */ }
    window.location.hash = '#/' + (last || (next === 'learn' ? 'courses' : 'admin/dashboard'));
  }
  const allGroups: { id: string; label: string; links: readonly NavLink[] }[] = [
    ...(superadmin ? [{ id: 'platform', label: t(lang, 'sidebar.platform'), links: superadminLinks }] : []),
    // The Studio is hidden for an admin of the catalog's own organization (only the superadmin edits the catalog).
    ...(admin ? [{ id: 'manage', label: t(lang, 'sidebar.manage'), links: brand?.can_author_courses === false ? adminLinks.filter(([path]) => path !== 'admin/studio') : adminLinks }] : []),
    ...(manager && !admin ? [{ id: 'team', label: t(lang, 'sidebar.myTeam'), links: managerLinks }] : []),
    // An organisation can opt out of the simulations: its members then do not see the entry.
    ...(!superadmin ? [{ id: 'learn', label: t(lang, 'sidebar.learn'), links: brand?.simulations_enabled === false ? learnerLinks.filter(([path]) => path !== 'simulations') : learnerLinks }] : []),
  ];
  const groups = admin ? allGroups.filter(group => group.id === view) : allGroups;
  // A sub-page (a team's collaborators, a course in the studio…) keeps its section highlighted.
  const isActive = (path: string) => route === path || route.startsWith(path + '/')
    || path === 'courses' && moduleId !== null;
  const activePath = groups.flatMap(group => group.links).find(([path]) => isActive(path))?.[0] ?? null;

  const orgName = superadmin || !brand || DEFAULT_ORG_NAMES.includes(brand.company_name) ? 'Waresens' : brand.company_name;

  const rootRef = useRef<HTMLElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const placed = useRef(false);

  // One shared highlight that glides to the active item instead of each item flashing its own background.
  useLayoutEffect(() => {
    const nav = navRef.current, pill = pillRef.current;
    if (!nav || !pill) return;
    const place = (animate: boolean) => {
      const item = activePath ? nav.querySelector<HTMLElement>(`[data-path="${activePath}"]`) : null;
      if (!item) { gsap.set(pill, { opacity: 0 }); placed.current = false; return; }
      // Rect-based, not offsetTop: a transformed ancestor would otherwise become the offset parent.
      const top = item.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
      const target = { y: top, height: item.offsetHeight, opacity: 1 };
      if (animate && placed.current && !prefersReducedMotion()) gsap.to(pill, { ...target, duration: 0.22, ease: 'power2.out' });
      else gsap.set(pill, target);
      placed.current = true;
    };
    place(true);
    if (typeof ResizeObserver === 'undefined') return;  // jsdom; every supported browser has it
    const observer = new ResizeObserver(() => place(false));
    observer.observe(nav);
    return () => observer.disconnect();
  }, [activePath, lang, groups.length, view]);

  useGSAP(() => {
    if (prefersReducedMotion()) return;
    gsap.from('.sb-group', { opacity: 0, duration: 0.25, ease: 'power1.out', stagger: 0.05, clearProps: 'opacity' });
  }, { scope: rootRef });

  function nudge(event: React.MouseEvent<HTMLElement>, x: number) {
    if (prefersReducedMotion()) return;
    gsap.to(event.currentTarget.querySelectorAll('.sb-icon, .sb-text'), { x, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });
  }

  return <aside className="sidebar sb" ref={rootRef} aria-label={t(lang, 'sidebar.sidebar')}>
    <div className="sb-head">
      <Logo />
      <button className="sb-close" onClick={onClose} aria-label={t(lang, 'close')}><X size={18} strokeWidth={1.75} /></button>
    </div>

    <div className="sb-workspace">
      <span className="sb-avatar" aria-hidden="true">{brandLogo && !superadmin ? <img src={brandLogo} alt="" /> : initialsOf(orgName)}</span>
      <span className="sb-workspace-copy"><strong title={orgName}>{orgName}</strong><small>{roleLabel}</small></span>
    </div>

    {admin && <div className="sb-switch">
      <Segmented<AdminView> label={t(lang, 'sidebar.view')} value={view} onChange={switchView}
        options={[{ value: 'manage', label: t(lang, 'sidebar.manage') }, { value: 'learn', label: t(lang, 'sidebar.learn') }]} />
    </div>}

    <nav ref={navRef} aria-label={t(lang, 'sidebar.mainNavigation')} className="sb-nav">
      <span ref={pillRef} className="sb-pill" aria-hidden="true" />
      {groups.map(group => <div className="sb-group" key={group.id}>
        {/* With the switch above, an admin's single group needs no heading. */}
        {!admin && <div className="sb-label">{group.label}</div>}
        {group.links.map(([path, label, Icon]) => {
          const active = path === activePath;
          return <a key={path} data-path={path} className={'sb-item' + (active ? ' is-active' : '')} href={'#/' + path}
            aria-current={active ? 'page' : undefined} onMouseEnter={event => nudge(event, 2)} onMouseLeave={event => nudge(event, 0)}>
            <span className="sb-icon"><Icon size={18} strokeWidth={1.75} /></span>
            <span className="sb-text">{t(lang, label)}</span>
            {path === 'notifications' && unreadCount > 0 && <span className="sb-badge" aria-label={t(lang, 'sidebar.unread', { unreadCount })}>{unreadCount > 99 ? '99+' : unreadCount}</span>}
          </a>;
        })}
      </div>)}
    </nav>

    <div className="sb-foot">
      <button className="sb-help" onClick={onHelp}><CircleHelp size={16} strokeWidth={1.75} /><span>{t(lang, 'help')}</span></button>
    </div>
  </aside>;
}
