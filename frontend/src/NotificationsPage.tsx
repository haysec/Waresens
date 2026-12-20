import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Award, Bell, BellRing, BookOpen, CalendarClock, CheckCheck, Info, type LucideIcon } from 'lucide-react';
import type { Lang } from './types';
import { platform, post, type NotificationItem } from './platform-api';
import { useLoader } from './hooks/useManagement';
import { useReveal } from './animations';
import { Badge, Button, Card, EmptyState, ErrorNotice, PageHeader, Pagination, Segmented, Skeleton, toast, useErrorToast, type Tone } from './components/ui';
import { NotificationRow } from './components/shared';
import { parseServerDate } from './components/shared/audit';
import './notifications.css';
import { t } from './i18n';

type Kind = 'course' | 'reminder' | 'overdue' | 'success' | 'system';
type Tab = 'all' | 'unread' | 'courses' | 'deadlines' | 'reminders';
const KINDS: Record<Kind, { icon: LucideIcon; tone: Tone }> = {
  course: { icon: BookOpen, tone: 'primary' }, reminder: { icon: CalendarClock, tone: 'warning' },
  overdue: { icon: AlertTriangle, tone: 'danger' }, success: { icon: Award, tone: 'success' }, system: { icon: Info, tone: 'slate' },
};
const PAGE = 20, DAY = 86400000;

/** Type from the event key the server stores with each notification (no backend change). */
function kindOf(item: NotificationItem): Kind {
  const prefix = (item.event_key || '').split(':')[0];
  if (['assignment', 'demo-assignment', 'member-course'].includes(prefix)) return 'course';
  if (prefix === 'reminder') return 'reminder';
  if (prefix === 'late') return 'overdue';
  if (prefix === 'certificate') return 'success';
  return 'system';
}
/** Assignment bodies end with " — YYYY-MM-DD": split the course title from its deadline. */
function splitDeadline(body: string) {
  const match = body.match(/^(.*?)\s+—\s+(\d{4}-\d{2}-\d{2})$/);
  return match ? { text: match[1], deadline: match[2] } : { text: body, deadline: null };
}
/** Same link rule as before: in-app hash links only, otherwise the course list. */
const linkOf = (link: string) => link.startsWith('#/') ? link : link.startsWith('/learn/#/') ? link.slice('/learn/'.length) : '#/courses';

