import { useMemo, useState } from 'react';
import { Building2, ChevronRight, Download, FileClock, RotateCcw, SearchX, Server } from 'lucide-react';
import type { Lang } from './types';
import type { Assignment, Course, LogEntry, ManagedUser, Organization, Team } from './management-types';
import { downloadReport, managementApi } from './management-api';
import { useAction, useLoader, useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import {
  Badge, Button, Card, DataTable, Disclosure, EmptyState, ErrorNotice, FilterBar, FilterGroup, Input, Modal, PageHeader, Pagination, SearchInput, Select, useErrorToast, type Column,
} from './components/ui';
import { RoleBadge, UserAvatar, roleName } from './components/shared';
import { auditAction, auditSummary, detailKeyName, fieldName, parseDetails, parseServerDate, targetTypeName, type AuditDetails } from './components/shared/audit';
import './logs.css';
import { t } from './i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
/** A log entry with everything the UI shows already resolved. */
type Row = {
  log: LogEntry; date: Date; details: AuditDetails; action: ReturnType<typeof auditAction>;
  actor: ManagedUser | null; targetName: string | null; targetType: string; course: string | null; summary: string; organization: string | null;
};

/** Activity log. `scope="platform"` is the SuperAdmin global log: same page, plus an Organization column
 * and filter, and names resolved from the platform-wide lists. */
export function LogsPage({ lang, onSessionExpired, scope = 'organization' }: Props & { scope?: 'organization' | 'platform' }) {
  const platform = scope === 'platform';
  // Date, user and action filters are applied by the API (so the CSV export matches); the rest is client-side.
  const [since, setSince] = useState(''), [until, setUntil] = useState(''), [userId, setUserId] = useState(''), [actionCode, setActionCode] = useState(''), [orgId, setOrgId] = useState('');
  const [search, setSearch] = useState(''), [target, setTarget] = useState('all');
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(25), [selected, setSelected] = useState<Row | null>(null);
  const params = new URLSearchParams();
  if (actionCode) params.set('action', actionCode);
  if (userId && !platform) params.set('user_id', userId);
  if (orgId && platform) params.set('organization_id', orgId);
  if (since) params.set('since', since);
  if (until) params.set('until', until);
  const query = params.size ? '?' + params.toString() : '';
  const base = platform ? '/superadmin' : '/admin';
  const logs = useResource<{ logs: LogEntry[] }>(base + '/logs' + query, onSessionExpired);
  // Existing lists, only used to turn IDs into names (organization-only lists are skipped on the platform).
  const none = <T,>(value: T) => () => Promise.resolve(value);
  const users = useResource<{ users: ManagedUser[] }>(base + '/users', onSessionExpired);
  const courses = useResource<{ courses: Course[] }>(base + '/courses', onSessionExpired);
  const teams = useLoader<{ teams: Team[] }>(platform ? none({ teams: [] }) : signal => managementApi.get('/admin/teams', signal), scope + ':teams', onSessionExpired);
  const assignments = useLoader<{ assignments: Assignment[] }>(platform ? none({ assignments: [] }) : signal => managementApi.get('/admin/assignments', signal), scope + ':assignments', onSessionExpired);
  const organizations = useLoader<{ organizations: Organization[] }>(platform ? signal => managementApi.get('/superadmin/organizations', signal) : none({ organizations: [] }), scope + ':organizations', onSessionExpired);
  const exporting = useAction(onSessionExpired);

  const rows = useMemo<Row[]>(() => {
    const userById = new Map((users.data?.users || []).map(u => [u.id, u]));
    const teamById = new Map((teams.data?.teams || []).map(t => [t.id, t.name]));
    const courseById = new Map((courses.data?.courses || []).map(c => [c.id, c.title]));
    const assignmentById = new Map((assignments.data?.assignments || []).map(a => [a.id, [a.course_title, a.team_name].filter(Boolean).join(' → ')]));
    const orgById = new Map((organizations.data?.organizations || []).map(o => [o.id, o.name]));
    const nameOf = (type: string | undefined, id: number | undefined) => {
      if (id == null || !type) return null;
      if (type === 'user') return userById.get(id)?.name || null;
      if (type === 'team') return teamById.get(id) || null;
      if (type === 'course') return courseById.get(id) || null;
      if (type === 'assignment') return assignmentById.get(id) || null;
      if (type === 'organization') return orgById.get(id) || null;
      return null;
    };
    return (logs.data?.logs || []).map(log => {
      const details = parseDetails(log.details);
      const courseId = typeof details?.course_id === 'number' ? details.course_id : null;
      const targetName = nameOf(log.target_type, log.target_id), course = courseId != null ? courseById.get(courseId) || null : null;
      return { log, details, date: parseServerDate(log.created_at), action: auditAction(log.action, lang), actor: log.user_id != null ? userById.get(log.user_id) || null : null,
        targetName, targetType: targetTypeName(log.target_type, lang), course, summary: auditSummary(log.action, targetName, details, lang, course),
        organization: log.organization_id != null ? orgById.get(log.organization_id) || null : null };
    });
  }, [logs.data, users.data, teams.data, courses.data, assignments.data, organizations.data, lang]);

  const needle = search.trim().toLowerCase();
  const filtered = rows.filter(row => (target === 'all' || row.log.target_type === target) && (!platform || !userId || String(row.log.user_id) === userId)
    && (!needle || [row.summary, row.action.label, row.actor?.name, row.actor?.email, row.targetName].some(value => value?.toLowerCase().includes(needle))));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const anyFilter = !!(since || until || userId || actionCode || orgId || needle || target !== 'all');
  const reset = () => { setSince(''); setUntil(''); setUserId(''); setActionCode(''); setOrgId(''); setSearch(''); setTarget('all'); setPage(1); };
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  // Filter options come from what is actually recorded (plus the current selection while it reloads).
  const actionOptions = useMemo(() => {
    const codes = new Set(rows.map(row => row.log.action)); if (actionCode) codes.add(actionCode);
    return [...codes].map(code => ({ value: code, label: auditAction(code, lang).label })).sort((a, b) => a.label.localeCompare(b.label, lang));
  }, [rows, actionCode, lang]);
  const targetOptions = useMemo(() => [...new Set(rows.map(row => row.log.target_type).filter(Boolean) as string[])]
    .map(type => ({ value: type, label: targetTypeName(type, lang) })).sort((a, b) => a.label.localeCompare(b.label, lang)), [rows, lang]);
  const userOptions = (users.data?.users || []).map(u => ({ value: String(u.id), label: u.name })).sort((a, b) => a.label.localeCompare(b.label, lang));

  const time = (date: Date) => date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  const columns: Column<Row>[] = [
    { id: 'date', header: t(lang, 'generic.date'), mobile: 'meta', cell: row => <span className="logs-date"><strong>{row.date.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}</strong><small>{time(row.date)}</small></span> },
    { id: 'actor', header: t(lang, 'logs.user'), mobile: 'primary', cell: row => <Actor row={row} lang={lang} platform={platform} /> },
    ...(platform ? [{ id: 'organization', header: t(lang, 'logs.organization'), cell: (row: Row) => row.organization
      ? <Badge variant="chip" icon={Building2}>{row.organization}</Badge> : <span className="ui-muted">{t(lang, 'logs.platform')}</span> }] : []),
    { id: 'action', header: t(lang, 'generic.action'), cell: row => <Badge tone={row.action.tone}>{row.action.label}</Badge> },
    { id: 'target', header: t(lang, 'logs.target'), mobile: 'hidden', cell: row => row.targetType
      ? <span className="logs-target"><strong>{row.targetName || <span className="ui-muted">{t(lang, 'logs.deletedItem')}</span>}</strong><small>{row.targetType}</small></span>
      : <span className="ui-muted">—</span> },
    { id: 'summary', header: t(lang, 'logs.summary'), mobile: 'full', className: 'logs-summary', cell: row => row.summary },
    { id: 'details', header: t(lang, 'logs.details'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: row =>
      <Button size="sm" variant="ghost" iconRight={ChevronRight} className="ui-reveal-on-hover" onClick={() => setSelected(row)}
        aria-label={t(lang, 'logs.viewDetails') + row.summary}><span className="logs-details-text">{t(lang, 'logs.details')}</span></Button> },
  ];

  const empty = !anyFilter
    ? <EmptyState icon={FileClock} title={t(lang, 'logs.noEventsYet')} description={t(lang, 'logs.actionsTakenInYourOrganizationWill')} />
    : <EmptyState icon={SearchX} title={t(lang, 'logs.noResults')} description={t(lang, 'logs.noEventMatchesTheseFilters')}
        action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'logs.resetFilters')}</Button>} />;

  useErrorToast(exporting.error, lang);
  const pageRef = useReveal<HTMLDivElement>([logs.data, current, pageSize]);

  return <div className="ds-page" ref={pageRef}>
    <PageHeader eyebrow={t(lang, 'eyebrow.platformAudit')} title={platform ? t(lang, 'logs.globalActivityLog') : t(lang, 'logs.activityLog')}
      description={platform ? t(lang, 'logs.reviewTheActionsTakenAcrossEvery')
        : t(lang, 'logs.reviewTheActionsTakenInYour')}
      actions={<Button icon={Download} loading={exporting.busy} onClick={() => void exporting.run(() => downloadReport(base + '/logs/export.csv' + query, platform ? 'waresens-platform-activity.csv' : 'waresens-activity.csv'))}>{t(lang, 'logs.exportCsv')}</Button>} />

    <FilterBar count={logs.data ? t(lang, 'logs.eventCount', { count: filtered.length }) : undefined}
      actions={anyFilter && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'logs.reset')}</Button>}>
      <SearchInput value={search} onChange={changed(setSearch)} label={t(lang, 'logs.searchTheLog')} placeholder={t(lang, 'logs.search')} />
      <Select size="sm" aria-label={t(lang, 'logs.filterByAction')} value={actionCode} onChange={e => changed(setActionCode)(e.target.value)}
        options={[{ value: '', label: t(lang, 'logs.allActions') }, ...actionOptions]} />
      {platform && <Select size="sm" aria-label={t(lang, 'logs.filterByOrganization')} value={orgId} onChange={e => changed(setOrgId)(e.target.value)}
        options={[{ value: '', label: t(lang, 'logs.allOrganizations') }, ...(organizations.data?.organizations || []).map(o => ({ value: String(o.id), label: o.name }))]} />}
      <Select size="sm" aria-label={t(lang, 'logs.filterByUser')} value={userId} onChange={e => changed(setUserId)(e.target.value)}
        options={[{ value: '', label: t(lang, 'logs.allUsers') }, ...userOptions]} />
      <Select size="sm" aria-label={t(lang, 'logs.filterByTarget')} value={target} onChange={e => changed(setTarget)(e.target.value)}
        options={[{ value: 'all', label: t(lang, 'logs.allTargets') }, ...targetOptions]} />
      <FilterGroup label={t(lang, 'logs.period')}>
        <Input size="sm" type="date" aria-label={t(lang, 'logs.from')} title={t(lang, 'logs.from')} value={since} max={until || undefined} onChange={e => changed(setSince)(e.target.value)} />
        <span className="ui-muted" aria-hidden="true">→</span>
        <Input size="sm" type="date" aria-label={t(lang, 'logs.to')} title={t(lang, 'logs.to')} value={until} min={since || undefined} onChange={e => changed(setUntil)(e.target.value)} />
      </FilterGroup>
    </FilterBar>

    {logs.error != null && <ErrorNotice error={logs.error} lang={lang}><Button size="sm" onClick={logs.reload}>{t(lang, 'logs.retry')}</Button></ErrorNotice>}

    {logs.error == null && <Card padding="none">
      <DataTable columns={columns} rows={visible} rowKey={row => row.log.id} loading={logs.loading && !logs.data} onRowClick={setSelected}
        label={t(lang, 'logs.activityLog')} empty={empty}
        footer={filtered.length > 0 && <Pagination page={current} pageSize={pageSize} total={filtered.length} onPage={setPage} onPageSize={size => { setPageSize(size); setPage(1); }}
          labels={{ range: (from, to, total) => t(lang, 'logs.ofEvents', { from, to, total }),
            previous: t(lang, 'logs.previousPage'), next: t(lang, 'logs.nextPage'),
            perPage: t(lang, 'logs.logPagination'), page: n => t(lang, 'logs.page', { n }) }} />} />
    </Card>}

    {selected && <EventDrawer row={selected} lang={lang} onClose={() => setSelected(null)} />}
  </div>;
}

