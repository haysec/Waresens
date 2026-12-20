import { useEffect, useId, useState } from 'react';
import { Check, Layers, Network, Pencil, Plus, SearchX, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import type { Lang } from './types';
import type { DashboardData, ManagedUser, Team } from './management-types';
import { managementApi } from './management-api';
import { useAction, useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import {
  Button, Card, CheckCard, ChoiceCards, EmptyState, ErrorNotice, Field, FilterBar, FormSection, IconTile, Input, LoadingState,
  Menu, Modal, PageHeader, ProgressBar, SearchInput, Select, Stat, useErrorToast, useToast,
} from './components/ui';
import { CourseLevelBadge, LEVELS, PeopleList, levelName } from './components/shared';
import './teams.css';
import { t } from './i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
type Section = 'info' | 'level' | 'managers' | 'members';
type Editing = { team: Team | null; section: Section };

export function TeamsPage({ lang, onSessionExpired }: Props) {
  const teams = useResource<{ teams: Team[] }>('/admin/teams', onSessionExpired);
  const users = useResource<{ users: ManagedUser[] }>('/admin/users', onSessionExpired);
  // Read-only: the dashboard already computes each team's average completion.
  const dashboard = useResource<DashboardData>('/admin/dashboard', onSessionExpired);
  const action = useAction(onSessionExpired);
  const toasts = useToast();
  const [search, setSearch] = useState(''), [level, setLevel] = useState('all'), [manager, setManager] = useState('all');
  const [editing, setEditing] = useState<Editing | null>(null);

  const allTeams = teams.data?.teams || [], allUsers = users.data?.users || [];
  const nameOf = (id: number) => allUsers.find(u => u.id === id)?.name || '—';
  const completionOf = (id: number) => dashboard.data?.teams.find(t => t.id === id)?.completion_rate;
  const managerOptions = allUsers.filter(u => allTeams.some(t => t.manager_ids.includes(u.id)));
  const query = search.trim().toLowerCase();
  const rows = allTeams.filter(t => t.name.toLowerCase().includes(query)
    && (level === 'all' || t.level === Number(level))
    && (manager === 'all' || (manager === 'none' ? !t.manager_ids.length : t.manager_ids.includes(Number(manager)))));
  const filtered = !!query || level !== 'all' || manager !== 'all';
  const resetFilters = () => { setSearch(''); setLevel('all'); setManager('all'); };
  const open = (team: Team | null, section: Section = 'info') => { action.setError(null); setEditing({ team, section }); };

  async function remove(team: Team) {
    if (!window.confirm(t(lang, 'teams.deleteTheTeamUserAccountsAre', { name: team.name }))) return;
    if (await action.run(async () => { await managementApi.remove('/admin/teams/' + team.id); teams.reload(); }))
      toasts.success(t(lang, 'teams.teamDeleted'), team.name);
  }

  useErrorToast(editing ? null : action.error, lang);
  const page = useReveal<HTMLDivElement>([teams.data]);
  const option = (value: string, label: string) => ({ value, label });

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'eyebrow.peopleTeams')} title={t(lang, 'teams.teams')}
      description={t(lang, 'teams.organizeYourMembersManagersAndTraining')}
      actions={<Button variant="primary" icon={Plus} onClick={() => open(null)}>{t(lang, 'teams.createTeam')}</Button>} />


    <FilterBar count={teams.data ? t(lang, 'teams.count', { count: rows.length }) : undefined}>
      <SearchInput value={search} onChange={setSearch} label={t(lang, 'teams.searchTeams')} placeholder={t(lang, 'teams.searchATeam')} />
      <Select size="sm" aria-label={t(lang, 'teams.filterByLevel')} value={level} onChange={e => setLevel(e.target.value)}
        options={[option('all', t(lang, 'teams.allLevels')), ...LEVELS.map(n => option(String(n), levelName(n, lang)))]} />
      <Select size="sm" aria-label={t(lang, 'teams.filterByManager')} value={manager} onChange={e => setManager(e.target.value)}
        options={[option('all', t(lang, 'teams.allManagers')), option('none', t(lang, 'teams.noManager')), ...managerOptions.map(u => option(String(u.id), u.name))]} />
    </FilterBar>

    {teams.loading && !teams.data && <LoadingState label={t(lang, 'teams.loading')} />}
    {teams.error != null && <ErrorNotice error={teams.error} lang={lang}><Button size="sm" onClick={teams.reload}>{t(lang, 'teams.retry')}</Button></ErrorNotice>}

    {teams.data && (rows.length ? <div className="ui-card-grid">{rows.map(team => <TeamCard key={team.id} team={team} lang={lang} completion={completionOf(team.id)}
      managers={team.manager_ids.map(id => ({ id, name: nameOf(id) }))} onOpen={section => open(team, section)} onDelete={() => void remove(team)} />)}</div>
      : <Card padding="none">{!allTeams.length
        ? <EmptyState icon={Network} title={t(lang, 'teams.noTeamsYet')} description={t(lang, 'teams.createATeamToAssignThe')}
            action={<Button variant="primary" icon={Plus} onClick={() => open(null)}>{t(lang, 'teams.createTeam')}</Button>} />
        : <EmptyState icon={SearchX} title={t(lang, 'teams.noResults')} description={t(lang, 'teams.noTeamMatchesTheseCriteria')}
            action={filtered && <Button onClick={resetFilters}>{t(lang, 'teams.resetFilters')}</Button>} />}</Card>)}

    {editing && <TeamDialog lang={lang} team={editing.team} section={editing.section} users={allUsers} teams={allTeams} onSessionExpired={onSessionExpired} onClose={() => setEditing(null)}
      onSaved={(name, created, failedMembers) => {
        setEditing(null); teams.reload(); users.reload(); dashboard.reload();
        toasts.success(created ? t(lang, 'teams.teamCreated') : t(lang, 'teams.teamUpdated'),
          t(lang, 'teams.theCoursesOfItsLevelAre', { name }));
        if (failedMembers) toasts.warning(t(lang, 'teams.someMembersWereNotUpdated'), t(lang, 'teams.failureSRetryFromTheUsers', { failedMembers }));
      }} />}

  </div>;
}