export function NotificationsPage({ lang, onSessionExpired, onRead }: { lang: Lang; onSessionExpired: () => void; onRead?: () => void }) {
  const state = useLoader(signal => platform.notifications(signal), 'notifications:' + lang, onSessionExpired);
  const [tab, setTab] = useState<Tab>('all'), [page, setPage] = useState(1), [readNow, setReadNow] = useState<Set<number>>(new Set()), [error, setError] = useState<unknown>(null);
  useErrorToast(error, lang);

  // Unchanged behaviour: opening the page marks everything as read on the server (and clears the sidebar
  // counter). The list keeps showing what was new during this visit, until the user marks it read here.
  const markedAll = useRef(false);
  useEffect(() => {
    if (markedAll.current || !state.data) return;
    markedAll.current = true;
    if (state.data.unread_count) post('/notifications/read-all').then(() => onRead?.()).catch(() => {});
  }, [state.data, onRead]);

  const items = state.data?.notifications || [];
  const now = Date.now();
  const rows = useMemo(() => items.map(item => {
    const kind = kindOf(item), { text, deadline } = splitDeadline(item.body);
    return { item, kind, text, deadline, unread: !item.read_at && !readNow.has(item.id) };
  }), [items, readNow]);
  type Row = (typeof rows)[number];
  const inTab = (row: Row, value: Tab) => value === 'all' || (value === 'unread' && row.unread) || (value === 'courses' && row.kind === 'course')
    || (value === 'deadlines' && (!!row.deadline || row.kind === 'overdue')) || (value === 'reminders' && row.kind === 'reminder');
  const filtered = rows.filter(row => inTab(row, tab));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE)), current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PAGE, current * PAGE);
  const unread = rows.filter(row => row.unread).length;

  const relative = (value: string) => {
    const date = parseServerDate(value), days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / DAY);
    if (days <= 0) return t(lang, 'notifications.today') + ' · ' + date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    if (days === 1) return t(lang, 'notifications.yesterday');
    if (days < 7) { const label = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day'); return label.charAt(0).toUpperCase() + label.slice(1); }
    return date.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  };
  const deadlineText = (deadline: string) => {
    const due = new Date(deadline + 'T12:00:00'), late = due.getTime() < now;
    return (late ? t(lang, 'notifications.wasDueOn') : t(lang, 'notifications.dueBy')) + due.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
  };

  async function markRead(item: NotificationItem) {
    setReadNow(set => new Set(set).add(item.id));
    try { await post('/notifications/' + item.id + '/read'); } catch (e) { setReadNow(set => { const next = new Set(set); next.delete(item.id); return next; }); setError(e); }
  }
  async function markAll() {
    const ids = rows.filter(row => row.unread).map(row => row.item.id);
    setReadNow(set => new Set([...set, ...ids]));
    try { await post('/notifications/read-all'); onRead?.(); toast.success(t(lang, 'notifications.allCaughtUp'), t(lang, 'notifications.yourNotificationsAreMarkedAsRead')); }
    catch (e) { setError(e); }
  }

  const counts = (value: Tab) => rows.filter(row => inTab(row, value)).length;
  const tabs: { value: Tab; label: string }[] = [
    { value: 'all', label: t(lang, 'notifications.all') }, { value: 'unread', label: t(lang, 'notifications.unread') },
    { value: 'courses', label: t(lang, 'notifications.courses') }, { value: 'deadlines', label: t(lang, 'notifications.deadlines') },
    { value: 'reminders', label: t(lang, 'notifications.reminders') },
  ];
  const pageRef = useReveal<HTMLDivElement>([state.data, tab, current]);

  return <div className="ds-page notifications-page" ref={pageRef}>
    <PageHeader eyebrow={t(lang, 'notifications.sensiUpdates')} title={t(lang, 'notifications.myNotifications')}
      description={t(lang, 'notifications.followYourNewCoursesDeadlinesAnd')}
      actions={state.data && <>
        <Badge tone={unread ? 'primary' : 'neutral'} icon={unread ? BellRing : Bell}>{unread ? t(lang, 'notifications.unreadCount', { count: unread }) : t(lang, 'notifications.allRead')}</Badge>
        {unread > 0 && <Button size="sm" variant="ghost" icon={CheckCheck} onClick={() => void markAll()}>{t(lang, 'notifications.markAllAsRead')}</Button>}
      </>} />

    {state.error != null && <ErrorNotice error={state.error} lang={lang}><Button size="sm" onClick={state.reload}>{t(lang, 'notifications.retry')}</Button></ErrorNotice>}

    {state.error == null && <Card padding="none" className="notifications-card">
      {items.length > 0 && <div className="notifications-toolbar">
        <Segmented label={t(lang, 'notifications.filterNotifications')} value={tab} onChange={value => { setTab(value); setPage(1); }}
          options={tabs.map(t => ({ value: t.value, label: <>{t.label}<span className="notifications-tab-count">{counts(t.value)}</span></> }))} />
      </div>}
      {state.loading && !state.data
        ? <ul className="ui-notification-list" aria-busy="true">{[0, 1, 2].map(i => <li key={i} className="ui-notification"><Skeleton width={34} height={34} /><div className="notifications-skeleton"><Skeleton width="40%" /><Skeleton width="70%" /></div></li>)}</ul>
        : visible.length ? <ul className="ui-notification-list" aria-label={t(lang, 'notifications.notifications')}>{visible.map(({ item, kind, text, deadline, unread: isUnread }) =>
            <NotificationRow key={item.id} icon={KINDS[kind].icon} tone={KINDS[kind].tone} title={item.title} detail={text} unread={isUnread}
              meta={deadline ? deadlineText(deadline) : undefined} date={<time dateTime={parseServerDate(item.created_at).toISOString()}>{relative(item.created_at)}</time>}
              href={item.link ? linkOf(item.link) : undefined} cta={t(lang, 'notifications.view')} unreadLabel={t(lang, 'notifications.unread2')}
              menuLabel={t(lang, 'notifications.actionsFor') + item.title}
              menu={isUnread ? [{ label: t(lang, 'notifications.markAsRead'), icon: CheckCheck, onSelect: () => void markRead(item) }] : undefined} />)}</ul>
        : items.length
          ? <EmptyState compact icon={CheckCheck} tone="success" title={tab === 'unread' ? t(lang, 'notifications.allCaughtUp') : t(lang, 'notifications.nothingInThisCategory')}
              description={t(lang, 'notifications.switchFilterToSeeYourOther')}
              action={<Button size="sm" onClick={() => setTab('all')}>{t(lang, 'notifications.showAllNotifications')}</Button>} />
          : <EmptyState icon={Bell} title={t(lang, 'notifications.youAreUpToDate')} description={t(lang, 'notifications.noNewNotificationsForNow')} />}
      {filtered.length > PAGE && <div className="ui-table-foot"><Pagination page={current} pageSize={PAGE} total={filtered.length} onPage={setPage}
        labels={{ range: (from, to, total) => t(lang, 'notifications.of', { from, to, total }), previous: t(lang, 'notifications.previousPage'),
          next: t(lang, 'notifications.nextPage'), perPage: t(lang, 'notifications.notificationsPagination'), page: n => `Page ${n}` }} /></div>}
    </Card>}
  </div>;
}
