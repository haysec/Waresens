import { useId, useState } from 'react';
import { Building2, Check, Crosshair, Gauge, KeyRound, Plus, Power, RotateCcw, SearchX, Settings2, Trash2, UserPlus, UsersRound } from 'lucide-react';
import type { Lang } from '../types';
import type { ManagedUser, Organization } from '../management-types';
import { managementApi } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import { useReveal } from '../animations';
import {
  Badge, Button, Card, Checkbox, DataTable, EmptyState, ErrorNotice, Field, FilterBar, FormSection, IconTile, Input, LoadingState, Menu, Modal, PageHeader, PasswordInput,
  ProgressBar, SearchInput, Select, Stat, StatusBadge, toast, useErrorToast, type Column,
} from '../components/ui';
import { AccountStatusBadge, ROLES, RoleBadge, UserAvatar, roleName } from '../components/shared';
import { parseServerDate } from '../components/shared/audit';
import './superadmin.css';
import { t } from '../i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
type Dialog = { kind: 'users' | 'admin' | 'quotas' | 'delete'; org: Organization } | { kind: 'create' } | null;

export function OrganizationsPage({ lang, onSessionExpired }: Props) {
  const resource = useResource<{ organizations: Organization[] }>('/superadmin/organizations', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [dialog, setDialog] = useState<Dialog>(null);
  useErrorToast(action.error, lang);
  const all = resource.data?.organizations || [];
  const query = search.trim().toLowerCase();
  const rows = all.filter(o => (status === 'all' || (status === 'active') === o.is_active) && (o.name + ' ' + o.slug).toLowerCase().includes(query));

  async function toggle(org: Organization) {
    if (org.is_active && !window.confirm(t(lang, 'superadmin.deactivateItsUsersWillNoLonger', { name: org.name }))) return;
    if (await action.run(async () => { await managementApi.patch('/superadmin/organizations/' + org.id, { is_active: !org.is_active }); resource.reload(); }))
      toast.success(org.is_active ? t(lang, 'superadmin.organizationDeactivated') : t(lang, 'superadmin.organizationActivated'), org.name);
  }
  async function toggleSimulations(org: Organization) {
    const enabled = org.simulations_enabled === false;
    if (await action.run(async () => { await managementApi.patch('/superadmin/organizations/' + org.id, { simulations_enabled: enabled }); resource.reload(); }))
      toast.success(t(lang, enabled ? 'superadmin.simulationsEnabled' : 'superadmin.simulationsDisabled'), org.name);
  }
  const close = () => setDialog(null);
  const page = useReveal<HTMLDivElement>([resource.data]);

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'superadmin.platformOrganizations')} title={t(lang, 'superadmin.organizations')}
      description={t(lang, 'superadmin.createAndManageThePlatformS')}
      actions={<Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'create' })}>{t(lang, 'superadmin.createOrganization')}</Button>} />

    <FilterBar count={resource.data ? t(lang, 'superadmin.organizationCount', { count: rows.length }) : undefined}>
      <SearchInput value={search} onChange={setSearch} label={t(lang, 'superadmin.searchOrganizations')} placeholder={t(lang, 'superadmin.searchAnOrganization')} />
      <Select size="sm" aria-label={t(lang, 'superadmin.status')} value={status} onChange={e => setStatus(e.target.value)} options={[
        { value: 'all', label: t(lang, 'superadmin.allStatuses') }, { value: 'active', label: t(lang, 'superadmin.active') }, { value: 'inactive', label: t(lang, 'superadmin.inactive') }]} />
    </FilterBar>

    {resource.loading && !resource.data && <LoadingState label={t(lang, 'superadmin.loading')} />}
    {resource.error != null && <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'superadmin.retry')}</Button></ErrorNotice>}
    {resource.data && (rows.length ? <div className="ui-card-grid">{rows.map(org => <Card key={org.id} as="article" padding="md" interactive className="sa-org-card" data-reveal aria-label={org.name}>
      <header className="sa-org-head">
        <IconTile icon={Building2} />
        <div className="sa-org-title"><h2>{org.name}</h2><span>{org.slug}</span></div>
        <StatusBadge tone={org.is_active ? 'success' : 'neutral'}>{org.is_active ? t(lang, 'superadmin.active2') : t(lang, 'superadmin.inactive2')}</StatusBadge>
      </header>
      <div className="ui-stats">
        <Stat label={t(lang, 'superadmin.users')} value={org.users_count || 0} hint={org.max_users ? t(lang, 'superadmin.quota', { maxusers: org.max_users }) : t(lang, 'superadmin.noQuota')} />
        <Stat label={t(lang, 'superadmin.ownCourses')} value={org.courses_count || 0} hint={org.max_courses ? t(lang, 'superadmin.quota2', { maxcourses: org.max_courses }) : t(lang, 'superadmin.sharedCatalog')} />
      </div>
      {org.max_users ? <div className="sa-quota"><span>{t(lang, 'superadmin.userQuota')}</span><b>{Math.round((org.users_count || 0) / org.max_users * 100)}%</b>
        <ProgressBar size="md" value={(org.users_count || 0) / org.max_users * 100} tone={(org.users_count || 0) >= org.max_users ? 'danger' : (org.users_count || 0) / org.max_users >= 0.8 ? 'warning' : 'primary'} label={org.name + ' — quota'} /></div> : null}
      <div className="ui-chips"><Badge tone={org.simulations_enabled === false ? 'neutral' : 'primary'} icon={Crosshair}>
        {t(lang, org.simulations_enabled === false ? 'superadmin.simulationsOff' : 'superadmin.simulationsOn')}</Badge></div>
      {org.created_at && <p className="ui-hint">{t(lang, 'superadmin.createdOn')}{parseServerDate(org.created_at).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' })}</p>}
      <div className="sa-org-actions">
        <Button size="sm" variant="primary" icon={UsersRound} onClick={() => setDialog({ kind: 'users', org })}>{t(lang, 'superadmin.manage')}</Button>
        <Menu label={t(lang, 'superadmin.actionsFor') + org.name} items={[
          { label: t(lang, 'superadmin.users'), icon: UsersRound, onSelect: () => setDialog({ kind: 'users', org }) },
          { label: t(lang, 'superadmin.addAUser'), icon: UserPlus, onSelect: () => setDialog({ kind: 'admin', org }) },
          { label: t(lang, 'superadmin.quotas'), icon: Gauge, onSelect: () => setDialog({ kind: 'quotas', org }) },
          { label: t(lang, org.simulations_enabled === false ? 'superadmin.enableSimulations' : 'superadmin.disableSimulations'), icon: Crosshair, onSelect: () => void toggleSimulations(org) },
          { label: org.is_active ? t(lang, 'superadmin.deactivate') : t(lang, 'superadmin.activate'), icon: Power, danger: org.is_active, separatorBefore: true, onSelect: () => void toggle(org) },
          { label: t(lang, 'superadmin.delete'), icon: Trash2, danger: true, onSelect: () => setDialog({ kind: 'delete', org }) },
        ]} />
      </div>
    </Card>)}</div>
      : <Card padding="none">{all.length
        ? <EmptyState icon={SearchX} title={t(lang, 'superadmin.noResults')} description={t(lang, 'superadmin.noOrganizationMatches')}
            action={<Button icon={RotateCcw} onClick={() => { setSearch(''); setStatus('all'); }}>{t(lang, 'superadmin.resetFilters')}</Button>} />
        : <EmptyState icon={Building2} title={t(lang, 'superadmin.noOrganizationsYet')} description={t(lang, 'superadmin.createTheFirstCustomerOrganization')}
            action={<Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'create' })}>{t(lang, 'superadmin.createOrganization')}</Button>} />}</Card>)}

    {dialog?.kind === 'create' && <CreateOrganizationDialog lang={lang} onSessionExpired={onSessionExpired} onClose={close} onDone={() => { close(); resource.reload(); }} />}
    {dialog?.kind === 'users' && <OrganizationUsersDialog lang={lang} onSessionExpired={onSessionExpired} org={dialog.org} onClose={close} onChanged={resource.reload} />}
    {dialog?.kind === 'admin' && <AddUserDialog lang={lang} onSessionExpired={onSessionExpired} org={dialog.org} onClose={close} onDone={() => { close(); resource.reload(); }} />}
    {dialog?.kind === 'quotas' && <QuotasDialog lang={lang} onSessionExpired={onSessionExpired} org={dialog.org} onClose={close} onDone={() => { close(); resource.reload(); }} />}
    {dialog?.kind === 'delete' && <DeleteOrganizationDialog lang={lang} onSessionExpired={onSessionExpired} org={dialog.org} onClose={close} onDone={() => { close(); resource.reload(); }} />}
  </div>;
}

