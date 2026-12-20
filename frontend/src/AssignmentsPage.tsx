import { useEffect, useId, useState } from 'react';
import { CalendarClock, CalendarDays, Check, GitBranch, Layers, Network, Plus, RotateCcw, SearchX, Trash2, UserRound } from 'lucide-react';
import type { Lang } from './types';
import type { Assignment, Course, CourseException, ManagedUser, Team } from './management-types';
import { managementApi } from './management-api';
import { useAction, useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import {
  Badge, Button, Card, CardHeader, CheckCard, ChoiceCards, DataTable, EmptyState, ErrorNotice, Field, FilterBar, FormSection, Input,
  Menu, Modal, PageHeader, SearchInput, Select, StatusBadge, Switch, useErrorToast, useToast, type Column,
} from './components/ui';
import { CourseLevelBadge, TeamBadge, UserAvatar, levelName } from './components/shared';
import { parseServerDate } from './components/shared/audit';
import { categoryName } from './CourseEditor';
import './assignments.css';
import { t } from './i18n';

type Props = { lang: Lang; onSessionExpired: () => void };
type AssignmentDraft = { id?: number; course_id: number; team_ids: number[]; is_mandatory: boolean; deadline: string; focus?: 'deadline' | 'team' };
type ExceptionDraft = { target: 'team' | 'user'; target_id: number; course_id: number; mode: 'include' | 'exclude' };

const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const deadlineDate = (value: string) => new Date(value + 'T12:00:00');
const option = (value: string, label: string) => ({ value, label });

/** "Échéances et exceptions": team deadlines on level-based courses, and one-off additions/removals.
 *  Data comes from the organization scope; roles differ only by data and permissions. */
export function AssignmentsPage({ lang, onSessionExpired }: Props) {
  const assignments = useResource<{ assignments: Assignment[] }>('/admin/assignments', onSessionExpired);
  const exceptions = useResource<{ exceptions: CourseException[] }>('/admin/exceptions', onSessionExpired);
  const courses = useResource<{ courses: Course[] }>('/admin/courses', onSessionExpired);
  const teams = useResource<{ teams: Team[] }>('/admin/teams', onSessionExpired);
  const users = useResource<{ users: ManagedUser[] }>('/admin/users', onSessionExpired);
  const action = useAction(onSessionExpired);
  const toasts = useToast();
  const [assignmentDraft, setAssignmentDraft] = useState<AssignmentDraft | null>(null);
  const [exceptionDraft, setExceptionDraft] = useState<ExceptionDraft | null>(null);
  const [search, setSearch] = useState(''), [team, setTeam] = useState('all'), [type, setType] = useState('all'), [due, setDue] = useState('all');

  const allCourses = courses.data?.courses || [], allTeams = teams.data?.teams || [];
  const courseOf = (id: number) => allCourses.find(c => c.id === id);
  const teamName = (a: Assignment) => allTeams.find(t => t.id === a.team_id)?.name || a.team_name || '—';
  const courseTitle = (a: Assignment) => courseOf(a.course_id)?.title || a.course_title || '—';

  const all = assignments.data?.assignments || [];
  const query = search.trim().toLowerCase(), now = today().getTime(), soon = now + 30 * 86400000;
  const rows = all.filter(a => (courseTitle(a) + ' ' + teamName(a)).toLowerCase().includes(query)
    && (team === 'all' || a.team_id === Number(team))
    && (type === 'all' || a.is_mandatory === (type === 'mandatory'))
    && (due === 'all' || (due === 'none' ? !a.deadline : !!a.deadline && (due === 'set'
      || (due === 'overdue' ? deadlineDate(a.deadline).getTime() < now : deadlineDate(a.deadline).getTime() >= now && deadlineDate(a.deadline).getTime() <= soon)))));
  const filtered = !!query || team !== 'all' || type !== 'all' || due !== 'all';
  const resetFilters = () => { setSearch(''); setTeam('all'); setType('all'); setDue('all'); };

  const openAssignment = (draft: AssignmentDraft) => { action.setError(null); setAssignmentDraft(draft); };
  const newAssignment = () => openAssignment({ course_id: 0, team_ids: [], is_mandatory: true, deadline: '' });
  const editAssignment = (a: Assignment, focus: AssignmentDraft['focus']) =>
    openAssignment({ id: a.id, course_id: a.course_id, team_ids: [a.team_id], is_mandatory: a.is_mandatory, deadline: a.deadline || '', focus });
  const newException = () => { action.setError(null); setExceptionDraft({ target: 'team', target_id: 0, course_id: 0, mode: 'include' }); };

  async function removeAssignment(a: Assignment) {
    if (!window.confirm(t(lang, 'assignments.removeTheAssignmentFor', { value: courseTitle(a), value2: teamName(a) }))) return;
    if (await action.run(async () => { await managementApi.remove('/admin/assignments/' + a.id); assignments.reload(); }))
      toasts.success(t(lang, 'assignments.assignmentRemoved'), courseTitle(a) + ' · ' + teamName(a));
  }
  async function removeException(row: CourseException) {
    if (!window.confirm(t(lang, 'assignments.deleteThisExceptionTheStandardRule'))) return;
    if (await action.run(async () => { await managementApi.remove('/admin/exceptions/' + row.id); exceptions.reload(); }))
      toasts.success(t(lang, 'assignments.exceptionDeleted'), row.course_title || undefined);
  }

  useErrorToast(assignmentDraft || exceptionDraft ? null : action.error, lang);
  const page = useReveal<HTMLDivElement>([assignments.data, exceptions.data]);

  const formatDeadline = (value: string) => deadlineDate(value).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' });
  const assignmentColumns: Column<Assignment>[] = [
    { id: 'course', header: t(lang, 'assignments.course'), mobile: 'primary', cell: a => {
      const course = courseOf(a.course_id);
      return <span className="assign-course"><strong>{courseTitle(a)}</strong>{course?.category && <small>{categoryName(course.category, lang)}</small>}</span>;
    } },
    { id: 'team', header: t(lang, 'assignments.team'), cell: a => <TeamBadge name={teamName(a)} /> },
    { id: 'level', header: t(lang, 'assignments.level'), cell: a => <CourseLevelBadge level={courseOf(a.course_id)?.level} lang={lang} /> },
    { id: 'deadline', header: t(lang, 'assignments.deadline'), cell: a => !a.deadline
      ? <span className="ui-muted assign-nowrap">{t(lang, 'assignments.noDeadline')}</span>
      : <span className="assign-deadline"><span>{formatDeadline(a.deadline)}</span>
          {deadlineDate(a.deadline).getTime() < now && <StatusBadge tone="warning">{t(lang, 'assignments.past')}</StatusBadge>}</span> },
    { id: 'type', header: t(lang, 'assignments.type'), cell: a => a.is_mandatory
      ? <StatusBadge tone="primary">{t(lang, 'assignments.required')}</StatusBadge>
      : <StatusBadge tone="neutral">{t(lang, 'assignments.optional')}</StatusBadge> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: a => <Menu
      label={t(lang, 'assignments.actionsFor') + courseTitle(a) + ' · ' + teamName(a)} items={[
        { label: t(lang, 'assignments.editDeadline'), icon: CalendarDays, onSelect: () => editAssignment(a, 'deadline') },
        { label: t(lang, 'assignments.changeTeam'), icon: Network, onSelect: () => editAssignment(a, 'team') },
        { label: t(lang, 'assignments.removeAssignment'), icon: Trash2, danger: true, separatorBefore: true, onSelect: () => void removeAssignment(a) },
      ]} /> },
  ];

  const exceptionRows = exceptions.data?.exceptions || [];
  const exceptionColumns: Column<CourseException>[] = [
    { id: 'course', header: t(lang, 'assignments.course'), mobile: 'primary', cell: row => <span className="assign-course">
      <strong>{row.course_title || '—'}</strong><CourseLevelBadge level={row.course_level} lang={lang} /></span> },
    { id: 'target', header: t(lang, 'assignments.target'), cell: row => row.team_id != null
      ? <TeamBadge name={row.team_name || '—'} />
      : <span className="ui-identity assign-person"><UserAvatar name={row.user_name || '?'} seed={row.user_id || 0} size="sm" /><span><strong>{row.user_name || '—'}</strong></span></span> },
    { id: 'scope', header: t(lang, 'assignments.scope'), cell: row => row.team_id != null
      ? <Badge tone="slate" icon={Network}>{t(lang, 'assignments.team')}</Badge>
      : <Badge tone="slate" icon={UserRound}>{t(lang, 'assignments.user')}</Badge> },
    { id: 'mode', header: t(lang, 'assignments.type'), cell: row => row.mode === 'include'
      ? <StatusBadge tone="success">{t(lang, 'assignments.added')}</StatusBadge>
      : <StatusBadge tone="danger">{t(lang, 'assignments.removed')}</StatusBadge> },
    { id: 'created', header: t(lang, 'assignments.created'), cell: row => row.created_at
      ? <span className="ui-muted">{parseServerDate(row.created_at).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      : <span className="ui-muted">—</span> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: row => <Menu
      label={t(lang, 'assignments.actionsForTheException') + (row.course_title || '')} items={[
        { label: t(lang, 'assignments.deleteException'), icon: Trash2, danger: true, onSelect: () => void removeException(row) },
      ]} /> },
  ];

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'eyebrow.learningAssignments')} title={t(lang, 'assignments.deadlinesAndExceptions')}
      description={t(lang, 'assignments.manageTrainingDeadlinesAssignmentsAndExceptions')}
      actions={<Button variant="primary" icon={Plus} onClick={newAssignment}>{t(lang, 'assignments.assignACourse')}</Button>} />

    <Card padding="none" data-reveal aria-labelledby="assignments-title" className="assign-card">
      <div className="ui-table-card-head">
        <CardHeader id="assignments-title" icon={CalendarClock}
          title={<>{t(lang, 'assignments.assignmentsAndDeadlines')} <Badge tone="primary" icon={Layers}>{t(lang, 'assignments.standardRule')}</Badge></>}
          description={t(lang, 'assignments.eachTeamAutomaticallyReceivesTheCourses')} />
        {all.length > 0 && <FilterBar count={t(lang, 'assignments.count', { count: rows.length })}
          actions={filtered && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetFilters}>{t(lang, 'assignments.reset')}</Button>}>
          <SearchInput value={search} onChange={setSearch} label={t(lang, 'assignments.searchAssignments')} placeholder={t(lang, 'assignments.searchACourseOrTeam')} />
          <Select size="sm" aria-label={t(lang, 'assignments.filterByTeam')} value={team} onChange={e => setTeam(e.target.value)}
            options={[option('all', t(lang, 'assignments.allTeams')), ...allTeams.map(t => option(String(t.id), t.name))]} />
          <Select size="sm" aria-label={t(lang, 'assignments.filterByType')} value={type} onChange={e => setType(e.target.value)}
            options={[option('all', t(lang, 'assignments.allTypes')), option('mandatory', t(lang, 'assignments.required')), option('optional', t(lang, 'assignments.optional'))]} />
          <Select size="sm" aria-label={t(lang, 'assignments.filterByDeadline')} value={due} onChange={e => setDue(e.target.value)}
            options={[option('all', t(lang, 'assignments.allDeadlines')), option('soon', t(lang, 'assignments.within30Days')),
              option('overdue', t(lang, 'assignments.past2')), option('set', t(lang, 'assignments.withADeadline')), option('none', t(lang, 'assignments.noDeadline'))]} />
        </FilterBar>}
      </div>
      {assignments.error != null
        ? <div className="ui-table-card-pad"><ErrorNotice error={assignments.error} lang={lang}><Button size="sm" onClick={assignments.reload}>{t(lang, 'assignments.retry')}</Button></ErrorNotice></div>
        : <DataTable columns={assignmentColumns} rows={rows} rowKey={a => a.id} loading={assignments.loading && !assignments.data} skeletonRows={4} label={t(lang, 'assignments.assignments')}
            empty={all.length
              ? <EmptyState compact icon={SearchX} title={t(lang, 'assignments.noResults')} description={t(lang, 'assignments.noAssignmentMatchesTheseFilters')}
                  action={<Button icon={RotateCcw} onClick={resetFilters}>{t(lang, 'assignments.resetFilters')}</Button>} />
              : <EmptyState icon={CalendarClock} title={t(lang, 'assignments.noDeadlinesYet')}
                  description={t(lang, 'assignments.teamsFollowTheirLevelCoursesWithout')}
                  action={<Button variant="primary" icon={Plus} onClick={newAssignment}>{t(lang, 'assignments.assignACourse')}</Button>} />} />}
    </Card>

    <Card padding="none" data-reveal aria-labelledby="exceptions-title" className="assign-card">
      <div className="ui-table-card-head">
        <CardHeader id="exceptions-title" icon={GitBranch}
          title={<>{t(lang, 'assignments.exceptions')} <Badge tone="slate" icon={GitBranch}>{t(lang, 'assignments.oneOff')}</Badge></>}
          description={t(lang, 'assignments.exceptionallyAddOrRemoveACourse')}
          actions={exceptionRows.length > 0 && <Button icon={Plus} onClick={newException}>{t(lang, 'assignments.addAnException')}</Button>} />
      </div>
      {exceptions.error != null
        ? <div className="ui-table-card-pad"><ErrorNotice error={exceptions.error} lang={lang}><Button size="sm" onClick={exceptions.reload}>{t(lang, 'assignments.retry')}</Button></ErrorNotice></div>
        : <DataTable columns={exceptionColumns} rows={exceptionRows} rowKey={row => row.id} loading={exceptions.loading && !exceptions.data} skeletonRows={3} label={t(lang, 'assignments.exceptions')}
            empty={<EmptyState icon={GitBranch} tone="neutral" title={t(lang, 'assignments.noExceptions')}
              description={t(lang, 'assignments.teamsCurrentlyFollowTheStandardTraining')}
              action={<Button variant="primary" icon={Plus} onClick={newException}>{t(lang, 'assignments.addAnException')}</Button>} />} />}
    </Card>

    {assignmentDraft && <AssignmentDialog lang={lang} draft={assignmentDraft} courses={allCourses} teams={allTeams} onSessionExpired={onSessionExpired}
      onClose={() => setAssignmentDraft(null)}
      onSaved={(updated, count) => {
        setAssignmentDraft(null); assignments.reload();
        toasts.success(updated ? t(lang, 'assignments.assignmentUpdated') : t(lang, 'assignments.assignmentSaved'),
          updated ? undefined : t(lang, 'assignments.courseAssignedTo', { count }));
      }}
      onPartial={() => assignments.reload()} />}

    {exceptionDraft && <ExceptionDialog lang={lang} draft={exceptionDraft} courses={allCourses} teams={allTeams} users={users.data?.users || []} onSessionExpired={onSessionExpired}
      onClose={() => setExceptionDraft(null)}
      onSaved={() => { setExceptionDraft(null); exceptions.reload(); toasts.success(t(lang, 'assignments.exceptionSaved'), t(lang, 'assignments.itAppliesWithoutChangingTheTeam')); }} />}
  </div>;
}

