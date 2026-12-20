import { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, Ban, Eye, Filter, Fish, Globe, KeyRound, Library, Mail, MousePointerClick, Pencil, PieChart, Plus, RotateCcw, Search, Send, ShieldAlert, ShieldCheck, Trash2, TrendingDown, Upload } from 'lucide-react';
import type { Lang } from '../types';
import type { Course } from '../management-types';
import { managementApi } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import {
  Badge, Button, Card, CardHeader, CheckCard, Checkbox, DataTable, EmptyState, ErrorNotice, Field, Input, KpiCard, LoadingState, Menu, Modal,
  PageHeader, Pagination, SearchInput, Segmented, Select, Skeleton, StatusBadge, Switch, Tabs, TextArea, tabPanelProps, toast, useErrorToast, type Column, type Tone,
} from '../components/ui';
import type { StudioRole } from '../studio/context';
import { t, tOr } from '../i18n';
import { Funnel, RateMeter, SegmentedBar, TrendChart } from './charts';
import './phishing.css';

type Props = { lang: Lang; onSessionExpired: () => void };
type Category = 'delivery' | 'invoice' | 'account' | 'share' | 'hr' | 'other';
interface Template {
  id: number; organization_id: number; name: string; category: Category; difficulty: number; sender_name: string; sender_local: string;
  subject: string; body_html: string; landing: 'click' | 'credentials'; landing_title: string | null; clues: string[] | null; status: 'draft' | 'published';
}
type TemplateDraft = Omit<Template, 'id' | 'organization_id' | 'clues'> & { clues: string };
interface Stats { targets: number; sent: number; failed: number; opened: number; clicked: number; submitted: number; open_rate: number | null; click_rate: number | null; submit_rate: number | null }
interface Campaign { id: number; name: string; subject: string; domain: string; status: 'scheduled' | 'running' | 'sent' | 'cancelled'; starts_at: string; spread_hours: number; difficulty: number; landing: string; category: Category; stats: Stats }
interface Person { user_id: number; name: string; email: string; team: string | null; sent_at: string | null; send_error: string | null; opened_at: string | null; clicked_at: string | null; submitted_at: string | null }
interface CampaignDetail extends Campaign { teams: (Stats & { team: string | null })[]; people: Person[] }
interface Domain { id: number; domain: string; is_active?: boolean }

const CATEGORIES: Category[] = ['delivery', 'invoice', 'account', 'share', 'hr', 'other'];
const STATUS_TONE: Record<Campaign['status'], Tone> = { scheduled: 'neutral', running: 'primary', sent: 'success', cancelled: 'warning' };
const EMPTY: TemplateDraft = { name: '', category: 'delivery', difficulty: 1, sender_name: '', sender_local: '', subject: '', body_html: '<p>Bonjour {{first_name}},</p>\n<p><a href="{{link}}">…</a></p>', landing: 'click', landing_title: '', clues: '', status: 'draft' };
// Placeholders written as-is in templates (shown literally, never translated). i18n-ignore
const TEMPLATE_VARIABLES = '{{first_name}}, {{name}}, {{email}}, {{company}}, {{date}}, {{link}}'; // i18n-ignore
const percent = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString() + ' %';

/** Phishing simulations. The SUPERADMIN keeps the template library and the simulation domains; an
 *  organisation ADMIN runs campaigns, from the library or its own templates, and reads the results. */
export function PhishingPage({ lang, onSessionExpired, role }: Props & { role: StudioRole }) {
  const admin = role === 'admin', idBase = useId();
  const brand = useResource<{ can_author_courses?: boolean }>(admin ? '/brand' : null, onSessionExpired);
  const canWrite = !admin || brand.data?.can_author_courses !== false;
  type Tab = 'campaigns' | 'mine' | 'library' | 'domains';
  const [tab, setTab] = useState<Tab>(admin ? 'campaigns' : 'mine');
  const [creating, setCreating] = useState(false), [version, setVersion] = useState(0);
  const items = admin
    ? [{ id: 'campaigns' as Tab, label: t(lang, 'phishing.campaigns'), icon: Send }, ...(canWrite ? [{ id: 'mine' as Tab, label: t(lang, 'phishing.myTemplates'), icon: Pencil }] : []),
       { id: 'library' as Tab, label: t(lang, 'phishing.library'), icon: Library }]
    : [{ id: 'mine' as Tab, label: t(lang, 'phishing.library'), icon: Library }, { id: 'domains' as Tab, label: t(lang, 'phishing.domains'), icon: Globe }];
  return <div className="ds-page ph-page">
    <PageHeader eyebrow={t(lang, 'phishing.eyebrow')} title={t(lang, 'phishing.title')} description={t(lang, admin ? 'phishing.adminDescription' : 'phishing.superadminDescription')}
      actions={admin && tab === 'campaigns' && <Button variant="primary" size="lg" icon={Plus} className="ph-primary" onClick={() => setCreating(true)}>{t(lang, 'phishing.newCampaign')}</Button>} />
    <div className="ph-tabs"><Tabs idBase={idBase} label={t(lang, 'phishing.title')} value={tab} onChange={setTab} items={items} /></div>
    <div {...tabPanelProps(idBase, tab)}>
      {tab === 'campaigns' ? <CampaignsDashboard key={version} lang={lang} onSessionExpired={onSessionExpired} onCreate={() => setCreating(true)} />
        : tab === 'domains' ? <Domains lang={lang} onSessionExpired={onSessionExpired} />
        : <Templates lang={lang} onSessionExpired={onSessionExpired} shared={tab === 'library'} superadmin={!admin} />}
    </div>
    {creating && <CampaignDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); setVersion(v => v + 1); }} />}
  </div>;
}