const PASSWORD_LABELS = (lang: Lang) => ({ showLabel: t(lang, 'superadmin.showPassword'), hideLabel: t(lang, 'superadmin.hidePassword') });

function CreateOrganizationDialog({ lang, onSessionExpired, onClose, onDone }: Props & { onClose: () => void; onDone: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState({ name: '', slug: '', admin_email: '', admin_name: '', admin_password: '', send_invite: true, max_users: '', max_courses: '', simulations_enabled: true });
  const set = (patch: Partial<typeof draft>) => setDraft(current => ({ ...current, ...patch }));
  const validSlug = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(draft.slug);
  const valid = !!draft.name.trim() && validSlug && (!draft.admin_password || draft.admin_password.length >= 12);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (await action.run(async () => {
      await managementApi.post('/superadmin/organizations', { name: draft.name, slug: draft.slug, simulations_enabled: draft.simulations_enabled, max_users: draft.max_users ? Number(draft.max_users) : null, max_courses: draft.max_courses ? Number(draft.max_courses) : null,
        ...(draft.admin_email ? { admin_email: draft.admin_email, admin_name: draft.admin_name || draft.name, send_invite: draft.send_invite, ...(draft.admin_password ? { admin_password: draft.admin_password } : {}) } : {}) });
    })) { toast.success(t(lang, 'superadmin.organizationCreated'), draft.name); onDone(); }
  }
  return <Modal title={t(lang, 'superadmin.createOrganization')} subtitle={t(lang, 'superadmin.itGetsTheSharedCatalogRight')} icon={<Building2 size={20} />}
    onClose={onClose} busy={action.busy} footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{t(lang, 'superadmin.createOrganization2')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'superadmin.details')}>
        <div className="ui-cols-2">
          <Field label={t(lang, 'superadmin.name')}><Input required value={draft.name} onChange={e => set({ name: e.target.value, slug: draft.slug || '' })} placeholder={t(lang, 'generic.sampleOrganization')} /></Field>
          <Field label={t(lang, 'superadmin.slug')} error={draft.slug && !validSlug ? t(lang, 'superadmin.lowercaseDigitsAndHyphens') : undefined} hint="acme-industries">
            <Input required value={draft.slug} onChange={e => set({ slug: e.target.value.toLowerCase() })} /></Field>
        </div>
      </FormSection>
      <FormSection title={t(lang, 'superadmin.quotas')}>
        <div className="ui-cols-2">
          <Field label={t(lang, 'superadmin.maximumUsers')} optional={t(lang, 'superadmin.optional')} hint={t(lang, 'superadmin.blankUnlimited')}><Input type="number" min={1} value={draft.max_users} onChange={e => set({ max_users: e.target.value })} /></Field>
          <Field label={t(lang, 'superadmin.maximumOwnCourses')} optional={t(lang, 'superadmin.optional')} hint={t(lang, 'superadmin.blankUnlimited')}><Input type="number" min={1} value={draft.max_courses} onChange={e => set({ max_courses: e.target.value })} /></Field>
        </div>
      </FormSection>
      <FormSection title={t(lang, 'superadmin.content')}>
        <Checkbox checked={draft.simulations_enabled} onChange={simulations_enabled => set({ simulations_enabled })}>{t(lang, 'superadmin.receiveSimulations')}</Checkbox>
      </FormSection>
      <FormSection title={t(lang, 'superadmin.firstAdministrator')}>
        <div className="ui-cols-2">
          <Field label={t(lang, 'generic.email')} optional={t(lang, 'superadmin.optional')}><Input type="email" value={draft.admin_email} onChange={e => set({ admin_email: e.target.value })} placeholder="admin@entreprise.com" /></Field>
          <Field label={t(lang, 'superadmin.name')} optional={t(lang, 'superadmin.optional')}><Input value={draft.admin_name} onChange={e => set({ admin_name: e.target.value })} /></Field>
        </div>
        {draft.admin_email && <>
          <Field label={t(lang, 'superadmin.initialPassword')} optional={t(lang, 'superadmin.optional')}
            error={draft.admin_password && draft.admin_password.length < 12 ? t(lang, 'superadmin.atLeast12Characters2') : undefined}
            hint={t(lang, 'superadmin.leaveBlankToSendAnInvitation')}>
            <PasswordInput autoComplete="new-password" value={draft.admin_password} onChange={e => set({ admin_password: e.target.value })} {...PASSWORD_LABELS(lang)} /></Field>
          <Checkbox checked={draft.send_invite} onChange={send_invite => set({ send_invite })}>{t(lang, 'superadmin.sendTheInvitationEmailNow')}</Checkbox>
        </>}
      </FormSection>
    </form>
  </Modal>;
}

