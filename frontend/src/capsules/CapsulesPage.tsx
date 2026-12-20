import { useEffect, useId, useState } from 'react';
import { CalendarClock, Eye, Library, Lightbulb, Megaphone, Pencil, Plus, Send, Sparkles, Trash2, Users } from 'lucide-react';
import type { Lang } from '../types';
import type { Course } from '../management-types';
import { managementApi, waitForJob } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import {
  Badge, Button, Card, CardHeader, CheckCard, EmptyState, ErrorNotice, Field, Input, LoadingState, Modal, PageHeader, Segmented,
  Select, StatusBadge, Switch, Tabs, TextArea, tabPanelProps, toast, useErrorToast, type Tone,
} from '../components/ui';
import type { StudioRole } from '../studio/context';
import { t } from '../i18n';
import './capsules.css';

type Props = { lang: Lang; onSessionExpired: () => void };
export type CapsuleKind = 'tip' | 'news' | 'reminder';
export interface Capsule {
  id: number; organization_id: number; kind: CapsuleKind; title: string; body: string; reflex: string | null;
  course_id: number | null; link_url: string | null; status: 'draft' | 'published'; minutes: number; shared?: boolean; updated_at?: string; image?: string | null;
}
type Draft = Pick<Capsule, 'kind' | 'title' | 'body' | 'reflex' | 'course_id' | 'link_url' | 'status'>;
interface Delivery { id: number; title: string; kind: CapsuleKind; team_ids: number[] | null; scheduled: boolean; recipients: number; emails: number; sent_at: string }
interface Settings { enabled: boolean; weekday: number; hour: number; include_catalog: boolean }
type Tab = 'mine' | 'library' | 'schedule';

export const KIND_TONE: Record<CapsuleKind, Tone> = { tip: 'warning', news: 'danger', reminder: 'primary' };
const EMPTY: Draft = { kind: 'tip', title: '', body: '', reflex: '', course_id: null, link_url: '', status: 'draft' };
const payload = (draft: Draft) => ({ ...draft, reflex: draft.reflex?.trim() || null, link_url: draft.link_url?.trim() || null });

/** Awareness capsules. The SUPERADMIN writes the shared library; an Organization ADMIN writes its own capsules,
 *  sends them (or the library's) and sets the weekly schedule. */