/** Who did it: avatar + name + role; system actions and accounts outside the organization are labeled. */
function Actor({ row, lang, platform }: { row: Row; lang: Lang; platform?: boolean }) {
  if (row.actor) return <span className="ui-identity"><UserAvatar name={row.actor.name} seed={row.actor.id} size="sm" /><span><strong>{row.actor.name}</strong><small>{roleName(row.actor.role, lang)}</small></span></span>;
  const system = row.log.user_id == null;
  return <span className="ui-identity"><span className="logs-system-avatar" aria-hidden="true"><Server size={14} /></span>
    <span><strong>{system ? t(lang, 'logs.system') : platform ? t(lang, 'logs.deletedAccount') : t(lang, 'logs.waresensSupport')}</strong>
      <small>{system ? t(lang, 'logs.automatedAction') : platform ? t(lang, 'logs.accountNotFound') : t(lang, 'logs.accountOutsideTheOrganization')}</small></span></span>;
}

function EventDrawer({ row, lang, onClose }: { row: Row; lang: Lang; onClose: () => void }) {
  const fields = Array.isArray(row.details?.fields) ? (row.details!.fields as string[]) : [];
  const extra = Object.entries(row.details || {}).filter(([key]) => key !== 'fields');
  const technical = { id: row.log.id, action: row.log.action, user_id: row.log.user_id, target_type: row.log.target_type ?? null, target_id: row.log.target_id ?? null,
    created_at: row.log.created_at, details: row.details };
  const items: [string, React.ReactNode][] = [
    ['Action', <span className="logs-drawer-action"><Badge tone={row.action.tone}>{row.action.label}</Badge><span>{row.summary}</span></span>],
    [t(lang, 'logs.performedBy'), row.actor
      ? <span className="logs-actor"><span className="ui-identity"><UserAvatar name={row.actor.name} seed={row.actor.id} size="sm" /><span><strong>{row.actor.name}</strong><small>{row.actor.email}</small></span></span><RoleBadge role={row.actor.role} lang={lang} /></span>
      : <Actor row={row} lang={lang} />],
    ...(row.organization ? [[t(lang, 'logs.organization'), <Badge variant="chip" icon={Building2}>{row.organization}</Badge>] as [string, React.ReactNode]] : []),
    ['Date', <span className="logs-date logs-date-inline"><strong>{row.date.toLocaleDateString(lang, { dateStyle: 'long' })}</strong><small>{row.date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small></span>],
    ...(row.targetType ? [[t(lang, 'logs.target'), <span className="logs-target"><strong>{row.targetName || t(lang, 'logs.deletedItem')}</strong><small>{row.targetType}</small></span>] as [string, React.ReactNode]] : []),
    ...(fields.length ? [[t(lang, 'logs.changedFields'), <span className="ui-chips">{fields.map(f => <Badge key={f} variant="chip">{fieldName(f, lang)}</Badge>)}</span>] as [string, React.ReactNode]] : []),
    ...extra.map(([key, value]) => [detailKeyName(key, lang), key === 'course_id' && row.course ? row.course : String(value)] as [string, React.ReactNode]),
  ];
  return <Modal placement="side" title={t(lang, 'logs.eventDetails')} subtitle={row.action.label} icon={<FileClock size={20} />} onClose={onClose}
    footer={<Button onClick={onClose}>{t(lang, 'logs.close')}</Button>}>
    <div className="ui-form">
      <dl className="ui-details logs-details">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <Disclosure summary={t(lang, 'logs.technicalData')}>
        <pre className="ui-code">{JSON.stringify(technical, null, 2)}</pre>
      </Disclosure>
    </div>
  </Modal>;
}