function Templates({ lang, onSessionExpired, shared, superadmin }: Props & { shared: boolean; superadmin: boolean }) {
  const resource = useResource<{ templates: Template[] }>(shared ? '/studio/phishing/templates/library' : '/studio/phishing/templates', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [editing, setEditing] = useState<Template | 'new' | null>(null), [preview, setPreview] = useState<Template | null>(null);
  useErrorToast(action.error, lang);
  async function remove(row: Template) {
    if (!window.confirm(t(lang, 'phishing.deleteTemplate', { name: row.name }))) return;
    if (await action.run(async () => { await managementApi.remove('/studio/phishing/templates/' + row.id); resource.reload(); })) toast.success(t(lang, 'phishing.templateDeleted'));
  }
  async function importDefaults() {
    let created = 0;
    if (await action.run(async () => { created = (await managementApi.post<{ created: number }>('/superadmin/phishing/templates/defaults')).created; resource.reload(); }))
      toast.success(t(lang, 'phishing.defaultsImported', { count: created }));
  }
  const rows = resource.data?.templates || [];
  return <>
    {!shared && <div className="ph-toolbar">
      {superadmin && <Button icon={Upload} onClick={() => void importDefaults()} loading={action.busy}>{t(lang, 'phishing.importDefaults')}</Button>}
      <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t(lang, 'phishing.newTemplate')}</Button>
    </div>}
    {resource.error != null ? <ErrorNotice error={resource.error} lang={lang} />
      : resource.loading && !resource.data ? <LoadingState label={t(lang, 'phishing.loading')} />
      : rows.length ? <div className="ph-grid">{rows.map(row => <Card key={row.id} padding="md" className="ph-card">
          <div className="ph-card-head">
            <Badge tone="primary">{tOr(lang, `phishing.category.${row.category}`, row.category)}</Badge>
            <Badge tone={row.difficulty === 3 ? 'danger' : row.difficulty === 2 ? 'warning' : 'success'}>{t(lang, 'phishing.difficulty', { level: row.difficulty })}</Badge>
            {row.status === 'draft' && <StatusBadge tone="neutral">{t(lang, 'phishing.draft')}</StatusBadge>}
          </div>
          <h3>{row.name}</h3>
          <p className="ph-subject">{row.subject}</p>
          <p className="ui-hint">{t(lang, row.landing === 'credentials' ? 'phishing.landingCredentials' : 'phishing.landingClick')}</p>
          <div className="ph-card-actions">
            <Button size="sm" variant="ghost" icon={Eye} onClick={() => setPreview(row)}>{t(lang, 'phishing.preview')}</Button>
            {!shared && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(row)}>{t(lang, 'phishing.edit')}</Button>}
            {!shared && <Button size="sm" variant="ghost" icon={Trash2} aria-label={t(lang, 'phishing.delete')} onClick={() => void remove(row)} />}
          </div>
        </Card>)}</div>
      : <Card padding="none"><EmptyState icon={Fish} title={t(lang, shared ? 'phishing.libraryEmpty' : 'phishing.templatesEmpty')}
          description={t(lang, shared ? 'phishing.libraryEmptyHint' : 'phishing.templatesEmptyHint')} /></Card>}
    {editing && <TemplateEditor lang={lang} onSessionExpired={onSessionExpired} template={editing === 'new' ? null : editing}
      onClose={() => setEditing(null)} onSaved={() => { setEditing(null); resource.reload(); }} />}
    {preview && <TemplatePreview lang={lang} onSessionExpired={onSessionExpired} template={preview} onClose={() => setPreview(null)} />}
  </>;
}

// Only the editable fields: the API refuses unknown ones (id, dates, organization…).
const toDraft = (row: Template | null): TemplateDraft => row ? { name: row.name, category: row.category, difficulty: row.difficulty, sender_name: row.sender_name,
  sender_local: row.sender_local, subject: row.subject, body_html: row.body_html, landing: row.landing, landing_title: row.landing_title || '',
  clues: (row.clues || []).join('\n'), status: row.status } : EMPTY;
const toBody = (draft: TemplateDraft) => ({ ...draft, landing_title: draft.landing_title?.trim() || null, clues: draft.clues.split('\n').map(line => line.trim()).filter(Boolean) });