export function CapsulesPage({ lang, onSessionExpired, role }: Props & { role: StudioRole }) {
  const admin = role === 'admin', idBase = useId();
  // An admin of the catalog's own organization sends the library's capsules but writes none.
  const brand = useResource<{ can_author_courses?: boolean }>(admin ? '/brand' : null, onSessionExpired);
  const canWrite = !admin || brand.data?.can_author_courses !== false;
  const [tab, setTab] = useState<Tab>('mine');
  const current: Tab = !canWrite && tab === 'mine' ? 'library' : tab;
  const mine = useResource<{ capsules: Capsule[] }>(canWrite && (!admin || brand.data) ? '/studio/capsules' : null, onSessionExpired);
  const library = useResource<{ capsules: Capsule[] }>(admin ? '/studio/capsules/library' : null, onSessionExpired);
  const action = useAction(onSessionExpired);
  const [editing, setEditing] = useState<Capsule | 'new' | null>(null), [preview, setPreview] = useState<Capsule | null>(null), [sending, setSending] = useState<Capsule | null>(null);
  useErrorToast(action.error, lang);

  async function remove(capsule: Capsule) {
    if (!window.confirm(t(lang, 'capsules.deleteConfirm', { title: capsule.title }))) return;
    if (await action.run(async () => { await managementApi.remove('/studio/capsules/' + capsule.id); mine.reload(); })) toast.success(t(lang, 'capsules.deleted'), capsule.title);
  }
  const list = current === 'library' ? library : mine;
  const rows = list.data?.capsules || [];
  return <div className="ds-page">
    <PageHeader eyebrow={t(lang, 'capsules.eyebrow')} title={t(lang, 'capsules.title')}
      description={t(lang, admin ? 'capsules.adminDescription' : 'capsules.libraryDescription')}
      actions={canWrite && current === 'mine' && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t(lang, 'capsules.new')}</Button>} />
    {admin && <Tabs idBase={idBase} label={t(lang, 'capsules.title')} value={current} onChange={setTab} items={[
      ...(canWrite ? [{ id: 'mine' as Tab, label: t(lang, 'capsules.mine'), icon: Pencil }] : []),
      { id: 'library', label: t(lang, 'capsules.library'), icon: Library },
      { id: 'schedule', label: t(lang, 'capsules.schedule'), icon: CalendarClock },
    ]} />}
    <div {...(admin ? tabPanelProps(idBase, current) : {})}>
      {current === 'schedule' ? <SchedulePanel lang={lang} onSessionExpired={onSessionExpired} />
        : list.error != null ? <ErrorNotice error={list.error} lang={lang}><Button size="sm" onClick={list.reload}>{t(lang, 'capsules.retry')}</Button></ErrorNotice>
        : list.loading && !list.data ? <LoadingState label={t(lang, 'capsules.loading')} />
        : rows.length ? <div className="cp-grid">{rows.map(capsule => <CapsuleCard key={capsule.id} capsule={capsule} lang={lang}
            onPreview={() => setPreview(capsule)} onSend={admin && capsule.status === 'published' ? () => setSending(capsule) : undefined}
            onEdit={current === 'mine' ? () => setEditing(capsule) : undefined} onDelete={current === 'mine' ? () => void remove(capsule) : undefined} />)}</div>
        : <Card padding="none"><EmptyState icon={current === 'library' ? Library : Lightbulb}
            title={t(lang, current === 'library' ? 'capsules.libraryEmpty' : 'capsules.empty')}
            description={t(lang, current === 'library' ? 'capsules.libraryEmptyHint' : 'capsules.emptyHint')}
            action={current === 'mine' && canWrite ? <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t(lang, 'capsules.new')}</Button> : undefined} /></Card>}
    </div>
    {editing && <CapsuleEditor lang={lang} onSessionExpired={onSessionExpired} role={role} capsule={editing === 'new' ? null : editing}
      onClose={() => setEditing(null)} onSaved={() => { setEditing(null); mine.reload(); }} />}
    {preview && <PreviewDialog lang={lang} onSessionExpired={onSessionExpired} capsule={preview} onClose={() => setPreview(null)}
      onSend={admin && preview.status === 'published' ? () => { setSending(preview); setPreview(null); } : undefined} />}
    {sending && <SendDialog lang={lang} onSessionExpired={onSessionExpired} capsule={sending} onClose={() => setSending(null)} />}
  </div>;
}

function CapsuleCard({ capsule, lang, onPreview, onSend, onEdit, onDelete }: { capsule: Capsule; lang: Lang; onPreview: () => void;
  onSend?: () => void; onEdit?: () => void; onDelete?: () => void }) {
  return <Card padding="md" className="cp-card">
    {capsule.image && <img className="cp-illustration cp-card-image" src={capsule.image} alt="" loading="lazy" />}
    <div className="cp-card-head">
      <Badge tone={KIND_TONE[capsule.kind]}>{t(lang, `capsules.kind.${capsule.kind}`)}</Badge>
      {capsule.status === 'draft' && <StatusBadge tone="neutral">{t(lang, 'capsules.draft')}</StatusBadge>}
      <span className="cp-minutes">{t(lang, 'capsules.minutes', { count: capsule.minutes })}</span>
    </div>
    <h3>{capsule.title}</h3>
    <p className="cp-excerpt">{capsule.body.replace(/\*\*/g, '')}</p>
    <div className="cp-card-actions">
      <Button size="sm" variant="ghost" icon={Eye} onClick={onPreview}>{t(lang, 'capsules.preview')}</Button>
      {onEdit && <Button size="sm" variant="ghost" icon={Pencil} onClick={onEdit}>{t(lang, 'capsules.edit')}</Button>}
      {onDelete && <Button size="sm" variant="ghost" icon={Trash2} onClick={onDelete} aria-label={t(lang, 'capsules.delete')} />}
      {onSend && <Button size="sm" variant="primary" icon={Send} onClick={onSend}>{t(lang, 'capsules.send')}</Button>}
    </div>
  </Card>;
}

/** The email as recipients will see it, rendered by the server in a sandboxed frame (no script runs). */
function EmailFrame({ html, title }: { html: string | null; title: string }) {
  return <div className="cp-frame">{html ? <iframe title={title} srcDoc={html} sandbox="" /> : <div className="cp-frame-empty" />}</div>;
}