function AssignmentDialog({ lang, draft: initial, courses, teams, onSessionExpired, onClose, onSaved, onPartial }: {
  lang: Lang; draft: AssignmentDraft; courses: Course[]; teams: Team[]; onSessionExpired: () => void;
  onClose: () => void; onSaved: (updated: boolean, count: number) => void; onPartial: () => void;
}) {
  const action = useAction(onSessionExpired);
  const formId = useId();
  const [draft, setDraft] = useState(initial);
  const editing = draft.id != null;
  const published = courses.filter(c => c.status === 'published' || c.id === draft.course_id);

  // "Modifier l’échéance" / "Changer l’équipe" open the same form on the relevant field.
  useEffect(() => {
    if (!initial.focus) return;
    document.getElementById(formId + '-' + initial.focus)?.querySelector<HTMLElement>('input:not(:disabled),select')?.focus();
  }, [formId, initial.focus]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.course_id || !draft.team_ids.length) return;
    const payload = { course_id: draft.course_id, deadline: draft.deadline || null, is_mandatory: draft.is_mandatory };
    const total = draft.team_ids.length;
    const ok = await action.run(async () => {
      if (editing) { await managementApi.patch('/admin/assignments/' + draft.id, { ...payload, team_id: draft.team_ids[0] }); return; }
      // One request per team: on failure, the teams already saved leave the selection so a retry does not repeat them.
      for (const team_id of draft.team_ids) {
        await managementApi.post('/admin/assignments', { ...payload, team_id });
        setDraft(current => ({ ...current, team_ids: current.team_ids.filter(id => id !== team_id) }));
        onPartial();
      }
    });
    if (ok) onSaved(editing, total);
  }

  return <Modal title={editing ? t(lang, 'assignments.editAssignment') : t(lang, 'assignments.assignACourse')}
    subtitle={t(lang, 'assignments.setsADeadlineForATeam')}
    icon={<CalendarClock size={20} />} onClose={onClose} busy={action.busy}
    footer={<>
      <Button disabled={action.busy} onClick={onClose}>{t(lang, 'assignments.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!draft.course_id || !draft.team_ids.length}>
        {editing ? t(lang, 'assignments.save') : t(lang, 'assignments.assignCourse')}</Button>
    </>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'assignments.training')}>
        <Field label={t(lang, 'assignments.publishedCourse')}>
          <Select required value={draft.course_id || ''} onChange={e => setDraft({ ...draft, course_id: Number(e.target.value) })}
            options={[option('', t(lang, 'assignments.chooseACourse')), ...published.map(c => option(String(c.id), c.title + ' · ' + levelName(c.level, lang)))]} />
        </Field>
      </FormSection>
      <div id={formId + '-team'}><FormSection title={editing ? t(lang, 'assignments.team') : t(lang, 'assignments.teams')}>
        {editing
          ? <Field label={t(lang, 'assignments.team')}><Select value={draft.team_ids[0] || ''} onChange={e => setDraft({ ...draft, team_ids: [Number(e.target.value)] })}
              options={teams.map(t => option(String(t.id), t.name + ' · ' + levelName(t.level, lang)))} /></Field>
          : teams.length
            ? <div className="ui-cols-2">{teams.map(t => <CheckCard key={t.id} checked={draft.team_ids.includes(t.id)} description={levelName(t.level, lang)}
                onChange={on => setDraft(d => ({ ...d, team_ids: on ? [...d.team_ids, t.id] : d.team_ids.filter(id => id !== t.id) }))}>{t.name}</CheckCard>)}</div>
            : <EmptyState compact icon={Network} title={t(lang, 'assignments.noTeamsYet')} description={t(lang, 'assignments.createATeamOnTheTeams')} />}
      </FormSection></div>
      <div id={formId + '-deadline'}><FormSection title={t(lang, 'assignments.deadline')}>
        <Field label={t(lang, 'assignments.dueDate')} optional={t(lang, 'assignments.optional2')}>
          <Input type="date" value={draft.deadline} onChange={e => setDraft({ ...draft, deadline: e.target.value })} /></Field>
        <Switch checked={draft.is_mandatory} onChange={is_mandatory => setDraft({ ...draft, is_mandatory })} label={t(lang, 'assignments.requiredTraining')}
          description={t(lang, 'assignments.membersReceiveRemindersBeforeTheDeadline')} />
      </FormSection></div>
    </form>
  </Modal>;
}

