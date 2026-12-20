import { useId, useState } from 'react';
import { Check, Download, Eye, KeyRound, Mail, Pencil, Plus, Power, SearchX, Upload, UserRoundPlus, Users } from 'lucide-react';
import type { Lang } from './types';
import { ApiError } from './api';
import { managementApi, downloadText } from './management-api';
import type { ImportReport, ManagedUser, Team } from './management-types';
import { useAction, useResource } from './hooks/useManagement';
import { useEnterAnimation, useReveal } from './animations';
import {
  Button, Card, CheckCard, Checkbox, ChoiceCards, DataTable, EmptyState, ErrorNotice, Field, FilterBar, FormSection, IconButton, Input,
  LoadingState, Menu, Modal, PageHeader, PasswordInput, SearchInput, Select, StatusBadge, Switch, TextArea, useErrorToast, useToast, type Column,
} from './components/ui';
import { parseServerDate } from './components/shared/audit';
import './users.css';
import { AccountStatusBadge, LevelBadge, ROLES, RoleBadge, TeamBadge, UserAvatar, levelName, roleName } from './components/shared';
import { t } from './i18n';
import { UI_LANGUAGES, languageLabel } from './languages';

type Props = { lang: Lang; onSessionExpired: () => void };
type Draft = Partial<ManagedUser> & { password?: string };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const langName = (code?: string) => languageLabel(code || 'fr');