function TeamCard({ team, lang, completion, managers, onOpen, onDelete }: {
  team: Team; lang: Lang; completion?: number; managers: { id: number; name: string }[]; onOpen: (section: Section) => void; onDelete: () => void;
}) {
  const members = team.members_count || 0;
  return <Card as="article" padding="md" interactive className="team-card" data-reveal aria-label={team.name}>
    <header className="team-card-head">
      <IconTile icon={Users} />
      <div className="team-card-title"><h2>{team.name}</h2><CourseLevelBadge level={team.level} lang={lang} /></div>
      <Menu label={t(lang, 'teams.actionsFor') + team.name} items={[
        { label: t(lang, 'teams.edit'), icon: Pencil, onSelect: () => onOpen('info') },
        { label: t(lang, 'teams.manageMembers'), icon: Users, onSelect: () => onOpen('members') },
        { label: t(lang, 'teams.manageManagers'), icon: ShieldCheck, onSelect: () => onOpen('managers') },
        { label: t(lang, 'teams.changeLevel'), icon: Layers, onSelect: () => onOpen('level') },
        { label: t(lang, 'teams.delete'), icon: Trash2, danger: true, separatorBefore: true, onSelect: onDelete },
      ]} />
    </header>

    <div className="ui-stats">
      <Stat label={t(lang, 'teams.members')} value={members} />
      <Stat label={t(lang, 'teams.assignedCourses')} value={team.courses_count ?? 0} />
    </div>

    <div className="team-card-progress">
      <div><span>{t(lang, 'teams.averageProgress')}</span><b>{members && completion != null ? Math.round(completion) + '%' : '—'}</b></div>
      <ProgressBar size="md" animate value={members && completion != null ? completion : null} tone={(completion || 0) >= 80 ? 'success' : 'primary'}
        label={team.name + ' — ' + t(lang, 'teams.averageProgress2')} />
    </div>

    <div className="team-card-managers">
      <span className="team-card-label">{t(lang, 'generic.managers')}{managers.length > 0 && <b>{managers.length}</b>}</span>
      <PeopleList people={managers} empty={t(lang, 'teams.noManager2')}
        action={<Button variant="ghost" size="sm" icon={Plus} onClick={() => onOpen('managers')}>{t(lang, 'teams.add')}</Button>} />
    </div>
  </Card>;
}