/** Adds an account of any role to an organisation (invitation email unless a password is set and the
 *  invitation unchecked). */
function AddUserDialog({ lang, onSessionExpired, org, onClose, onDone }: Props & { org: Organization; onClose: () => void; onDone: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState<{ email: string; name: string; password: string; send_invite: boolean; role: typeof ROLES[number] }>({ email: '', name: '', password: '', send_invite: true, role: 'user' });
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email) && !!draft.name.trim() && (!draft.password || draft.password.length >= 12);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (await action.run(async () => { await managementApi.post('/superadmin/organizations/' + org.id + '/users', { email: draft.email, name: draft.name, role: draft.role, send_invite: draft.send_invite, ...(draft.password ? { password: draft.password } : {}) }); }))
    { toast.success(t(lang, 'superadmin.userAdded', { role: roleName(draft.role, lang) }), draft.send_invite ? t(lang, 'superadmin.invitationSentTo') + draft.email : draft.email); onDone(); }
  }
  return <Modal size="sm" title={t(lang, 'superadmin.addAUser')} subtitle={org.name} icon={<UserPlus size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button><Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{t(lang, 'superadmin.add')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <Field label={t(lang, 'generic.email')}><Input type="email" required value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })} /></Field>
      <Field label={t(lang, 'superadmin.fullName')}><Input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
      <Field label={t(lang, 'superadmin.role')}><Select value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value as typeof ROLES[number] })}
        options={ROLES.map(r => ({ value: r, label: roleName(r, lang) }))} /></Field>
      <Field label={t(lang, 'superadmin.initialPassword')} optional={t(lang, 'superadmin.optional')} hint={t(lang, 'superadmin.leaveBlankToSendAnInvitation')}
        error={draft.password && draft.password.length < 12 ? t(lang, 'superadmin.atLeast12Characters2') : undefined}>
        <PasswordInput autoComplete="new-password" value={draft.password} onChange={e => setDraft({ ...draft, password: e.target.value })} {...PASSWORD_LABELS(lang)} /></Field>
      <Checkbox checked={draft.send_invite} onChange={send_invite => setDraft({ ...draft, send_invite })}>{t(lang, 'superadmin.sendTheInvitationEmailNow')}</Checkbox>
    </form>
  </Modal>;
}