function CapsuleEditor({ lang, onSessionExpired, role, capsule, onClose, onSaved }: Props & { role: StudioRole; capsule: Capsule | null;
  onClose: () => void; onSaved: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState<Draft>(() => capsule ? { kind: capsule.kind, title: capsule.title, body: capsule.body, reflex: capsule.reflex || '',
    course_id: capsule.course_id, link_url: capsule.link_url || '', status: capsule.status } : EMPTY);
  const [html, setHtml] = useState<string | null>(null), [brief, setBrief] = useState(''), [drafting, setDrafting] = useState(false);
  const courses = useResource<{ courses: Course[] }>(role === 'admin' ? '/admin/courses' : '/studio/courses', onSessionExpired);
  const connection = useResource<{ integration: { configured: boolean } }>('/integration', onSessionExpired).data?.integration;
  useErrorToast(action.error, lang);
  const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));
  const ready = !!draft.title.trim() && !!draft.body.trim();
  // Live preview: the server renders the real email a moment after the author stops typing.
  useEffect(() => {
    if (!ready) { setHtml(null); return; }
    const timer = window.setTimeout(() => {
      managementApi.post<{ html: string }>('/studio/capsules/preview', payload(draft)).then(result => setHtml(result.html)).catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [draft, ready]);
  async function save(status: Draft['status']) {
    const body = payload({ ...draft, status });
    if (await action.run(async () => {
      if (capsule) await managementApi.patch('/studio/capsules/' + capsule.id, body); else await managementApi.post('/studio/capsules', body);
    })) { toast.success(t(lang, status === 'published' ? 'capsules.published' : 'capsules.saved'), draft.title); onSaved(); }
  }
  async function draftWithAi() {
    setDrafting(true);
    try {
      await action.run(async () => {
        const { job } = await managementApi.post<{ job: { id: string } }>('/integration/capsule-draft', { prompt: brief, kind: draft.kind });
        const { capsule: generated } = await waitForJob<{ capsule: { title: string; body: string; reflex: string } }>(job.id, undefined, { first: 3000, interval: 3000 });
        set({ title: generated.title, body: generated.body, reflex: generated.reflex });
      });
    } finally { setDrafting(false); }
  }
  const published = (courses.data?.courses || []).filter(c => c.status === 'published' && (c.kind || 'course') === 'course');
  return <Modal size="lg" title={t(lang, capsule ? 'capsules.editTitle' : 'capsules.new')} subtitle={t(lang, 'capsules.editorHint')} icon={<Lightbulb size={20} />}
    onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'capsules.cancel')}</Button>
      <Button disabled={!ready || action.busy} onClick={() => void save('draft')}>{t(lang, 'capsules.saveDraft')}</Button>
      <Button variant="primary" icon={Send} loading={action.busy && !drafting} disabled={!ready} onClick={() => void save('published')}>{t(lang, 'capsules.publish')}</Button></>}>
    <div className="cp-editor">
      <form id={formId} className="ui-form" onSubmit={event => event.preventDefault()}>
        <Segmented label={t(lang, 'capsules.kindLabel')} value={draft.kind} onChange={kind => set({ kind })}
          options={(['tip', 'news', 'reminder'] as const).map(kind => ({ value: kind, label: t(lang, `capsules.kind.${kind}`) }))} />
        <div className="cp-ai">
          <Field label={t(lang, 'capsules.aiBrief')} hint={!connection?.configured ? t(lang, 'capsules.aiNeedsConnection') : brief.trim().length < 10 ? t(lang, 'capsules.aiBriefMin', { count: 10 - brief.trim().length }) : t(lang, 'capsules.aiBriefHint')}>
            <Input value={brief} onChange={e => setBrief(e.target.value)} placeholder={t(lang, 'capsules.aiBriefPlaceholder')} disabled={!connection?.configured} /></Field>
          <Button icon={Sparkles} loading={drafting} disabled={!connection?.configured || brief.trim().length < 10 || action.busy} onClick={() => void draftWithAi()}>{t(lang, 'capsules.aiDraft')}</Button>
        </div>
        <Field label={t(lang, 'capsules.fieldTitle')}><Input required maxLength={200} value={draft.title} onChange={e => set({ title: e.target.value })} placeholder={t(lang, 'capsules.titlePlaceholder')} /></Field>
        <Field label={t(lang, 'capsules.fieldBody')} hint={t(lang, 'capsules.bodyHint')}>
          <TextArea required rows={7} maxLength={6000} value={draft.body} onChange={e => set({ body: e.target.value })} /></Field>
        <Field label={t(lang, 'capsules.fieldReflex')} optional={t(lang, 'capsules.optional')}>
          <Input maxLength={600} value={draft.reflex || ''} onChange={e => set({ reflex: e.target.value })} placeholder={t(lang, 'capsules.reflexPlaceholder')} /></Field>
        <div className="ui-cols-2">
          <Field label={t(lang, 'capsules.fieldCourse')} optional={t(lang, 'capsules.optional')}>
            <Select value={draft.course_id ?? ''} onChange={e => set({ course_id: e.target.value ? Number(e.target.value) : null })}
              options={[{ value: '', label: t(lang, 'capsules.noCourse') }, ...published.map(c => ({ value: c.id, label: c.title }))]} /></Field>
          <Field label={t(lang, 'capsules.fieldLink')} optional={t(lang, 'capsules.optional')} hint={t(lang, 'capsules.linkHint')}>
            <Input type="url" value={draft.link_url || ''} onChange={e => set({ link_url: e.target.value })} placeholder="https://" /></Field>
        </div>
      </form>
      <div className="cp-editor-preview"><span className="cp-preview-label">{t(lang, 'capsules.emailPreview')}</span>
        <EmailFrame html={html} title={t(lang, 'capsules.emailPreview')} /></div>
    </div>
  </Modal>;
}