function useEmailPreview(draft: TemplateDraft, ready: boolean, domainId?: number) {
  const [result, setResult] = useState<{ html: string; subject: string; from: string } | null>(null);
  useEffect(() => {
    if (!ready) { setResult(null); return; }
    const timer = window.setTimeout(() => {
      managementApi.post<{ html: string; subject: string; from: string }>('/studio/phishing/templates/preview' + (domainId ? '?domain_id=' + domainId : ''), toBody(draft)).then(setResult).catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [draft, ready, domainId]);
  return result;
}

function EmailFrame({ preview, lang, missing }: { preview: { html: string; subject: string; from: string } | null; lang: Lang; missing?: string[] }) {
  return <div className="ph-mail">
    {preview && <div className="ph-mail-head"><span><strong>{t(lang, 'phishing.from')}</strong> {preview.from}</span><span><strong>{t(lang, 'phishing.subject')}</strong> {preview.subject}</span></div>}
    {preview ? <iframe title={t(lang, 'phishing.preview')} srcDoc={preview.html} sandbox="" />
      : <div className="ph-mail-empty">{missing && missing.length > 0 && <p>{t(lang, 'phishing.previewMissing', { fields: missing.join(', ') })}</p>}</div>}
  </div>;
}

function TemplateEditor({ lang, onSessionExpired, template, onClose, onSaved }: Props & { template: Template | null; onClose: () => void; onSaved: () => void }) {
  const action = useAction(onSessionExpired);
  const [draft, setDraft] = useState<TemplateDraft>(() => toDraft(template));
  const set = (patch: Partial<TemplateDraft>) => setDraft(current => ({ ...current, ...patch }));
  const localValid = /^[a-zA-Z0-9._+-]+$/.test(draft.sender_local);
  // What still blocks saving, shown in the preview instead of silently greyed-out buttons.
  const missing = [
    !draft.name.trim() && t(lang, 'phishing.name'), !draft.sender_name.trim() && t(lang, 'phishing.senderName'),
    !localValid && t(lang, 'phishing.senderLocal'), !draft.subject.trim() && t(lang, 'phishing.subject'),
    !draft.body_html.trim() && t(lang, 'phishing.body'),
  ].filter((label): label is string => !!label);
  const ready = missing.length === 0;
  const preview = useEmailPreview(draft, ready);
  useErrorToast(action.error, lang);
  async function save(status: TemplateDraft['status']) {
    const body = toBody({ ...draft, status });
    if (await action.run(async () => { if (template) await managementApi.patch('/studio/phishing/templates/' + template.id, body); else await managementApi.post('/studio/phishing/templates', body); }))
    { toast.success(t(lang, 'phishing.templateSaved'), draft.name); onSaved(); }
  }
  return <Modal size="lg" title={t(lang, template ? 'phishing.editTemplate' : 'phishing.newTemplate')} subtitle={t(lang, 'phishing.templateHint')} icon={<Fish size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'phishing.cancel')}</Button>
      <Button disabled={!ready || action.busy} onClick={() => void save('draft')}>{t(lang, 'phishing.saveDraft')}</Button>
      <Button variant="primary" loading={action.busy} disabled={!ready} onClick={() => void save('published')}>{t(lang, 'phishing.publish')}</Button></>}>
    <div className="ph-editor">
      <div className="ui-form">
        <Field label={t(lang, 'phishing.name')} hint={t(lang, 'phishing.nameHint')}><Input value={draft.name} maxLength={150} placeholder={t(lang, 'phishing.namePlaceholder')} onChange={e => set({ name: e.target.value })} /></Field>
        <div className="ui-cols-2">
          <Field label={t(lang, 'phishing.categoryLabel')}><Select value={draft.category} onChange={e => set({ category: e.target.value as Category })}
            options={CATEGORIES.map(value => ({ value, label: t(lang, `phishing.category.${value}`) }))} /></Field>
          <Field label={t(lang, 'phishing.difficultyLabel')}><Select value={draft.difficulty} onChange={e => set({ difficulty: Number(e.target.value) })}
            options={[1, 2, 3].map(level => ({ value: level, label: t(lang, 'phishing.difficulty', { level }) }))} /></Field>
        </div>
        <div className="ui-cols-2">
          <Field label={t(lang, 'phishing.senderName')}><Input value={draft.sender_name} maxLength={120} placeholder={t(lang, 'phishing.senderNamePlaceholder')} onChange={e => set({ sender_name: e.target.value })} /></Field>
          <Field label={t(lang, 'phishing.senderLocal')} hint={t(lang, 'phishing.senderLocalHint')}
            error={draft.sender_local && !localValid ? t(lang, 'phishing.senderLocalInvalid') : undefined}>
            {/* A pasted full address keeps only the part before the @: the domain is chosen per campaign. */}
            <Input value={draft.sender_local} maxLength={64} placeholder={t(lang, 'phishing.senderLocalPlaceholder')} onChange={e => set({ sender_local: e.target.value.split('@')[0].trim() })} /></Field>
        </div>
        <Field label={t(lang, 'phishing.subject')}><Input value={draft.subject} maxLength={200} placeholder={t(lang, 'phishing.subjectPlaceholder')} onChange={e => set({ subject: e.target.value })} /></Field>
        <Field label={t(lang, 'phishing.body')} hint={t(lang, 'phishing.bodyHint', { vars: TEMPLATE_VARIABLES })}><TextArea mono rows={8} value={draft.body_html} onChange={e => set({ body_html: e.target.value })} /></Field>
        <Segmented label={t(lang, 'phishing.landingLabel')} value={draft.landing} onChange={landing => set({ landing })}
          options={[{ value: 'click', label: t(lang, 'phishing.landingClick') }, { value: 'credentials', label: t(lang, 'phishing.landingCredentials') }]} />
        {draft.landing === 'credentials' && <Field label={t(lang, 'phishing.landingTitle')} optional={t(lang, 'phishing.optional')}>
          <Input value={draft.landing_title || ''} maxLength={120} onChange={e => set({ landing_title: e.target.value })} /></Field>}
        <Field label={t(lang, 'phishing.clues')} hint={t(lang, 'phishing.cluesHint')}><TextArea rows={4} value={draft.clues} placeholder={t(lang, 'phishing.cluesPlaceholder')} onChange={e => set({ clues: e.target.value })} /></Field>
      </div>
      <div className="ph-editor-preview"><span className="ph-label">{t(lang, 'phishing.preview')}</span><EmailFrame preview={preview} lang={lang} missing={missing} /></div>
    </div>
  </Modal>;
}

function TemplatePreview({ lang, onSessionExpired, template, onClose }: Props & { template: Template; onClose: () => void }) {
  const draft = useMemo(() => toDraft(template), [template]);
  const preview = useEmailPreview(draft, true);
  void onSessionExpired;
  return <Modal size="lg" title={template.name} icon={<Eye size={20} />} onClose={onClose} footer={<Button onClick={onClose}>{t(lang, 'phishing.close')}</Button>}>
    <EmailFrame preview={preview} lang={lang} />
    {(template.clues || []).length > 0 && <div className="ph-clues"><strong>{t(lang, 'phishing.clues')}</strong><ul>{template.clues!.map((clue, index) => <li key={index}>{clue}</li>)}</ul></div>}
  </Modal>;
}

function Domains({ lang, onSessionExpired }: Props) {
  const resource = useResource<{ domains: Domain[] }>('/superadmin/phishing/domains', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [domain, setDomain] = useState('');
  useErrorToast(action.error, lang);
  async function add() {
    if (await action.run(async () => { await managementApi.post('/superadmin/phishing/domains', { domain }); setDomain(''); resource.reload(); })) toast.success(t(lang, 'phishing.domainAdded'));
  }
  async function toggle(row: Domain) {
    await action.run(async () => { await managementApi.patch('/superadmin/phishing/domains/' + row.id, { domain: row.domain, is_active: !row.is_active }); resource.reload(); });
  }
  return <Card>
    <CardHeader icon={Globe} title={t(lang, 'phishing.domains')} description={t(lang, 'phishing.domainsHint')} />
    <div className="ph-domain-form"><Input value={domain} placeholder={t(lang, 'phishing.domainPlaceholder')} onChange={e => setDomain(e.target.value)} />
      <Button variant="primary" icon={Plus} disabled={!domain.trim()} loading={action.busy} onClick={() => void add()}>{t(lang, 'phishing.addDomain')}</Button></div>
    {(resource.data?.domains || []).length ? <ul className="ph-domains">{resource.data!.domains.map(row => <li key={row.id}>
      <code>{row.domain}</code><Switch checked={!!row.is_active} onChange={() => void toggle(row)} label={t(lang, row.is_active ? 'phishing.active' : 'phishing.inactive')} />
    </li>)}</ul> : <p className="ui-hint">{t(lang, 'phishing.noDomains')}</p>}
  </Card>;
}

type Period = '30' | '90' | '365' | 'all';
const DAY = 86400000;
const launchedAt = (row: Campaign) => new Date(row.starts_at.endsWith('Z') ? row.starts_at : row.starts_at + 'Z').getTime();
const rateOf = (part: number, whole: number) => whole ? Math.round(part / whole * 1000) / 10 : null;

function totals(rows: Campaign[]) {
  const sum = (key: keyof Stats) => rows.reduce((total, row) => total + (row.stats[key] as number || 0), 0);
  const sent = sum('sent'), clicked = sum('clicked'), submitted = sum('submitted');
  return { launched: rows.filter(row => row.status === 'running' || row.status === 'sent').length,
    scheduled: rows.filter(row => row.status === 'scheduled').length, targets: sum('targets'), sent, opened: sum('opened'),
    clicked, submitted, failed: sum('failed'), clickRate: rateOf(clicked, sent), submitRate: rateOf(submitted, sent) };
}

/** Why a campaign deserves a look, most serious first (empty: nothing to do). */
function attention(row: Campaign, lang: Lang) {
  const reasons: { tone: Tone; label: string }[] = [];
  if ((row.stats.submit_rate ?? 0) >= 10) reasons.push({ tone: 'danger', label: t(lang, 'phishing.watch.submissions', { rate: percent(row.stats.submit_rate) }) });
  if ((row.stats.click_rate ?? 0) >= 20) reasons.push({ tone: 'warning', label: t(lang, 'phishing.watch.clicks', { rate: percent(row.stats.click_rate) }) });
  if (row.stats.failed > 0) reasons.push({ tone: 'neutral', label: t(lang, 'phishing.watch.failed', { count: row.stats.failed }) });
  return reasons;
}

/** Campaigns tab: one filter row scoping key figures, analytics and the campaign table, all from real results. */
function CampaignsDashboard({ lang, onSessionExpired, onCreate }: Props & { onCreate: () => void }) {
  const resource = useResource<{ campaigns: Campaign[] }>('/admin/phishing/campaigns', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [period, setPeriod] = useState<Period>('90'), [status, setStatus] = useState('all'), [category, setCategory] = useState('all'), [search, setSearch] = useState('');
  const [open, setOpen] = useState<number | null>(null), [page, setPage] = useState(1);
  useErrorToast(action.error, lang);
  const all = resource.data?.campaigns || [], loading = resource.loading && !resource.data;
  const days = period === 'all' ? null : Number(period), now = Date.now();
  const matches = (row: Campaign) => (status === 'all' || row.status === status) && (category === 'all' || row.category === category)
    && row.name.toLowerCase().includes(search.trim().toLowerCase());
  const rows = all.filter(row => matches(row) && (days == null || launchedAt(row) >= now - days * DAY));
  const previous = days == null ? null : all.filter(row => matches(row) && launchedAt(row) >= now - 2 * days * DAY && launchedAt(row) < now - days * DAY);
  const current = totals(rows), before = previous ? totals(previous) : null;
  // A trend is shown only when the previous period has results to compare with.
  const delta = (now_: number | null, then: number | null | undefined) => before && before.sent > 0 && now_ != null && then != null ? Math.round((now_ - then) * 10) / 10 : null;
  const sentRows = rows.filter(row => row.stats.sent > 0).sort((a, b) => launchedAt(a) - launchedAt(b));
  const shortDate = (row: Campaign) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(new Date(launchedAt(row)));
  const longDate = (row: Campaign) => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(launchedAt(row)));
  const trend = sentRows.map(row => ({ id: row.id, label: row.name, date: shortDate(row), value: row.stats.click_rate ?? 0,
    detail: t(lang, 'phishing.trendDetail', { submitted: percent(row.stats.submit_rate), sent: row.stats.sent }) }));
  const watch = rows.map(row => ({ row, reasons: attention(row, lang) })).filter(item => item.reasons.length)
    .sort((a, b) => (b.row.stats.submit_rate ?? 0) - (a.row.stats.submit_rate ?? 0) || (b.row.stats.click_rate ?? 0) - (a.row.stats.click_rate ?? 0)).slice(0, 5);
  const pageSize = 10, shown = [...rows].sort((a, b) => launchedAt(b) - launchedAt(a)).slice((page - 1) * pageSize, page * pageSize);
  const filtered = status !== 'all' || category !== 'all' || !!search.trim();
  async function cancel(row: Campaign) {
    if (!window.confirm(t(lang, 'phishing.cancelConfirm'))) return;
    if (await action.run(async () => { await managementApi.post('/admin/phishing/campaigns/' + row.id + '/cancel'); resource.reload(); })) toast.success(t(lang, 'phishing.cancelled'));
  }
  const columns: Column<Campaign>[] = [
    { id: 'name', header: t(lang, 'phishing.campaign'), mobile: 'primary', cell: row => <div className="ph-name">
      <button type="button" className="ph-link" onClick={event => { event.stopPropagation(); setOpen(row.id); }}>{row.name}</button>
      <span className="ui-hint">{t(lang, 'phishing.difficulty', { level: row.difficulty })} · {t(lang, row.landing === 'credentials' ? 'phishing.landingCredentials' : 'phishing.landingClick')}</span></div> },
    { id: 'type', header: t(lang, 'phishing.scenario'), mobile: 'meta', cell: row => <Badge tone="neutral">{tOr(lang, `phishing.category.${row.category}`, row.category)}</Badge> },
    { id: 'status', header: t(lang, 'phishing.status'), cell: row => <StatusBadge tone={STATUS_TONE[row.status]}>{t(lang, `phishing.statusValue.${row.status}`)}</StatusBadge> },
    { id: 'start', header: t(lang, 'phishing.launch'), mobile: 'meta', cell: row => <span className="ph-num">{longDate(row)}</span> },
    { id: 'sent', header: t(lang, 'phishing.sent'), cell: row => <div className="ph-sent"><span className="ph-num">{row.stats.sent} / {row.stats.targets}</span>
      {row.status !== 'sent' && row.status !== 'cancelled' && row.stats.targets > 0 && <span className="ph-meter" aria-hidden="true">
        <span className="ph-meter-fill ph-meter-primary" style={{ width: `${row.stats.sent / row.stats.targets * 100}%` }} /></span>}</div> },
    { id: 'open', header: t(lang, 'phishing.opens'), cell: row => <span className="ph-num">{percent(row.stats.open_rate)}</span> },
    { id: 'click', header: t(lang, 'phishing.clicks'), cell: row => <RateMeter value={row.stats.click_rate} /> },
    { id: 'submit', header: t(lang, 'phishing.submissions'), cell: row => <RateMeter value={row.stats.submit_rate} /> },
    { id: 'actions', header: t(lang, 'phishing.actions'), srOnlyHeader: true, mobile: 'actions', cell: row => <Menu label={t(lang, 'phishing.actionsFor', { name: row.name })} items={[
      { label: t(lang, 'phishing.viewDetails'), icon: Eye, onSelect: () => setOpen(row.id) },
      ...(['scheduled', 'running'].includes(row.status) ? [{ label: t(lang, 'phishing.cancelCampaign'), icon: Ban, danger: true, separatorBefore: true, onSelect: () => void cancel(row) }] : []),
    ]} /> },
  ];
  if (resource.error != null) return <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'phishing.retry')}</Button></ErrorNotice>;
  if (!loading && !all.length) return <Card padding="none" className="ph-onboarding"><EmptyState icon={ShieldAlert} title={t(lang, 'phishing.noCampaigns')}
    description={t(lang, 'phishing.noCampaignsHint')} action={<Button variant="primary" icon={Plus} onClick={onCreate}>{t(lang, 'phishing.newCampaign')}</Button>} /></Card>;
  return <div className="ph-dashboard">
    <div className="ph-filters" role="search">
      <Segmented label={t(lang, 'phishing.period')} value={period} onChange={value => { setPeriod(value); setPage(1); }} options={[
        { value: '30', label: t(lang, 'phishing.days', { count: 30 }) }, { value: '90', label: t(lang, 'phishing.days', { count: 90 }) },
        { value: '365', label: t(lang, 'phishing.months12') }, { value: 'all', label: t(lang, 'phishing.allTime') }]} />
      <Select size="sm" aria-label={t(lang, 'phishing.status')} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} options={[
        { value: 'all', label: t(lang, 'phishing.allStatuses') }, ...(['scheduled', 'running', 'sent', 'cancelled'] as const).map(value => ({ value, label: t(lang, `phishing.statusValue.${value}`) }))]} />
      <Select size="sm" aria-label={t(lang, 'phishing.scenario')} value={category} onChange={e => { setCategory(e.target.value); setPage(1); }} options={[
        { value: 'all', label: t(lang, 'phishing.allScenarios') }, ...CATEGORIES.map(value => ({ value, label: t(lang, `phishing.category.${value}`) }))]} />
      <SearchInput value={search} onChange={value => { setSearch(value); setPage(1); }} label={t(lang, 'phishing.searchCampaigns')} placeholder={t(lang, 'phishing.searchCampaigns')} />
      {filtered && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => { setStatus('all'); setCategory('all'); setSearch(''); setPage(1); }}>{t(lang, 'phishing.resetFilters')}</Button>}
    </div>

    <div className="ui-kpi-grid ph-kpis-top">
      <KpiCard loading={loading} title={t(lang, 'phishing.kpi.launched')} value={current.launched} icon={Send} trend={delta(current.launched, before?.launched)} trendLabel={t(lang, 'phishing.vsPrevious')}
        meta={current.scheduled ? t(lang, 'phishing.kpi.scheduled', { count: current.scheduled }) : t(lang, 'phishing.kpi.inPeriod')} />
      <KpiCard loading={loading} title={t(lang, 'phishing.kpi.sent')} value={current.sent} icon={Mail} trend={delta(current.sent, before?.sent)} trendLabel={t(lang, 'phishing.vsPrevious')}
        meta={t(lang, 'phishing.kpi.recipients', { count: current.targets })} />
      <KpiCard loading={loading} title={t(lang, 'phishing.kpi.clickRate')} value={current.clickRate} suffix=" %" icon={MousePointerClick} tone={(current.clickRate ?? 0) > 25 ? 'warning' : 'primary'}
        trend={delta(current.clickRate, before?.clickRate)} trendLabel={t(lang, 'phishing.pointsVsPrevious')} trendGood="down"
        meta={t(lang, 'phishing.kpi.clicked', { count: current.clicked })} sparkline={sentRows.slice(-12).map(row => row.stats.click_rate ?? 0)} />
      <KpiCard loading={loading} title={t(lang, 'phishing.kpi.submitRate')} value={current.submitRate} suffix=" %" icon={KeyRound} tone={(current.submitRate ?? 0) > 10 ? 'danger' : 'primary'}
        trend={delta(current.submitRate, before?.submitRate)} trendLabel={t(lang, 'phishing.pointsVsPrevious')} trendGood="down"
        meta={t(lang, 'phishing.kpi.submitted', { count: current.submitted })} sparkline={sentRows.slice(-12).map(row => row.stats.submit_rate ?? 0)} />
    </div>

    <div className="ph-analytics">
      <Card className="ph-panel ph-panel-wide" aria-labelledby="ph-trend">
        <CardHeader id="ph-trend" icon={TrendingDown} title={t(lang, 'phishing.trendTitle')} description={t(lang, 'phishing.trendHint')} />
        {loading ? <Skeleton height={220} /> : trend.length >= 2 ? <TrendChart points={trend} label={t(lang, 'phishing.trendTitle')} onSelect={setOpen} />
          : <EmptyState compact icon={TrendingDown} title={t(lang, 'phishing.trendEmpty')} description={trend.length === 1 ? t(lang, 'phishing.trendOne', { rate: percent(trend[0].value) }) : t(lang, 'phishing.trendEmptyHint')} />}
      </Card>
      <Card className="ph-panel" aria-labelledby="ph-watch">
        <CardHeader id="ph-watch" icon={AlertTriangle} title={t(lang, 'phishing.watchTitle')} description={t(lang, 'phishing.watchHint')} />
        {loading ? <><Skeleton height={44} /><Skeleton height={44} /></> : watch.length ? <ul className="ph-watch">{watch.map(({ row, reasons }) => <li key={row.id}>
          <button type="button" onClick={() => setOpen(row.id)}><strong>{row.name}</strong>
            <span className="ph-watch-reasons">{reasons.map(reason => <StatusBadge key={reason.label} tone={reason.tone}>{reason.label}</StatusBadge>)}</span></button>
        </li>)}</ul> : <EmptyState compact tone="success" icon={ShieldCheck} title={t(lang, 'phishing.watchEmpty')} description={t(lang, 'phishing.watchEmptyHint')} />}
      </Card>
      <Card className="ph-panel" aria-labelledby="ph-funnel">
        <CardHeader id="ph-funnel" icon={Filter} title={t(lang, 'phishing.funnelTitle')} description={t(lang, 'phishing.funnelHint')} />
        {loading ? <Skeleton height={160} /> : current.sent ? <>
          <Funnel base={current.sent} steps={[
            { key: 'sent', label: t(lang, 'phishing.step.sent'), value: current.sent },
            { key: 'opened', label: t(lang, 'phishing.step.opened'), value: current.opened, note: t(lang, 'phishing.indicative') },
            { key: 'clicked', label: t(lang, 'phishing.step.clicked'), value: current.clicked },
            { key: 'submitted', label: t(lang, 'phishing.step.submitted'), value: current.submitted }]} />
          <p className="ui-hint ph-footnote">{t(lang, 'phishing.reportsMissing')}</p></>
          : <EmptyState compact icon={Filter} title={t(lang, 'phishing.noResults')} description={t(lang, 'phishing.noResultsHint')} />}
      </Card>
      <Card className="ph-panel" aria-labelledby="ph-split">
        <CardHeader id="ph-split" icon={PieChart} title={t(lang, 'phishing.splitTitle')} description={t(lang, 'phishing.splitHint')} />
        {loading ? <Skeleton height={120} /> : current.sent || current.failed ? <SegmentedBar label={t(lang, 'phishing.splitTitle')} parts={[
          { key: 'safe', label: t(lang, 'phishing.outcome.safe'), value: Math.max(current.sent - current.clicked, 0), tone: 'success' },
          { key: 'clicked', label: t(lang, 'phishing.outcome.clickedOnly'), value: Math.max(current.clicked - current.submitted, 0), tone: 'warning' },
          { key: 'submitted', label: t(lang, 'phishing.outcome.submitted'), value: current.submitted, tone: 'danger' },
          { key: 'failed', label: t(lang, 'phishing.outcome.failed'), value: current.failed, tone: 'neutral' }]} />
          : <EmptyState compact icon={PieChart} title={t(lang, 'phishing.noResults')} description={t(lang, 'phishing.noResultsHint')} />}
      </Card>
    </div>

    <Card padding="none" className="ph-table-card" aria-labelledby="ph-table">
      <div className="ph-table-head"><h2 id="ph-table">{t(lang, 'phishing.campaigns')}</h2><span className="ui-hint">{t(lang, 'phishing.campaignCount', { count: rows.length })}</span></div>
      <DataTable label={t(lang, 'phishing.campaigns')} columns={columns} rows={shown} rowKey={row => row.id} loading={loading} onRowClick={row => setOpen(row.id)}
        empty={<EmptyState compact icon={Search} title={t(lang, 'phishing.noMatch')} description={t(lang, 'phishing.noMatchHint')} />} />
      {rows.length > pageSize && <div className="ph-pagination"><Pagination page={page} pageSize={pageSize} total={rows.length} onPage={setPage} labels={{
        range: (from, to, total) => t(lang, 'phishing.range', { from, to, total }), previous: t(lang, 'phishing.previous'), next: t(lang, 'phishing.next'),
        perPage: t(lang, 'phishing.perPage'), page: n => t(lang, 'phishing.pageN', { n }) }} /></div>}
    </Card>
    {open != null && <CampaignDetailDialog lang={lang} onSessionExpired={onSessionExpired} id={open} onClose={() => { setOpen(null); resource.reload(); }} />}
  </div>;
}