function QuotasDialog({ lang, onSessionExpired, org, onClose, onDone }: Props & { org: Organization; onClose: () => void; onDone: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const [users, setUsers] = useState(org.max_users ? String(org.max_users) : ''), [courses, setCourses] = useState(org.max_courses ? String(org.max_courses) : '');
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (await action.run(async () => { await managementApi.patch('/superadmin/organizations/' + org.id, { max_users: users ? Number(users) : null, max_courses: courses ? Number(courses) : null }); }))
    { toast.success(t(lang, 'superadmin.quotasSaved'), org.name); onDone(); }
  }
  return <Modal size="sm" title={t(lang, 'superadmin.quotas')} subtitle={org.name} icon={<Gauge size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button><Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy}>{t(lang, 'superadmin.save')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <Field label={t(lang, 'superadmin.maximumUsers')} hint={t(lang, 'superadmin.currentlyBlankUnlimited', { value: org.users_count || 0 })}>
        <Input type="number" min={1} value={users} onChange={e => setUsers(e.target.value)} /></Field>
      <Field label={t(lang, 'superadmin.maximumOwnCourses')} hint={t(lang, 'superadmin.currentlyBlankUnlimited', { value: org.courses_count || 0 })}>
        <Input type="number" min={1} value={courses} onChange={e => setCourses(e.target.value)} /></Field>
    </form>
  </Modal>;
}

function DeleteOrganizationDialog({ lang, onSessionExpired, org, onClose, onDone }: Props & { org: Organization; onClose: () => void; onDone: () => void }) {
  const action = useAction(onSessionExpired);
  const [confirm, setConfirm] = useState('');
  async function remove() {
    if (await action.run(async () => { await managementApi.remove('/superadmin/organizations/' + org.id); })) { toast.success(t(lang, 'superadmin.organizationDeleted'), org.name); onDone(); }
  }
  return <Modal size="sm" title={t(lang, 'superadmin.deleteThisOrganization')} subtitle={org.name} icon={<Trash2 size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button>
      <Button variant="danger" icon={Trash2} loading={action.busy} disabled={confirm !== org.name} onClick={() => void remove()}>{t(lang, 'superadmin.deletePermanently')}</Button></>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <div className="notice"><Trash2 size={18} aria-hidden="true" /><p>{t(lang, 'superadmin.permanentActionEveryUserTeamOwn')}</p></div>
      <Field label={<>{t(lang, 'superadmin.toConfirmType')}<strong>{org.name}</strong></>}><Input value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" /></Field>
    </div>
  </Modal>;
}

/** Users of one organization: same table, avatar and badges as the Admin "Utilisateurs" page. */
function OrganizationUsersDialog({ lang, onSessionExpired, org, onClose, onChanged }: Props & { org: Organization; onClose: () => void; onChanged: () => void }) {
  const resource = useResource<{ users: ManagedUser[] }>('/superadmin/users?organization_id=' + org.id, onSessionExpired);
  const action = useAction(onSessionExpired);
  const [role, setRole] = useState('all'), [search, setSearch] = useState(''), [roleOf, setRoleOf] = useState<ManagedUser | null>(null), [password, setPassword] = useState<ManagedUser | null>(null);
  const [adding, setAdding] = useState(false);
  useErrorToast(action.error, lang);
  const query = search.trim().toLowerCase();
  const rows = (resource.data?.users || []).filter(u => (role === 'all' || u.role === role) && (u.name + ' ' + u.email).toLowerCase().includes(query));
  const run = async (fn: () => Promise<void>, title: string, detail?: string) => { if (await action.run(fn)) { toast.success(title, detail); resource.reload(); onChanged(); } };

  const columns: Column<ManagedUser>[] = [
    { id: 'user', header: t(lang, 'superadmin.user'), mobile: 'primary', cell: u => <span className="ui-identity"><UserAvatar name={u.name} seed={u.id} size="sm" muted={!u.is_active} /><span><strong>{u.name}</strong><small>{u.email}</small></span></span> },
    { id: 'role', header: t(lang, 'superadmin.role'), cell: u => <RoleBadge role={u.role} lang={lang} /> },
    { id: 'status', header: t(lang, 'superadmin.status'), cell: u => <AccountStatusBadge active={u.is_active} lang={lang} /> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: u => <Menu label={t(lang, 'superadmin.actionsFor') + u.name} items={[
      { label: t(lang, 'superadmin.changeRole'), icon: Settings2, onSelect: () => setRoleOf(u) },
      { label: t(lang, 'superadmin.resetPassword'), icon: KeyRound, onSelect: () => setPassword(u) },
      { label: u.is_active ? t(lang, 'superadmin.deactivate') : t(lang, 'superadmin.activate'), icon: Power, danger: u.is_active, separatorBefore: true,
        onSelect: () => void run(async () => { await managementApi.patch('/superadmin/users/' + u.id, { is_active: !u.is_active }); }, u.is_active ? t(lang, 'superadmin.accountDeactivated') : t(lang, 'superadmin.accountActivated'), u.name) },
      { label: t(lang, 'superadmin.delete'), icon: Trash2, danger: true, onSelect: () => { if (window.confirm(t(lang, 'superadmin.permanentlyDeleteSAccount', { name: u.name })))
        void run(async () => { await managementApi.remove('/superadmin/users/' + u.id); }, t(lang, 'superadmin.accountDeleted'), u.name); } },
    ]} /> },
  ];
  return <Modal size="lg" title={t(lang, 'superadmin.users')} subtitle={org.name} icon={<UsersRound size={20} />} onClose={onClose} busy={action.busy}
    footer={<Button onClick={onClose}>{t(lang, 'superadmin.close')}</Button>}>
    <div className="ui-form">
      <FilterBar count={resource.data ? `${rows.length} ${t(lang, 'superadmin.users2')}` : undefined}
        actions={<Button size="sm" variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>{t(lang, 'superadmin.addAUser')}</Button>}>
        <SearchInput value={search} onChange={setSearch} label={t(lang, 'superadmin.searchUsers')} placeholder={t(lang, 'superadmin.search')} />
        <Select size="sm" aria-label={t(lang, 'superadmin.filterByRole')} value={role} onChange={e => setRole(e.target.value)}
          options={[{ value: 'all', label: t(lang, 'superadmin.allRoles') }, ...ROLES.map(r => ({ value: r, label: roleName(r, lang) }))]} />
      </FilterBar>
      <Card padding="none"><DataTable columns={columns} rows={rows} rowKey={u => u.id} loading={resource.loading && !resource.data} skeletonRows={3} label={t(lang, 'superadmin.users')}
        empty={<EmptyState compact icon={UsersRound} title={t(lang, 'superadmin.noUsers')} description={t(lang, 'superadmin.addAnAdministratorFromTheOrganization')} />} /></Card>
    </div>
    {adding && <AddUserDialog lang={lang} onSessionExpired={onSessionExpired} org={org} onClose={() => setAdding(false)}
      onDone={() => { setAdding(false); resource.reload(); onChanged(); }} />}
    {roleOf && <RoleDialog lang={lang} user={roleOf} busy={action.busy} onClose={() => setRoleOf(null)}
      onSave={next => void run(async () => { await managementApi.patch('/superadmin/users/' + roleOf.id, { role: next }); setRoleOf(null); }, t(lang, 'superadmin.roleChanged'), roleOf.name + ' · ' + roleName(next, lang))} />}
    {password && <ResetPasswordDialog lang={lang} name={password.name} busy={action.busy} onClose={() => setPassword(null)}
      onSave={value => void run(async () => { await managementApi.patch('/superadmin/users/' + password.id, { password: value }); setPassword(null); }, t(lang, 'superadmin.passwordReset'), password.name)} />}
  </Modal>;
}

function RoleDialog({ lang, user, busy, onClose, onSave }: { lang: Lang; user: ManagedUser; busy: boolean; onClose: () => void; onSave: (role: string) => void }) {
  const [value, setValue] = useState(user.role);
  return <Modal size="sm" title={t(lang, 'superadmin.changeRole')} subtitle={user.name} icon={<Settings2 size={20} />} onClose={onClose} busy={busy}
    footer={<><Button onClick={onClose} disabled={busy}>{t(lang, 'superadmin.cancel')}</Button><Button variant="primary" icon={Check} loading={busy} disabled={value === user.role} onClick={() => onSave(value)}>{t(lang, 'superadmin.save')}</Button></>}>
    <Field label={t(lang, 'superadmin.role')}><Select value={value} onChange={e => setValue(e.target.value)} options={ROLES.map(r => ({ value: r, label: roleName(r, lang) }))} /></Field>
  </Modal>;
}

/** Sets a new password for someone else (min 12 characters, as on the server). */
export function ResetPasswordDialog({ lang, name, busy, onClose, onSave }: { lang: Lang; name: string; busy: boolean; onClose: () => void; onSave: (password: string) => void }) {
  const [value, setValue] = useState('');
  return <Modal size="sm" title={t(lang, 'superadmin.resetPassword')} subtitle={name} icon={<KeyRound size={20} />} onClose={onClose} busy={busy}
    footer={<><Button onClick={onClose} disabled={busy}>{t(lang, 'superadmin.cancel')}</Button><Button variant="primary" icon={Check} loading={busy} disabled={value.length < 12} onClick={() => onSave(value)}>{t(lang, 'superadmin.reset')}</Button></>}>
    <Field label={t(lang, 'superadmin.newPassword')} hint={t(lang, 'superadmin.atLeast12CharactersOpenSessions')}>
      <PasswordInput autoComplete="new-password" value={value} onChange={e => setValue(e.target.value)} {...PASSWORD_LABELS(lang)} /></Field>
  </Modal>;
}