function PreviewDialog({ lang, onSessionExpired, capsule, onClose, onSend }: Props & { capsule: Capsule; onClose: () => void; onSend?: () => void }) {
  const result = useResource<{ subject: string; html: string }>('/studio/capsules/' + capsule.id + '/preview', onSessionExpired);
  return <Modal size="lg" title={capsule.title} subtitle={result.data?.subject} icon={<Eye size={20} />} onClose={onClose}
    footer={<><Button onClick={onClose}>{t(lang, 'capsules.close')}</Button>{onSend && <Button variant="primary" icon={Send} onClick={onSend}>{t(lang, 'capsules.send')}</Button>}</>}>
    {result.error != null ? <ErrorNotice error={result.error} lang={lang} /> : <EmailFrame html={result.data?.html ?? null} title={capsule.title} />}
  </Modal>;
}

function SendDialog({ lang, onSessionExpired, capsule, onClose }: Props & { capsule: Capsule; onClose: () => void }) {
  const action = useAction(onSessionExpired);
  const teams = useResource<{ teams: { id: number; name: string; members_count: number }[] }>('/admin/teams', onSessionExpired);
  const [scope, setScope] = useState<'all' | 'teams'>('all'), [selected, setSelected] = useState<number[]>([]);
  async function send() {
    const body = scope === 'teams' ? { team_ids: selected } : {};
    let outcome: { delivery: Delivery; email_enabled: boolean } | null = null;
    if (await action.run(async () => { outcome = await managementApi.post('/admin/capsules/' + capsule.id + '/send', body); }) && outcome) {
      const { delivery, email_enabled } = outcome as { delivery: Delivery; email_enabled: boolean };
      toast.success(t(lang, 'capsules.sentTo', { count: delivery.recipients }),
        email_enabled ? t(lang, 'capsules.emailsSent', { count: delivery.emails }) : t(lang, 'capsules.emailsQueued', { count: delivery.emails }));
      onClose();
    }
  }
  const people = (teams.data?.teams || []).filter(team => selected.includes(team.id)).reduce((sum, team) => sum + team.members_count, 0);
  return <Modal title={t(lang, 'capsules.sendTitle')} subtitle={capsule.title} icon={<Megaphone size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'capsules.cancel')}</Button>
      <Button variant="primary" icon={Send} loading={action.busy} disabled={scope === 'teams' && !selected.length} onClick={() => void send()}>{t(lang, 'capsules.sendNow')}</Button></>}>
    <div className="ui-form">
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <Segmented label={t(lang, 'capsules.audience')} value={scope} onChange={setScope}
        options={[{ value: 'all', label: t(lang, 'capsules.wholeOrganization') }, { value: 'teams', label: t(lang, 'capsules.someTeams') }]} />
      {scope === 'teams' && <div className="cp-teams">{(teams.data?.teams || []).map(team => <CheckCard key={team.id} checked={selected.includes(team.id)}
        onChange={checked => setSelected(checked ? [...selected, team.id] : selected.filter(id => id !== team.id))}
        description={t(lang, 'capsules.members', { count: team.members_count })}>{team.name}</CheckCard>)}</div>}
      <p className="ui-hint"><Users size={14} aria-hidden="true" /> {scope === 'teams' ? t(lang, 'capsules.teamAudience', { count: people }) : t(lang, 'capsules.allAudience')}</p>
      <p className="ui-hint">{t(lang, 'capsules.sendRules')}</p>
    </div>
  </Modal>;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