export function UsersPage({ lang, onSessionExpired }: Props) {
  const users = useResource<{ users: ManagedUser[] }>('/admin/users', onSessionExpired);
  const teams = useResource<{ teams: Team[] }>('/admin/teams', onSessionExpired);
  const action = useAction(onSessionExpired);
  const toasts = useToast();
  const [search, setSearch] = useState(''), [role, setRole] = useState('all'), [team, setTeam] = useState('all'), [status, setStatus] = useState('all'), [language, setLanguage] = useState('all');
  const [editing, setEditing] = useState<{ user: ManagedUser | null } | null>(null), [details, setDetails] = useState<ManagedUser | null>(null), [importing, setImporting] = useState(false);
  const teamList = teams.data?.teams || [];
  const supervised = (user: ManagedUser) => user.role === 'user' ? [] : teamList.filter(t => t.manager_ids?.includes(user.id));

  const all = users.data?.users || [];
  const query = search.trim().toLowerCase();
  const rows = all.filter(u => (role === 'all' || u.role === role)
    && (status === 'all' || (status === 'active') === u.is_active)
    && (language === 'all' || u.lang === language)
    && (team === 'all' || (team === 'none' ? !u.team_id : u.team_id === Number(team) || supervised(u).some(t => t.id === Number(team))))
    && (u.name + ' ' + u.email).toLowerCase().includes(query));
  const filtered = !!query || role !== 'all' || team !== 'all' || status !== 'all' || language !== 'all';
  const resetFilters = () => { setSearch(''); setRole('all'); setTeam('all'); setStatus('all'); setLanguage('all'); };
  const openEditor = (user: ManagedUser | null) => { setEditing({ user }); action.setError(null); };

  async function toggle(user: ManagedUser) {
    const activate = !user.is_active;
    if (!activate && !window.confirm(t(lang, 'users.deactivateSAccountTheirHistoryIs', { name: user.name }))) return;
    if (await action.run(async () => { await managementApi.patch('/admin/users/' + user.id, { is_active: activate }); users.reload(); }))
      toasts.success(activate ? t(lang, 'users.accountReactivated') : t(lang, 'users.accountDeactivated'), user.name);
  }
  async function resetPassword(user: ManagedUser) {
    if (!window.confirm(t(lang, 'users.sendAPasswordResetLinkTo', { email: user.email }))) return;
    if (await action.run(async () => { await managementApi.post('/password-reset/request', { email: user.email }); }))
      toasts.success(t(lang, 'users.resetLinkSent'), user.email);
  }

  const columns: Column<ManagedUser>[] = [
    { id: 'user', header: t(lang, 'users.user'), mobile: 'primary', cell: u => <span className="ui-identity">
      <UserAvatar name={u.name} seed={u.id} muted={!u.is_active} /><span><strong>{u.name}</strong><small>{u.email}</small></span></span> },
    { id: 'role', header: t(lang, 'users.role'), cell: u => <RoleBadge role={u.role} lang={lang} /> },
    { id: 'teams', header: t(lang, 'users.teamS'), mobile: 'full', cell: u => {
      const member = teamList.find(t => t.id === u.team_id), managed = supervised(u);
      return <span className="ui-chips">
        {member && <TeamBadge name={member.name} title={t(lang, 'users.memberTeam')} />}
        {managed.map(team => <TeamBadge key={team.id} name={team.name} supervised title={t(lang, 'users.supervisedTeam')} />)}
        {!member && !managed.length && <span className="ui-muted">{t(lang, 'users.noTeam')}</span>}
      </span>;
    } },
    { id: 'status', header: t(lang, 'users.status'), cell: u => <AccountStatusBadge active={u.is_active} lang={lang} /> },
    { id: 'login', header: t(lang, 'users.lastLogin'), cell: u => u.last_login
      ? <span className="ui-muted">{parseServerDate(u.last_login).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      : <span className="ui-muted">{t(lang, 'users.never')}</span> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: u => <span className="users-actions">
      <IconButton icon={Pencil} size="sm" className="ui-reveal-on-hover" label={t(lang, 'users.edit') + u.name} onClick={() => openEditor(u)} />
      <Menu label={t(lang, 'users.actionsFor') + u.name} items={[
        { label: t(lang, 'users.edit2'), icon: Pencil, onSelect: () => openEditor(u) },
        { label: t(lang, 'users.viewDetails'), icon: Eye, onSelect: () => setDetails(u) },
        { label: t(lang, 'users.resetPassword'), icon: KeyRound, disabled: !u.is_active, onSelect: () => void resetPassword(u) },
        { label: u.is_active ? t(lang, 'users.deactivate') : t(lang, 'users.reactivate'), icon: Power, danger: u.is_active, separatorBefore: true, onSelect: () => void toggle(u) },
      ]} />
    </span> },
  ];

  const empty = !all.length
    ? <EmptyState icon={UserRoundPlus} title={t(lang, 'users.noUsersYet')} description={t(lang, 'users.createTheFirstAccountOrImport')}
        action={<Button variant="primary" icon={Plus} onClick={() => openEditor(null)}>{t(lang, 'users.createAccount')}</Button>} />
    : team !== 'all' && !query && role === 'all' && status === 'all' && language === 'all'
      ? <EmptyState icon={Users} title={t(lang, 'users.noUsersInThisTeam')} description={t(lang, 'users.assignPeopleToThisTeamFrom')}
          action={<Button onClick={resetFilters}>{t(lang, 'users.showAllUsers')}</Button>} />
      : <EmptyState icon={SearchX} title={t(lang, 'users.noResults')} description={t(lang, 'users.noUserMatchesTheseCriteria')}
          action={<Button onClick={resetFilters}>{t(lang, 'users.resetFilters')}</Button>} />;

  useErrorToast(editing || importing ? null : action.error, lang);
  const page = useReveal<HTMLDivElement>([users.data]);
  const option = (value: string, label: string) => ({ value, label });

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'eyebrow.peopleAccess')} title={t(lang, 'users.users')} description={t(lang, 'users.manageAccessRolesAndTeams')}
      actions={<>
        <Button icon={Upload} onClick={() => { setImporting(true); action.setError(null); }}>{t(lang, 'users.importCsv')}</Button>
        <Button variant="primary" icon={Plus} onClick={() => openEditor(null)}>{t(lang, 'users.createAccount')}</Button>
      </>} />


    <FilterBar count={users.data ? t(lang, 'users.count', { count: rows.length }) : undefined}>
      <SearchInput value={search} onChange={setSearch} label={t(lang, 'users.searchUsers')} placeholder={t(lang, 'users.searchANameOrEmail')} />
      <Select size="sm" aria-label={t(lang, 'users.filterByRole')} value={role} onChange={e => setRole(e.target.value)}
        options={[option('all', t(lang, 'users.allRoles')), ...ROLES.map(r => option(r, roleName(r, lang)))]} />
      <Select size="sm" aria-label={t(lang, 'users.filterByTeam')} value={team} onChange={e => setTeam(e.target.value)}
        options={[option('all', t(lang, 'users.allTeams')), option('none', t(lang, 'users.noTeam')), ...teamList.map(t => option(String(t.id), t.name))]} />
      <Select size="sm" aria-label={t(lang, 'users.accountStatus')} value={status} onChange={e => setStatus(e.target.value)}
        options={[option('all', t(lang, 'users.allStatuses')), option('active', t(lang, 'users.active')), option('inactive', t(lang, 'users.inactive'))]} />
      <Select size="sm" aria-label={t(lang, 'users.filterByLanguage')} value={language} onChange={e => setLanguage(e.target.value)}
        options={[option('all', t(lang, 'users.allLanguages')), ...UI_LANGUAGES.map(l => option(l.code, l.label))]} />
    </FilterBar>

    {users.loading && !users.data && <LoadingState label={t(lang, 'users.loading')} />}
    {users.error != null && <ErrorNotice error={users.error} lang={lang}><Button size="sm" onClick={users.reload}>{t(lang, 'users.retry')}</Button></ErrorNotice>}

    {users.data && <Card padding="none">
      <DataTable columns={columns} rows={rows} rowKey={u => u.id} rowClassName={u => !u.is_active && 'is-inactive'} empty={empty} label={t(lang, 'users.users')}
        footer={filtered && <>{t(lang, 'users.ofUsers', { length: rows.length, length2: all.length })} · <button type="button" onClick={resetFilters}>{t(lang, 'users.resetFilters')}</button></>} />
    </Card>}

    {editing && <UserDialog lang={lang} user={editing.user} teams={teamList} onSessionExpired={onSessionExpired} onClose={() => setEditing(null)}
      onSaved={(saved, created, supervisionFailed) => {
        setEditing(null); users.reload(); teams.reload();
        if (supervisionFailed) action.setError(new ApiError(422, t(lang, 'users.theAccountWasSavedButSome')));
        if (created) toasts.success(t(lang, 'users.accountCreated'), t(lang, 'users.invitationSentTo') + saved.email);
        else toasts.success(t(lang, 'users.accountUpdated'), saved.name);
      }} />}
    {details && <DetailsDialog lang={lang} user={details} member={teamList.find(t => t.id === details.team_id)} supervised={supervised(details)}
      onClose={() => setDetails(null)} onEdit={() => { openEditor(details); setDetails(null); }} />}
    {importing && <ImportDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setImporting(false)}
      onImported={count => { users.reload(); toasts.success(t(lang, 'users.accountsCreated', { count })); }} />}

  </div>;
}