function ExceptionDialog({ lang, draft: initial, courses, teams, users, onSessionExpired, onClose, onSaved }: {
  lang: Lang; draft: ExceptionDraft; courses: Course[]; teams: Team[]; users: ManagedUser[]; onSessionExpired: () => void; onClose: () => void; onSaved: () => void;
}) {
  const action = useAction(onSessionExpired);
  const formId = useId();
  const [draft, setDraft] = useState(initial);
  const people = users.filter(u => u.is_active && u.role !== 'admin');

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.target_id || !draft.course_id) return;
    if (await action.run(async () => {
      await managementApi.post('/admin/exceptions', { course_id: draft.course_id, mode: draft.mode, ...(draft.target === 'team' ? { team_id: draft.target_id } : { user_id: draft.target_id }) });
    })) onSaved();
  }

  return <Modal title={t(lang, 'assignments.addAnException')}
    subtitle={t(lang, 'assignments.addsOrRemovesACourseAs')}
    icon={<GitBranch size={20} />} onClose={onClose} busy={action.busy}
    footer={<>
      <Button disabled={action.busy} onClick={onClose}>{t(lang, 'assignments.cancel')}</Button>
      <Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!draft.target_id || !draft.course_id}>{t(lang, 'assignments.saveException')}</Button>
    </>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <FormSection title={t(lang, 'assignments.target')}>
        <ChoiceCards name={formId + '-target'} label={t(lang, 'assignments.scope')} columns={2} value={draft.target} onChange={target => setDraft({ ...draft, target, target_id: 0 })}
          options={[{ value: 'team', title: t(lang, 'assignments.aTeam'), description: t(lang, 'assignments.allOfItsMembers') },
            { value: 'user', title: t(lang, 'assignments.aUser'), description: t(lang, 'assignments.onePersonOnly') }]} />
        <Field label={draft.target === 'team' ? t(lang, 'assignments.team') : t(lang, 'assignments.user')}>
          <Select required value={draft.target_id || ''} onChange={e => setDraft({ ...draft, target_id: Number(e.target.value) })}
            options={[option('', t(lang, 'assignments.choose')), ...(draft.target === 'team'
              ? teams.map(t => option(String(t.id), t.name + ' · ' + levelName(t.level, lang)))
              : people.map(u => option(String(u.id), u.name)))]} />
        </Field>
      </FormSection>
      <FormSection title={t(lang, 'assignments.training')}>
        <Field label={t(lang, 'assignments.publishedCourse')}>
          <Select required value={draft.course_id || ''} onChange={e => setDraft({ ...draft, course_id: Number(e.target.value) })}
            options={[option('', t(lang, 'assignments.chooseACourse')), ...courses.filter(c => c.status === 'published').map(c => option(String(c.id), c.title + ' · ' + levelName(c.level, lang)))]} />
        </Field>
      </FormSection>
      <FormSection title={t(lang, 'assignments.type')}>
        <ChoiceCards name={formId + '-mode'} label={t(lang, 'assignments.exceptionType')} columns={2} value={draft.mode} onChange={mode => setDraft({ ...draft, mode })}
          options={[{ value: 'include', title: t(lang, 'assignments.addThisCourse'), description: t(lang, 'assignments.evenOutsideItsLevel') },
            { value: 'exclude', title: t(lang, 'assignments.removeThisCourse'), description: t(lang, 'assignments.evenIfItIsPartOf') }]} />
      </FormSection>
    </form>
  </Modal>;
}