function localNow() {
  const now = new Date(Date.now() + 5 * 60000);
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function CampaignDialog({ lang, onSessionExpired, onClose, onCreated }: Props & { onClose: () => void; onCreated: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const mine = useResource<{ templates: Template[] }>('/studio/phishing/templates', onSessionExpired);
  const library = useResource<{ templates: Template[] }>('/studio/phishing/templates/library', onSessionExpired);
  const domains = useResource<{ domains: Domain[]; sender_configured: boolean }>('/admin/phishing/domains', onSessionExpired);
  const teams = useResource<{ teams: { id: number; name: string; members_count: number }[] }>('/admin/teams', onSessionExpired);
  const courses = useResource<{ courses: Course[] }>('/admin/courses', onSessionExpired);
  const templates = [...(mine.data?.templates || []).filter(row => row.status === 'published'), ...(library.data?.templates || [])];
  const [draft, setDraft] = useState({ name: '', template_id: 0, domain_id: 0, scope: 'all' as 'all' | 'teams', team_ids: [] as number[],
    starts_at: localNow(), spread_hours: 48, remediation_course_id: 0, acknowledged: false });
  const set = (patch: Partial<typeof draft>) => setDraft(current => ({ ...current, ...patch }));
  useEffect(() => { if (!draft.template_id && templates.length) set({ template_id: templates[0].id }); }, [templates.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!draft.domain_id && domains.data?.domains.length) set({ domain_id: domains.data.domains[0].id }); }, [domains.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const template = templates.find(row => row.id === draft.template_id);
  const templateDraft = useMemo(() => toDraft(template || null), [template]);
  // The template gives the part before the @, the chosen domain completes the sender address.
  const preview = useEmailPreview(templateDraft, !!template, draft.domain_id || undefined);
  // The date only counts once confirmed with OK, so a half-typed value is never scheduled by mistake.
  const [pendingStart, setPendingStart] = useState(draft.starts_at);
  const startConfirmed = pendingStart === draft.starts_at;
  const [step, setStep] = useState<'form' | 'recap'>('form');
  const [recipients, setRecipients] = useState<number | null>(null);
  const ready = draft.name.trim() && draft.template_id && draft.domain_id && draft.acknowledged && startConfirmed && (draft.scope === 'all' || draft.team_ids.length) && domains.data?.sender_configured;
  const canTest = !!(draft.template_id && draft.domain_id && domains.data?.sender_configured);
  useErrorToast(action.error, lang);
  const chosenTeams = (teams.data?.teams || []).filter(team => draft.team_ids.includes(team.id));
  const spreadLabel = (hours: number) => hours ? t(lang, 'phishing.spreadDays', { count: hours / 24 }) : t(lang, 'phishing.spreadNone');
  const startLabel = (value: string) => value ? new Intl.DateTimeFormat(lang, { dateStyle: 'full', timeStyle: 'short' }).format(new Date(value)) : '—';
  async function sendTest() {
    let to = '';
    if (await action.run(async () => {
      to = (await managementApi.post<{ sent_to: string }>('/admin/phishing/campaigns/test', { template_id: draft.template_id, domain_id: draft.domain_id,
        remediation_course_id: draft.remediation_course_id || null })).sent_to;
    })) toast.success(t(lang, 'phishing.testSent'), to);
  }
  async function review(event: React.FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setRecipients(null);
    setStep('recap');
    const query = draft.scope === 'teams' ? '?' + draft.team_ids.map(id => 'team_ids=' + id).join('&') : '';
    managementApi.get<{ recipients: number }>('/admin/phishing/audience' + query).then(result => setRecipients(result.recipients)).catch(() => setRecipients(null));
  }
  async function launch() {
    if (!ready) return;
    if (await action.run(async () => {
      await managementApi.post('/admin/phishing/campaigns', { name: draft.name.trim(), template_id: draft.template_id, domain_id: draft.domain_id,
        team_ids: draft.scope === 'teams' ? draft.team_ids : null, starts_at: new Date(draft.starts_at).toISOString(), spread_hours: draft.spread_hours,
        remediation_course_id: draft.remediation_course_id || null, acknowledged: true });
    })) { toast.success(t(lang, 'phishing.campaignScheduled'), draft.name); onCreated(); }
  }
  const published = (courses.data?.courses || []).filter(c => c.status === 'published' && (c.kind || 'course') === 'course');
  return <Modal size="lg" title={t(lang, 'phishing.newCampaign')} subtitle={t(lang, 'phishing.campaignHint')} icon={<ShieldAlert size={20} />} onClose={onClose} busy={action.busy}
    footer={step === 'recap'
      ? <><Button onClick={() => setStep('form')} disabled={action.busy}>{t(lang, 'phishing.back')}</Button>
        <Button variant="primary" icon={Send} loading={action.busy} disabled={!ready} onClick={launch}>{t(lang, 'phishing.schedule')}</Button></>
      : <><Button onClick={onClose} disabled={action.busy}>{t(lang, 'phishing.cancel')}</Button>
        <Button icon={Mail} onClick={sendTest} disabled={!canTest || action.busy}>{t(lang, 'phishing.sendTest')}</Button>
        <Button type="submit" form={formId} variant="primary" disabled={!ready || action.busy}>{t(lang, 'phishing.review')}</Button></>}>
    {step === 'recap' ? <div className="ph-recap">
      <p className="ui-hint">{t(lang, 'phishing.recapHint')}</p>
      <dl>
        <dt>{t(lang, 'phishing.campaignName')}</dt><dd>{draft.name.trim()}</dd>
        <dt>{t(lang, 'phishing.template')}</dt><dd>{template?.name || '—'}</dd>
        <dt>{t(lang, 'phishing.domain')}</dt><dd>{(domains.data?.domains || []).find(row => row.id === draft.domain_id)?.domain || '—'}</dd>
        <dt>{t(lang, 'phishing.audience')}</dt><dd>{draft.scope === 'all' ? t(lang, 'phishing.everyone') : chosenTeams.map(team => team.name).join(', ')}</dd>
        <dt>{t(lang, 'phishing.recipients')}</dt><dd>{recipients == null ? '…' : t(lang, 'phishing.recipientsCount', { count: recipients })}</dd>
        <dt>{t(lang, 'phishing.start')}</dt><dd>{startLabel(draft.starts_at)}</dd>
        <dt>{t(lang, 'phishing.spread')}</dt><dd>{spreadLabel(draft.spread_hours)}</dd>
      </dl>
    </div> : <div className="ph-editor">
      <form id={formId} className="ui-form" onSubmit={review} noValidate>
        {domains.data && !domains.data.sender_configured && <ErrorNotice error={new Error(t(lang, 'phishing.senderMissing'))} lang={lang} />}
        {domains.data && !domains.data.domains.length && <p className="ui-hint">{t(lang, 'phishing.noActiveDomain')}</p>}
        <Field label={t(lang, 'phishing.campaignName')}><Input value={draft.name} maxLength={150} placeholder={t(lang, 'phishing.campaignNamePlaceholder')} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label={t(lang, 'phishing.template')}><Select value={draft.template_id} onChange={e => set({ template_id: Number(e.target.value) })}
          options={templates.map(row => ({ value: row.id, label: `${row.name} · ${t(lang, 'phishing.difficulty', { level: row.difficulty })}` }))} /></Field>
        <Field label={t(lang, 'phishing.domain')}><Select value={draft.domain_id} onChange={e => set({ domain_id: Number(e.target.value) })}
          options={(domains.data?.domains || []).map(row => ({ value: row.id, label: row.domain }))} /></Field>
        <Segmented label={t(lang, 'phishing.audience')} value={draft.scope} onChange={scope => set({ scope })}
          options={[{ value: 'all', label: t(lang, 'phishing.everyone') }, { value: 'teams', label: t(lang, 'phishing.someTeams') }]} />
        {draft.scope === 'teams' && <div className="ph-teams">{(teams.data?.teams || []).map(team => <CheckCard key={team.id} checked={draft.team_ids.includes(team.id)}
          onChange={checked => set({ team_ids: checked ? [...draft.team_ids, team.id] : draft.team_ids.filter(id => id !== team.id) })}
          description={t(lang, 'phishing.members', { count: team.members_count })}>{team.name}</CheckCard>)}</div>}
        <div className="ui-cols-2">
          <div className="ph-date"><Field label={t(lang, 'phishing.start')} hint={startConfirmed ? startLabel(draft.starts_at) : t(lang, 'phishing.confirmStart')}>
            <Input type="datetime-local" value={pendingStart} onChange={e => setPendingStart(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && pendingStart) { e.preventDefault(); set({ starts_at: pendingStart }); } }} /></Field>
            <Button onClick={() => set({ starts_at: pendingStart })} disabled={!pendingStart || startConfirmed}>OK</Button></div>
          <Field label={t(lang, 'phishing.spread')} hint={t(lang, 'phishing.spreadHint')}><Select value={draft.spread_hours} onChange={e => set({ spread_hours: Number(e.target.value) })}
            options={[0, 24, 48, 72, 120].map(hours => ({ value: hours, label: spreadLabel(hours) }))} /></Field>
        </div>
        <Field label={t(lang, 'phishing.remediation')} optional={t(lang, 'phishing.optional')} hint={t(lang, 'phishing.remediationHint')}>
          <Select value={draft.remediation_course_id} onChange={e => set({ remediation_course_id: Number(e.target.value) })}
            options={[{ value: 0, label: t(lang, 'phishing.noRemediation') }, ...published.map(c => ({ value: c.id, label: c.title }))]} /></Field>
        <Checkbox checked={draft.acknowledged} onChange={acknowledged => set({ acknowledged })}>{t(lang, 'phishing.acknowledge')}</Checkbox>
      </form>
      <div className="ph-editor-preview"><span className="ph-label">{t(lang, 'phishing.preview')}</span><EmailFrame preview={preview} lang={lang} /></div>
    </div>}
  </Modal>;
}

function CampaignDetailDialog({ lang, onSessionExpired, id, onClose }: Props & { id: number; onClose: () => void }) {
  const resource = useResource<{ campaign: CampaignDetail }>('/admin/phishing/campaigns/' + id, onSessionExpired);
  const action = useAction(onSessionExpired);
  useErrorToast(action.error, lang);
  const campaign = resource.data?.campaign;
  async function cancel() {
    if (!window.confirm(t(lang, 'phishing.cancelConfirm'))) return;
    if (await action.run(async () => { await managementApi.post('/admin/phishing/campaigns/' + id + '/cancel'); resource.reload(); })) toast.success(t(lang, 'phishing.cancelled'));
  }
  const stamp = (value: string | null) => value ? new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value.endsWith('Z') ? value : value + 'Z')) : '—';
  const outcome = (row: Person) => row.submitted_at ? <StatusBadge tone="danger">{t(lang, 'phishing.outcome.submitted')}</StatusBadge>
    : row.clicked_at ? <StatusBadge tone="warning">{t(lang, 'phishing.outcome.clicked')}</StatusBadge>
    : row.send_error ? <StatusBadge tone="neutral">{t(lang, 'phishing.outcome.failed')}</StatusBadge>
    : row.sent_at ? <StatusBadge tone="success">{t(lang, 'phishing.outcome.safe')}</StatusBadge> : <StatusBadge tone="neutral">{t(lang, 'phishing.outcome.pending')}</StatusBadge>;
  const people: Column<Person>[] = [
    { id: 'name', header: t(lang, 'phishing.person'), mobile: 'primary', cell: row => <span><strong>{row.name}</strong><br /><span className="ui-hint">{row.email}</span></span> },
    { id: 'team', header: t(lang, 'phishing.team'), mobile: 'meta', cell: row => row.team || '—' },
    { id: 'outcome', header: t(lang, 'phishing.result'), cell: outcome },
    { id: 'clicked', header: t(lang, 'phishing.clickedAt'), cell: row => stamp(row.clicked_at) },
  ];
  return <Modal size="lg" title={campaign?.name || t(lang, 'phishing.campaign')} subtitle={campaign ? `${campaign.subject} · ${campaign.domain}` : undefined} icon={<ShieldAlert size={20} />} onClose={onClose}
    footer={<>{campaign && ['scheduled', 'running'].includes(campaign.status) && <Button variant="danger" icon={Ban} loading={action.busy} onClick={() => void cancel()}>{t(lang, 'phishing.cancelCampaign')}</Button>}
      <Button onClick={onClose}>{t(lang, 'phishing.close')}</Button></>}>
    {!campaign ? <LoadingState label={t(lang, 'phishing.loading')} /> : <div className="ph-detail">
      <div className="ph-detail-meta">
        <StatusBadge tone={STATUS_TONE[campaign.status]}>{t(lang, `phishing.statusValue.${campaign.status}`)}</StatusBadge>
        <Badge tone="neutral">{tOr(lang, `phishing.category.${campaign.category}`, campaign.category)}</Badge>
        <span className="ui-hint">{t(lang, 'phishing.ofTargets', { count: campaign.stats.targets })} · {stamp(campaign.starts_at)}</span>
      </div>
      {campaign.stats.sent > 0 ? <div className="ph-detail-grid">
        <section><h3>{t(lang, 'phishing.funnelTitle')}</h3><Funnel base={campaign.stats.sent} steps={[
          { key: 'sent', label: t(lang, 'phishing.step.sent'), value: campaign.stats.sent },
          { key: 'opened', label: t(lang, 'phishing.step.opened'), value: campaign.stats.opened, note: t(lang, 'phishing.indicative') },
          { key: 'clicked', label: t(lang, 'phishing.step.clicked'), value: campaign.stats.clicked },
          { key: 'submitted', label: t(lang, 'phishing.step.submitted'), value: campaign.stats.submitted }]} /></section>
        <section><h3>{t(lang, 'phishing.splitTitle')}</h3><SegmentedBar label={t(lang, 'phishing.splitTitle')} parts={[
          { key: 'safe', label: t(lang, 'phishing.outcome.safe'), value: Math.max(campaign.stats.sent - campaign.stats.clicked, 0), tone: 'success' },
          { key: 'clicked', label: t(lang, 'phishing.outcome.clickedOnly'), value: Math.max(campaign.stats.clicked - campaign.stats.submitted, 0), tone: 'warning' },
          { key: 'submitted', label: t(lang, 'phishing.outcome.submitted'), value: campaign.stats.submitted, tone: 'danger' },
          { key: 'failed', label: t(lang, 'phishing.outcome.failed'), value: campaign.stats.failed, tone: 'neutral' }]} /></section>
      </div> : <p className="ui-hint">{t(lang, 'phishing.notSentYet')}</p>}
      {campaign.teams.length > 1 && <div className="ph-team-stats">{campaign.teams.map(row => <div key={row.team || '-'}>
        <strong>{row.team || t(lang, 'phishing.noTeam')}</strong><span className="ui-hint">{t(lang, 'phishing.teamLine', { clicked: percent(row.click_rate), submitted: percent(row.submit_rate), sent: row.sent })}</span>
      </div>)}</div>}
      <DataTable label={t(lang, 'phishing.people', { count: campaign.people.length })} columns={people} rows={campaign.people} rowKey={row => row.user_id} />
      <p className="ui-hint">{t(lang, 'phishing.privacyHint')}</p>
    </div>}
  </Modal>;
}