function UserDialog({ lang, user, teams, onSessionExpired, onClose, onSaved }: {
  lang: Lang; user: ManagedUser | null; teams: Team[]; onSessionExpired: () => void; onClose: () => void;
  onSaved: (user: ManagedUser, created: boolean, supervisionFailed: boolean) => void;
}) {
  const action = useAction(onSessionExpired);
  const [draft, setDraft] = useState<Draft>(() => user ? { ...user, password: '' } : { name: '', email: '', role: 'user', lang: '' as Lang, team_id: null, is_active: true, password: '' });
  const [managed, setManaged] = useState<number[]>(() => user ? teams.filter(t => t.manager_ids?.includes(user.id)).map(t => t.id) : []);
  const set = (patch: Draft) => setDraft(current => ({ ...current, ...patch }));
  const valid = !!draft.name?.trim() && EMAIL.test(draft.email?.trim() || '') && (!draft.password || draft.password.length >= 8);
  const isManager = draft.role === 'manager';
  const supervision = useEnterAnimation<HTMLDivElement>(isManager, 'drop');
  const formId = useId();
  const roleHelp: Record<string, string> = {
    user: t(lang, 'users.followsTheTrainingAssignedAtTheir'),
    manager: t(lang, 'users.followsTheirOwnTrainingAndOversees'),
    admin: t(lang, 'users.fullAccessToTheOrganizationA'),
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (user && (user.role !== draft.role || user.team_id !== draft.team_id) && !window.confirm(t(lang, 'users.confirmThisRoleOrTeamChange'))) return;
    let saved: ManagedUser | null = null;
    await action.run(async () => {
      const payload = { name: draft.name, email: draft.email, role: draft.role, ...(draft.lang ? { ui_lang: draft.lang } : {}), team_id: draft.team_id, is_active: draft.is_active, ...(draft.password ? { password: draft.password } : {}) };
      saved = user ? (await managementApi.patch<{ user: ManagedUser }>('/admin/users/' + user.id, payload)).user
        : (await managementApi.post<{ user: ManagedUser }>('/admin/users', payload)).user;
    });
    if (!saved) return;
    const account: ManagedUser = saved;
    // Supervision lives on the team (manager_ids), exactly as on the Teams page; only changed teams are saved.
    // The account is already saved at this point, so a failure here must not leave the dialog re-creating it.
    let supervisionFailed = false;
    if (isManager && draft.is_active) {
      for (const team of teams) {
        const had = team.manager_ids.includes(account.id), wants = managed.includes(team.id);
        if (had === wants) continue;
        try { await managementApi.patch('/admin/teams/' + team.id, { name: team.name, level: team.level, manager_ids: wants ? [...team.manager_ids, account.id] : team.manager_ids.filter(m => m !== account.id) }); }
        catch (e) { if (e instanceof ApiError && e.status === 401) { onSessionExpired(); return; } supervisionFailed = true; }
      }
    }
    onSaved(account, !user, supervisionFailed);
  }

  return <Modal title={user ? t(lang, 'users.editAccount') : t(lang, 'users.createAccount')}
    subtitle={user ? user.email : t(lang, 'users.addAUserToYourOrganization')}
    icon={user ? <UserAvatar name={user.name} seed={user.id} size="lg" /> : <UserRoundPlus size={20} />}
    onClose={onClose} busy={action.busy}
    footer={<>
      <Button disabled={action.busy} onClick={onClose}>{t(lang, 'users.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{user ? t(lang, 'users.save') : t(lang, 'users.createAccount2')}</Button>
    </>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'users.details')}>
        <div className="ui-cols-2">
          <Field label={t(lang, 'users.fullName')}><Input required value={draft.name} onChange={e => set({ name: e.target.value })} placeholder={t(lang, 'generic.sampleName')} /></Field>
          <Field label={t(lang, 'users.workEmail')} error={draft.email && !EMAIL.test(draft.email.trim()) ? t(lang, 'users.invalidEmailAddress') : undefined}>
            <Input type="email" required value={draft.email} onChange={e => set({ email: e.target.value })} placeholder="nom@entreprise.com" /></Field>
        </div>
      </FormSection>

      <FormSection title={t(lang, 'users.access')}>
        <ChoiceCards name={formId + '-role'} label={t(lang, 'users.role')} value={(draft.role || 'user') as typeof ROLES[number]} onChange={r => set({ role: r })}
          options={ROLES.map(r => ({ value: r, title: roleName(r, lang), description: roleHelp[r] }))} />
        <Field label={t(lang, 'users.language')} hint={t(lang, 'users.interfaceEmailsAndCertificates')}>
          <Select value={draft.lang} onChange={e => set({ lang: e.target.value as Lang })} options={[...(user ? [] : [{ value: '', label: t(lang, 'users.organizationDefaultLanguage') }]), ...UI_LANGUAGES.map(l => ({ value: l.code, label: l.label }))]} />
        </Field>
      </FormSection>

      <FormSection title={t(lang, 'users.organization')}>
        <Field label={t(lang, 'users.memberTeam')} optional={draft.role === 'admin' ? t(lang, 'users.optional') : undefined}
          hint={draft.role === 'admin' ? t(lang, 'users.onlyNeededIfTheAdministratorAlso')
            : t(lang, 'users.determinesTheTrainingThisPersonTakes')}>
          <Select value={draft.team_id || ''} onChange={e => set({ team_id: e.target.value ? Number(e.target.value) : null })}
            options={[{ value: '', label: t(lang, 'users.noTeam') }, ...teams.map(t => ({ value: t.id, label: `${t.name} · ${levelName(t.level, lang)}` }))]} />
        </Field>
        {isManager && <div className="ui-inset" ref={supervision}>
          <div><span className="ui-label">{t(lang, 'users.supervisedTeams')}</span>
            <p className="ui-hint">{t(lang, 'users.theManagerTracksTheseTeamsAnd')}</p></div>
          {!draft.is_active && <p className="ui-hint ui-hint-warning">{t(lang, 'users.activateTheAccountToAssignSupervised')}</p>}
          {teams.length ? <div className="ui-cols-2">{teams.map(t => <CheckCard key={t.id} checked={managed.includes(t.id)} disabled={!draft.is_active} aside={<LevelBadge level={t.level} lang={lang} />}
            onChange={checked => setManaged(list => checked ? [...list, t.id] : list.filter(id => id !== t.id))}>{t.name}</CheckCard>)}</div>
            : <p className="ui-hint">{t(lang, 'users.noTeamsYetCreateThemOn')}</p>}
        </div>}
      </FormSection>

      <FormSection title={t(lang, 'users.security')}>
        <Field label={user ? t(lang, 'users.newPassword') : t(lang, 'users.initialPassword')} optional={t(lang, 'users.optional')}
          error={draft.password && draft.password.length < 8 ? t(lang, 'users.atLeast8Characters') : undefined}
          hint={user ? t(lang, 'users.leaveBlankToKeepTheCurrent') : t(lang, 'users.leaveBlankToSendASecure')}>
          <PasswordInput autoComplete="new-password" minLength={8} value={draft.password} onChange={e => set({ password: e.target.value })}
            showLabel={t(lang, 'users.showPassword')} hideLabel={t(lang, 'users.hidePassword')} />
        </Field>
        <Switch checked={!!draft.is_active} onChange={checked => set({ is_active: checked })} label={t(lang, 'users.activeAccount')}
          description={t(lang, 'users.anInactiveAccountCannotSignIn')} />
      </FormSection>
    </form>
  </Modal>;
}

function DetailsDialog({ lang, user, member, supervised, onClose, onEdit }: { lang: Lang; user: ManagedUser; member?: Team; supervised: Team[]; onClose: () => void; onEdit: () => void }) {
  const none = <span className="ui-muted">{t(lang, 'users.noTeam')}</span>;
  const rows: [string, React.ReactNode][] = [
    [t(lang, 'users.role'), <RoleBadge role={user.role} lang={lang} />],
    [t(lang, 'users.status'), <AccountStatusBadge active={user.is_active} lang={lang} />],
    [t(lang, 'users.language'), langName(user.lang)],
    [t(lang, 'users.memberTeam'), member ? <TeamBadge name={member.name} /> : none],
    ...(user.role !== 'user' ? [[t(lang, 'users.supervisedTeams'), supervised.length
      ? <span className="ui-chips">{supervised.map(t => <TeamBadge key={t.id} name={t.name} supervised />)}</span> : <span className="ui-muted">—</span>] as [string, React.ReactNode]] : []),
    [t(lang, 'users.created'), user.created_at ? parseServerDate(user.created_at).toLocaleDateString(lang, { dateStyle: 'long' }) : '—'],
    [t(lang, 'users.lastLogin'), user.last_login ? parseServerDate(user.last_login).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' }) : t(lang, 'users.never')],
  ];
  return <Modal title={user.name} subtitle={user.email} icon={<UserAvatar name={user.name} seed={user.id} size="lg" />} onClose={onClose}
    footer={<><Button onClick={onClose}>{t(lang, 'users.close')}</Button><Button variant="primary" icon={Pencil} onClick={onEdit}>{t(lang, 'users.edit2')}</Button></>}>
    <dl className="ui-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </Modal>;
}

function ImportDialog({ lang, onSessionExpired, onClose, onImported }: { lang: Lang; onSessionExpired: () => void; onClose: () => void; onImported: (count: number) => void }) {
  const action = useAction(onSessionExpired);
  const [csv, setCsv] = useState(''), [report, setReport] = useState<ImportReport | null>(null), [partial, setPartial] = useState(false);
  const blocked = action.busy || !csv || !report?.valid?.length || (!partial && !!report?.errors?.length);
  const validate = () => void action.run(async () => setReport(await managementApi.post<ImportReport>('/admin/users/import', { csv, dry_run: true, allow_partial: partial })));
  const create = () => void action.run(async () => {
    const result = await managementApi.post<ImportReport>('/admin/users/import', { csv, dry_run: false, allow_partial: partial });
    setReport(result); if (result.created) { setCsv(''); onImported(result.created); }
  });
  return <Modal size="lg" title={t(lang, 'users.importUsers')} subtitle={t(lang, 'users.validateRowsBeforeCreatingAccounts')} icon={<Upload size={20} />} onClose={onClose} busy={action.busy}
    footer={<>
      <Button onClick={onClose} disabled={action.busy}>{t(lang, 'users.close')}</Button>
      {report ? <Button variant="primary" icon={Check} disabled={blocked} onClick={create}>{t(lang, 'users.createValidatedAccounts')}</Button>
        : <Button variant="primary" icon={Check} disabled={!csv || action.busy} onClick={validate}>{t(lang, 'users.validateRows')}</Button>}
    </>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <div className="ui-page-actions">
        <Button icon={Download} onClick={() => downloadText('waresens-users-template.csv', 'name,email,role,team_id,lang\nCamille Martin,camille@example.invalid,user,,fr\n', 'text/csv')}>{t(lang, 'users.csvTemplate')}</Button>
        <label className="ui-button ui-button-secondary ui-button-md"><Upload size={16} aria-hidden="true" />{t(lang, 'users.openFile')}
          <input type="file" accept=".csv,text/csv" hidden onChange={async e => { const file = e.target.files?.[0]; if (file) { setCsv(await file.text()); setReport(null); } }} /></label>
      </div>
      <Field label={t(lang, 'users.csvData')} hint={t(lang, 'users.columnsNameEmailRoleTeamId')}>
        <TextArea mono rows={8} value={csv} onChange={e => { setCsv(e.target.value); setReport(null); }} placeholder="name,email,role,team_id,lang" />
      </Field>
      {report && <Card padding="md" className="users-import-report">
        <div className="ui-chips">
          <StatusBadge tone="success">{report.valid?.length || 0} {t(lang, 'users.validRows')}</StatusBadge>
          {!!report.errors?.length && <StatusBadge tone="danger">{report.errors.length} {t(lang, 'users.errors')}</StatusBadge>}
          {!!report.created && <StatusBadge tone="success">{report.created} {t(lang, 'users.accountsCreated2')}</StatusBadge>}
        </div>
        {report.errors?.map((err, i) => <p className="ui-hint ui-hint-error" key={i}>{t(lang, 'users.row')} {err.row} : {err.message}</p>)}
        {!!report.errors?.length && <Checkbox checked={partial} onChange={setPartial}>{t(lang, 'users.importValidRowsOnly')}</Checkbox>}
      </Card>}
      <p className="ui-hint users-import-note"><Mail size={13} aria-hidden="true" />{t(lang, 'users.eachImportedPersonReceivesAnInvitation')}</p>
    </div>
  </Modal>;
}

