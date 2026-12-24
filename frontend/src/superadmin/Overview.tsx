import { useMemo } from 'react';
import { AlertTriangle, BookOpen, Building2, CheckCircle2, CircleSlash, FileClock, Gauge, ShieldCheck, UsersRound } from 'lucide-react';
import type { Lang } from '../types';
import type { Course, GlobalDashboard, LogEntry, ManagedUser, Organization } from '../management-types';
import { useResource } from '../hooks/useManagement';
import { useReveal } from '../animations';
import { Badge, Button, ButtonLink, Card, CardHeader, EmptyState, ErrorNotice, KpiCard, LoadingState, PageHeader, ProgressBar, Signal } from '../components/ui';
import { auditAction, auditSummary, parseDetails, parseServerDate } from '../components/shared/audit';
import '../overview.css';
import './superadmin.css';
import { t } from '../i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
const sameMonth = (value: string | undefined) => {
  if (!value) return false;
  const date = parseServerDate(value), now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
};

/** SuperAdmin overview: the same KPI cards and signals as the Admin overview, with platform-wide data. */
export function SuperadminOverview({ lang, onSessionExpired }: Props) {
  const dashboard = useResource<GlobalDashboard>('/superadmin/dashboard', onSessionExpired);
  const organizations = useResource<{ organizations: Organization[] }>('/superadmin/organizations', onSessionExpired);
  const users = useResource<{ users: ManagedUser[] }>('/superadmin/users', onSessionExpired);
  const courses = useResource<{ courses: Course[] }>('/studio/courses', onSessionExpired);
  const logs = useResource<{ logs: LogEntry[] }>('/superadmin/logs', onSessionExpired);
  const d = dashboard.data, orgs = organizations.data?.organizations || [], allUsers = users.data?.users || [], catalog = courses.data?.courses || [];

  const newOrgs = orgs.filter(o => sameMonth(o.created_at)).length;
  const newUsers = allUsers.filter(u => u.role !== 'superadmin' && sameMonth(u.created_at)).length;
  const byStatus = (status: string) => catalog.filter(c => c.status === status).length;
  // Organizations to watch: inactive, or close to a quota.
  const watch = orgs.flatMap(o => {
    const items: { id: string; tone: 'warning' | 'danger' | 'primary'; icon: typeof AlertTriangle; title: string; detail: string }[] = [];
    if (!o.is_active) items.push({ id: o.id + ':off', tone: 'warning', icon: CircleSlash, title: o.name, detail: t(lang, 'superadmin.organizationDeactivated') });
    if (o.max_users && (o.users_count || 0) / o.max_users >= 0.8) items.push({ id: o.id + ':users', tone: (o.users_count || 0) >= o.max_users ? 'danger' : 'warning', icon: AlertTriangle, title: o.name,
      detail: t(lang, 'superadmin.userQuota2', { value: o.users_count || 0, maxusers: o.max_users }) });
    return items;
  });
  const userById = useMemo(() => new Map(allUsers.map(u => [u.id, u])), [allUsers]);
  const orgById = useMemo(() => new Map(orgs.map(o => [o.id, o.name])), [orgs]);
  const recent = (logs.data?.logs || []).slice(0, 6);
  const page = useReveal<HTMLDivElement>([d]);

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'superadmin.platformOverview')} title={t(lang, 'superadmin.runThePlatform')}
      description={t(lang, 'superadmin.aggregateIndicatorsAcrossEveryCustomerOrganization')}
      meta={d?.version ? <Badge variant="chip">{t(lang, 'superadmin.deployedVersion', { commit: d.version })}</Badge> : undefined} />
    {dashboard.error != null && <ErrorNotice error={dashboard.error} lang={lang}><Button size="sm" onClick={dashboard.reload}>{t(lang, 'superadmin.retry')}</Button></ErrorNotice>}
    {dashboard.loading && !d && <LoadingState label={t(lang, 'superadmin.loading')} />}
    {d && <>
      <section className="ui-kpi-grid" aria-label={t(lang, 'superadmin.keyIndicators')}>
        <KpiCard title={t(lang, 'superadmin.organizations')} icon={Building2} value={d.organizations_count}
          trend={newOrgs || null} trendLabel={t(lang, 'superadmin.thisMonth')} meta={t(lang, 'superadmin.noneNewThisMonth')} />
        <KpiCard title={t(lang, 'superadmin.activeOrganizations')} icon={ShieldCheck} tone="success" value={d.active_organizations_count}
          meta={t(lang, 'superadmin.outOfOrganizations', { organizationscount: d.organizations_count })}
          progress={{ value: d.organizations_count ? d.active_organizations_count / d.organizations_count * 100 : 0, tone: 'success', label: t(lang, 'superadmin.activeOrganizations') }} />
        <KpiCard title={t(lang, 'superadmin.users')} icon={UsersRound} value={d.users_count}
          trend={newUsers || null} trendLabel={t(lang, 'superadmin.thisMonth')} meta={t(lang, 'superadmin.noneNewThisMonth2')} />
        <KpiCard title={t(lang, 'superadmin.publishedCourses')} icon={BookOpen} value={d.published_courses_count}
          meta={t(lang, 'superadmin.outOfCatalogCourses', { coursescount: d.courses_count })}
          progress={{ value: d.courses_count ? d.published_courses_count / d.courses_count * 100 : 0, label: t(lang, 'superadmin.publishedCourses') }} />
      </section>

      <div className="ui-grid-12">
        <Card className="ov-teams" aria-labelledby="sa-activity" data-reveal>
          <CardHeader id="sa-activity" icon={FileClock} title={t(lang, 'superadmin.recentActivity')} description={t(lang, 'superadmin.latestActionsOnThePlatform')}
            actions={<ButtonLink size="sm" variant="ghost" href="#/superadmin/logs">{t(lang, 'superadmin.seeAll')}</ButtonLink>} />
          {recent.length ? <div>{recent.map(log => {
            const action = auditAction(log.action, lang), actor = log.user_id != null ? userById.get(log.user_id) : null;
            const target = log.target_type === 'user' && log.target_id ? userById.get(log.target_id)?.name || null : log.target_type === 'organization' && log.target_id ? orgById.get(log.target_id) || null : null;
            const org = log.organization_id != null ? orgById.get(log.organization_id) : null;
            return <Signal key={log.id} variant="row" icon={action.kind === 'delete' ? AlertTriangle : CheckCircle2} tone={action.tone} title={auditSummary(log.action, target, parseDetails(log.details), lang)}
              description={[actor?.name || t(lang, 'superadmin.system'), org, parseServerDate(log.created_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')} />;
          })}</div> : <EmptyState compact icon={FileClock} title={t(lang, 'superadmin.noActivityYet')} description={t(lang, 'superadmin.actionsWillAppearHere')} />}
        </Card>

        <div className="sa-side">
          <Card aria-labelledby="sa-watch" data-reveal>
            <CardHeader id="sa-watch" title={t(lang, 'superadmin.organizationsToWatch')} description={t(lang, 'superadmin.deactivatedOrCloseToAQuota')} />
            {watch.length ? <div>{watch.slice(0, 5).map(item => <Signal key={item.id} variant="row" icon={item.icon} tone={item.tone} title={item.title} description={item.detail}
              href="#/superadmin/organizations" action={t(lang, 'superadmin.manage')} />)}</div>
              : <EmptyState compact tone="success" icon={CheckCircle2} title={t(lang, 'superadmin.nothingToFlag')} description={t(lang, 'superadmin.everyOrganizationIsActiveAndUnder')} />}
          </Card>
          <Card aria-labelledby="sa-catalog" data-reveal>
            <CardHeader id="sa-catalog" icon={Gauge} title={t(lang, 'superadmin.catalogStatus')} actions={<ButtonLink size="sm" variant="ghost" href="#/superadmin/courses">{t(lang, 'superadmin.studio')}</ButtonLink>} />
            <dl className="sa-catalog">{([['published', t(lang, 'superadmin.published'), 'success'], ['draft', t(lang, 'superadmin.drafts'), 'neutral'], ['archived', t(lang, 'superadmin.archived'), 'warning']] as const).map(([status, label, tone]) =>
              <div key={status}><dt>{label}</dt><dd><b>{byStatus(status)}</b><ProgressBar size="md" value={catalog.length ? byStatus(status) / catalog.length * 100 : 0} tone={tone} label={label} /></dd></div>)}</dl>
          </Card>
        </div>
      </div>
    </>}
  </div>;
}