function TeamDialog({ lang, team, section, users, teams, onSessionExpired, onClose, onSaved }: {
  lang: Lang; team: Team | null; section: Section; users: ManagedUser[]; teams: Team[]; onSessionExpired: () => void; onClose: () => void;
  onSaved: (name: string, created: boolean, failedMembers: number) => void;
}) {
  const action = useAction(onSessionExpired);
  const formId = useId();
  const [name, setName] = useState(team?.name || ''), [teamLevel, setTeamLevel] = useState(String(team?.level || 1));
  const [managerIds, setManagerIds] = useState<number[]>(team?.manager_ids || []);
  const initialMembers = team ? users.filter(u => u.team_id === team.id).map(u => u.id) : [];
  const [memberIds, setMemberIds] = useState<number[]>(initialMembers);
  const eligibleManagers = users.filter(u => ['manager', 'admin'].includes(u.role) && u.is_active);
  const candidates = users.filter(u => u.is_active || initialMembers.includes(u.id));
  const teamName = (id: number) => teams.find(t => t.id === id)?.name;
  const toggle = (list: number[], id: number, on: boolean) => on ? [...list, id] : list.filter(x => x !== id);

  // "Gérer les managers", "Changer le niveau"… open the same form scrolled to the relevant section.
  useEffect(() => {
    if (section === 'info') return;
    const target = document.getElementById(formId + '-' + section);
    target?.scrollIntoView?.({ block: 'start' });
    target?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
  }, [formId, section]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const added = memberIds.filter(id => !initialMembers.includes(id)), removed = initialMembers.filter(id => !memberIds.includes(id));
    const moved = added.filter(id => users.find(u => u.id === id)?.team_id != null).length;
    if (moved && !window.confirm(t(lang, 'teams.memberSWillLeaveTheirCurrent', { moved }))) return;
    let saved: Team | null = null;
    await action.run(async () => {
      const payload = { name: name.trim(), level: Number(teamLevel), manager_ids: managerIds };
      saved = team ? (await managementApi.patch<{ team: Team }>('/admin/teams/' + team.id, payload)).team
        : (await managementApi.post<{ team: Team }>('/admin/teams', payload)).team;
    });
    if (!saved) return;
    const savedTeam: Team = saved;
    // Membership is the user's team_id, changed through the existing user API, one account at a time.
    let failed = 0;
    for (const [ids, teamId] of [[added, savedTeam.id], [removed, null]] as const)
      for (const id of ids) {
        try { await managementApi.patch('/admin/users/' + id, { team_id: teamId }); }
        catch { failed += 1; }
      }
    onSaved(savedTeam.name, !team, failed);
  }

  const levelHelp: Record<number, string> = {
    1: t(lang, 'teams.essentialCourses'),
    2: t(lang, 'teams.essentialReinforced'),
    3: t(lang, 'teams.essentialReinforcedAdvanced'),
  };

  return <Modal title={team ? t(lang, 'teams.editTeam') : t(lang, 'teams.createTeam')}
    subtitle={team ? team.name : t(lang, 'teams.membersAndManagersAutomaticallyReceiveThe')}
    icon={<Network size={20} />} onClose={onClose} busy={action.busy}
    footer={<>
      <Button disabled={action.busy} onClick={onClose}>{t(lang, 'teams.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!name.trim()}>{team ? t(lang, 'teams.save') : t(lang, 'teams.createTeam2')}</Button>
    </>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'teams.details')}>
        <Field label={t(lang, 'teams.teamName')}><Input required value={name} onChange={e => setName(e.target.value)} placeholder={t(lang, 'teams.eGDevelopers')} /></Field>
      </FormSection>

      <div id={formId + '-level'}><FormSection title={t(lang, 'teams.training')}>
        <ChoiceCards name={formId + '-level-choice'} label={t(lang, 'teams.trainingLevel')} value={teamLevel} onChange={setTeamLevel}
          options={LEVELS.map(n => ({ value: String(n), title: levelName(n, lang), description: levelHelp[n] }))} />
      </FormSection></div>

      <div id={formId + '-managers'}><FormSection title={t(lang, 'teams.supervision')}>
        <p className="ui-hint">{t(lang, 'teams.aManagerSupervisesTheTeamWithout')}</p>
        {eligibleManagers.length ? <div className="ui-cols-2">{eligibleManagers.map(u => <CheckCard key={u.id} checked={managerIds.includes(u.id)} description={u.email}
          onChange={on => setManagerIds(list => toggle(list, u.id, on))}>{u.name}</CheckCard>)}</div>
          : <p className="ui-hint">{t(lang, 'teams.noActiveManagerGiveSomeoneThe')}</p>}
      </FormSection></div>

      <div id={formId + '-members'}><FormSection title={t(lang, 'teams.members2')}>
        <p className="ui-hint">{t(lang, 'teams.optionalAPersonBelongsToOne')}</p>
        {candidates.length ? <div className="ui-cols-2 team-members">{candidates.map(u => {
          const current = u.team_id != null && u.team_id !== team?.id ? teamName(u.team_id) : null;
          return <CheckCard key={u.id} checked={memberIds.includes(u.id)} onChange={on => setMemberIds(list => toggle(list, u.id, on))}
            description={current ? t(lang, 'teams.currently') + current : u.email}>{u.name}</CheckCard>;
        })}</div> : <EmptyState compact icon={UserPlus} title={t(lang, 'teams.noUsersYet')} description={t(lang, 'teams.createAccountsOnTheUsersPage')} />}
      </FormSection></div>
    </form>
  </Modal>;
}