function SchedulePanel({ lang, onSessionExpired }: Props) {
  const resource = useResource<{ settings: Settings; next: Capsule | null; timezone: string }>('/admin/capsules/settings', onSessionExpired);
  const history = useResource<{ deliveries: Delivery[] }>('/admin/capsules/deliveries', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => { if (resource.data) setDraft(resource.data.settings); }, [resource.data]);
  useErrorToast(action.error, lang);
  async function save() {
    if (draft && await action.run(async () => { await managementApi.put('/admin/capsules/settings', draft); resource.reload(); })) toast.success(t(lang, 'capsules.scheduleSaved'));
  }
  const dayName = (day: number) => new Intl.DateTimeFormat(lang, { weekday: 'long' }).format(new Date(2024, 0, 1 + day));
  const date = (value: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value.endsWith('Z') ? value : value + 'Z'));
  if (!draft) return <LoadingState label={t(lang, 'capsules.loading')} />;
  return <div className="cp-schedule">
    <Card>
      <CardHeader icon={CalendarClock} title={t(lang, 'capsules.scheduleTitle')} description={t(lang, 'capsules.scheduleHint', { timezone: resource.data?.timezone || '' })} />
      <div className="ui-form">
        <Switch checked={draft.enabled} onChange={enabled => setDraft({ ...draft, enabled })} label={t(lang, 'capsules.scheduleEnabled')} />
        <div className="ui-cols-2">
          <Field label={t(lang, 'capsules.weekday')}><Select value={draft.weekday} onChange={e => setDraft({ ...draft, weekday: Number(e.target.value) })}
            options={WEEKDAYS.map(day => ({ value: day, label: dayName(day) }))} /></Field>
          <Field label={t(lang, 'capsules.hour')}><Select value={draft.hour} onChange={e => setDraft({ ...draft, hour: Number(e.target.value) })}
            options={Array.from({ length: 24 }, (_, hour) => ({ value: hour, label: String(hour).padStart(2, '0') + ':00' }))} /></Field>
        </div>
        <Switch checked={draft.include_catalog} onChange={include_catalog => setDraft({ ...draft, include_catalog })}
          label={t(lang, 'capsules.includeLibrary')} description={t(lang, 'capsules.includeLibraryHint')} />
        <p className="ui-hint">{resource.data?.next ? t(lang, 'capsules.nextOne', { title: resource.data.next.title }) : t(lang, 'capsules.nothingLeft')}</p>
        <div><Button variant="primary" loading={action.busy} onClick={() => void save()}>{t(lang, 'capsules.saveSchedule')}</Button></div>
      </div>
    </Card>
    <Card>
      <CardHeader icon={Send} title={t(lang, 'capsules.history')} />
      {(history.data?.deliveries || []).length ? <ul className="cp-history">{history.data!.deliveries.map(row => <li key={row.id}>
        <Badge tone={KIND_TONE[row.kind]}>{t(lang, `capsules.kind.${row.kind}`)}</Badge>
        <strong>{row.title}</strong>
        <span className="ui-hint">{date(row.sent_at)} · {t(lang, row.scheduled ? 'capsules.scheduled' : 'capsules.manual')} · {t(lang, 'capsules.recipientsCount', { count: row.recipients })}</span>
      </li>)}</ul> : <p className="ui-hint">{t(lang, 'capsules.noHistory')}</p>}
    </Card>
  </div>;
}
