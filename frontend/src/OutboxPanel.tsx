import { useMemo, useState } from 'react';
import { Building2, Copy, Eye, Inbox, Link2, Mail, MailCheck, RefreshCw, RotateCcw, Send, Settings2 } from 'lucide-react';
import type { Lang } from './types';
import type { ManagedUser } from './management-types';
import { managementApi } from './management-api';
import { useAction, useResource } from './hooks/useManagement';
import {
  Badge, Button, Card, CardHeader, DataTable, EmptyState, ErrorNotice, FilterBar, Menu, Modal, Pagination, SearchInput, Select, StatusBadge, toast, useErrorToast,
  type Column, type Tone,
} from './components/ui';
import { UserAvatar } from './components/shared';
import { parseServerDate } from './components/shared/audit';
import './outbox.css';
import { t, type TextKey } from './i18n';

type OutboxItem = { id: number; recipient: string; subject: string; body: string; status: string; type?: string; organization?: string | null;
  created_at?: string; sent_at?: string | null; error?: string | null; attempts?: number };
const STATUS: Record<string, { tone: Tone; label: TextKey }> = {
  pending: { tone: 'warning', label: 'outbox.deliveryStatus.pending' }, queued: { tone: 'warning', label: 'outbox.deliveryStatus.queued' },
  sent: { tone: 'success', label: 'outbox.deliveryStatus.sent' }, failed: { tone: 'danger', label: 'outbox.deliveryStatus.failed' },
};
/** Message types, derived by the API from the event key (never shown raw). */
const TYPES: Record<string, { label: TextKey; tone: Tone; group: string }> = {
  invite: { label: 'outbox.messageType.invite', tone: 'primary', group: 'invite' },
  reset: { label: 'outbox.messageType.reset', tone: 'indigo', group: 'reset' },
  reminder: { label: 'outbox.messageType.reminder', tone: 'cyan', group: 'reminder' },
  late: { label: 'outbox.messageType.late', tone: 'warning', group: 'late' },
  assignment: { label: 'outbox.messageType.assignment', tone: 'slate', group: 'assignment' },
  'demo-assignment': { label: 'outbox.messageType.demoAssignment', tone: 'slate', group: 'assignment' },
  'member-course': { label: 'outbox.messageType.memberCourse', tone: 'slate', group: 'assignment' },
  certificate: { label: 'outbox.messageType.certificate', tone: 'success', group: 'certificate' },
};
const statusOf = (value?: string): { tone: Tone; label?: TextKey } => STATUS[value || 'pending'] || { tone: 'neutral' };
const statusText = (lang: Lang, value?: string): string => { const label = statusOf(value).label; return label ? t(lang, label) : value || '—'; };
const firstLink = (body: string) => body.match(/https?:\/\/\S+/)?.[0] || null;

/** Delivery queue (invitations, reminders…). Same component for an organization (Settings) and for the
 * platform (SuperAdmin), which adds the Organization column/filter and has no prepare/dispatch actions. */
export function OutboxPanel({ lang, onSessionExpired, scope }: { lang: Lang; onSessionExpired: () => void; scope: 'organization' | 'platform' }) {
  const platform = scope === 'platform', base = platform ? '/superadmin' : '/admin';
  const outbox = useResource<{ messages?: OutboxItem[]; outbox?: OutboxItem[]; mail_enabled?: boolean; mail_provider?: string | null }>(base + '/outbox', onSessionExpired);
  const users = useResource<{ users: ManagedUser[] }>(base + '/users', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [open, setOpen] = useState<OutboxItem | null>(null), [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState(''), [org, setOrg] = useState(''), [type, setType] = useState(''), [status, setStatus] = useState('');
  useErrorToast(action.error, lang);

  const messages = outbox.data?.messages || outbox.data?.outbox || [];
  const byEmail = useMemo(() => new Map((users.data?.users || []).map(u => [u.email.toLowerCase(), u])), [users.data]);
  const query = search.trim().toLowerCase();
  const filtered = messages.filter(m => (!org || m.organization === org) && (!type || TYPES[m.type || '']?.group === type)
    && (!status || (status === 'pending' ? !['sent', 'failed'].includes(m.status) : m.status === status))
    && (!query || (m.recipient + ' ' + (byEmail.get(m.recipient.toLowerCase())?.name || '') + ' ' + m.subject).toLowerCase().includes(query)));
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const provider = outbox.data?.mail_provider === 'resend' ? 'Resend' : outbox.data?.mail_provider === 'smtp' ? 'SMTP' : null;
  const pending = messages.filter(m => (m.status || 'pending') !== 'sent').length;
  const anyFilter = !!(query || org || type || status);
  const reset = () => { setSearch(''); setOrg(''); setType(''); setStatus(''); setPage(1); };
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };
  const organizations = [...new Set(messages.map(m => m.organization).filter(Boolean) as string[])].sort();
  const typeGroups = [...new Map(Object.values(TYPES).map(t => [t.group, t.label])).entries()];

  async function copy(text: string, title: string) {
    if (await action.run(async () => { await navigator.clipboard.writeText(text); })) toast.success(title);
  }
  const prepare = () => {
    if (!window.confirm(t(lang, 'outbox.prepareAutomaticRemindersThatAreDue'))) return;
    void action.run(async () => { await managementApi.post('/admin/reminders/run'); outbox.reload(); })
      .then(ok => ok && toast.success(t(lang, 'outbox.remindersPrepared'), t(lang, 'outbox.newMessagesAppearInTheQueue')));
  };
  const dispatch = () => {
    if (!window.confirm(t(lang, 'outbox.sendQueuedMessages'))) return;
    let sent = 0;
    void action.run(async () => { sent = (await managementApi.post<{ sent: number; status: string }>('/admin/outbox/dispatch')).sent; outbox.reload(); })
      .then(ok => ok && toast.success(t(lang, 'outbox.messagesSent', { sent })));
  };

  const columns: Column<OutboxItem>[] = [
    ...(platform ? [{ id: 'organization', header: t(lang, 'outbox.organization'), mobile: 'meta' as const, cell: (m: OutboxItem) => m.organization
      ? <Badge variant="chip" icon={Building2}>{m.organization}</Badge> : <span className="ui-muted">{t(lang, 'outbox.platform')}</span> }] : []),
    { id: 'recipient', header: t(lang, 'outbox.recipient'), mobile: 'primary', cell: m => {
      const user = byEmail.get(m.recipient.toLowerCase());
      return <span className="ui-identity">{user ? <UserAvatar name={user.name} seed={user.id} size="sm" /> : <span className="outbox-mail-avatar" aria-hidden="true"><Mail size={13} /></span>}
        <span><strong>{user?.name || m.recipient}</strong>{user && <small>{m.recipient}</small>}</span></span>;
    } },
    { id: 'type', header: t(lang, 'generic.type'), cell: m => { const kind = TYPES[m.type || '']; return kind ? <Badge tone={kind.tone}>{t(lang, kind.label)}</Badge> : <Badge>{t(lang, 'outbox.other')}</Badge>; } },
    { id: 'status', header: t(lang, 'outbox.status'), cell: m => { return <StatusBadge tone={statusOf(m.status).tone}>{statusText(lang, m.status)}</StatusBadge>; } },
    { id: 'date', header: t(lang, 'generic.date'), cell: m => m.created_at ? <span className="outbox-date"><strong>{parseServerDate(m.created_at).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}</strong>
      <small>{parseServerDate(m.created_at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}</small></span> : <span className="ui-muted">—</span> },
    { id: 'message', header: t(lang, 'generic.message'), mobile: 'full', cell: m => <Button size="sm" variant="ghost" icon={Eye} onClick={() => setOpen(m)}>{t(lang, 'outbox.viewMessage')}</Button> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: m => {
      const link = firstLink(m.body);
      return <Menu label={t(lang, 'outbox.actionsForTheMessageTo') + m.recipient} items={[
        { label: t(lang, 'outbox.viewMessage'), icon: Eye, onSelect: () => setOpen(m) },
        { label: t(lang, 'outbox.copyMessage'), icon: Copy, onSelect: () => void copy(m.body, t(lang, 'outbox.messageCopied')) },
        ...(link ? [{ label: t(lang, 'outbox.copyLink'), icon: Link2, onSelect: () => void copy(link, t(lang, 'outbox.linkCopied')) }] : []),
      ]} />;
    } },
  ];

  return <Card padding="none" data-reveal aria-labelledby={scope + '-outbox'} className="outbox-card">
    <div className="ui-table-card-head">
      <CardHeader id={scope + '-outbox'} icon={Inbox} title={platform ? t(lang, 'outbox.messagesAcrossEveryOrganization') : t(lang, 'outbox.remindersAndDeliveryQueue')}
        description={platform ? t(lang, 'outbox.invitationsRemindersAndNotificationsPreparedOn')
          : t(lang, 'outbox.trackInvitationsAndRemindersWaitingTo')}
        actions={<>
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={outbox.reload} loading={outbox.loading && !!outbox.data}>{t(lang, 'outbox.refresh')}</Button>
          {!platform && <Button size="sm" icon={Settings2} disabled={action.busy} onClick={prepare}>{t(lang, 'outbox.prepareReminders')}</Button>}
          {!platform && <Button size="sm" variant="primary" icon={Send} disabled={action.busy || !outbox.data?.mail_enabled || !pending} onClick={dispatch}>
            {provider ? t(lang, 'outbox.dispatchQueue', { provider }) : t(lang, 'outbox.dispatchQueue2')}</Button>}
        </>} />
      {!platform && outbox.data && <div className={'outbox-provider' + (outbox.data.mail_enabled ? ' is-on' : '')}>
        {outbox.data.mail_enabled ? <MailCheck size={16} aria-hidden="true" /> : <Mail size={16} aria-hidden="true" />}
        <span>{outbox.data.mail_enabled
          ? t(lang, 'outbox.deliveryActiveViaMessageSPending', { provider, pending })
          : t(lang, 'outbox.noDeliveryProviderConfiguredMessagesStay')}</span>
      </div>}
      {messages.length > 0 && <FilterBar count={`${filtered.length} message${filtered.length > 1 ? 's' : ''}`}
        actions={anyFilter && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>{t(lang, 'outbox.reset')}</Button>}>
        {platform && <Select size="sm" aria-label={t(lang, 'outbox.filterByOrganization')} value={org} onChange={e => changed(setOrg)(e.target.value)}
          options={[{ value: '', label: t(lang, 'outbox.allOrganizations') }, ...organizations.map(o => ({ value: o, label: o }))]} />}
        <Select size="sm" aria-label={t(lang, 'outbox.filterByType')} value={type} onChange={e => changed(setType)(e.target.value)}
          options={[{ value: '', label: t(lang, 'outbox.allTypes') }, ...typeGroups.map(([group, label]) => ({ value: group, label: t(lang, label) }))]} />
        <Select size="sm" aria-label={t(lang, 'outbox.filterByStatus')} value={status} onChange={e => changed(setStatus)(e.target.value)} options={[
          { value: '', label: t(lang, 'outbox.allStatuses') }, { value: 'pending', label: t(lang, 'outbox.pending') },
          { value: 'sent', label: t(lang, 'outbox.sent') }, { value: 'failed', label: t(lang, 'outbox.failed') }]} />
        <SearchInput value={search} onChange={changed(setSearch)} label={t(lang, 'outbox.searchRecipients')} placeholder={t(lang, 'outbox.recipient2')} />
      </FilterBar>}
    </div>
    {outbox.error != null ? <div className="ui-table-card-pad"><ErrorNotice error={outbox.error} lang={lang}><Button size="sm" onClick={outbox.reload}>{t(lang, 'outbox.retry')}</Button></ErrorNotice></div>
      : <DataTable columns={columns} rows={visible} rowKey={m => m.id} loading={outbox.loading && !outbox.data} skeletonRows={4} onRowClick={setOpen} label={t(lang, 'outbox.deliveryQueue')}
          empty={messages.length
            ? <EmptyState compact icon={Inbox} title={t(lang, 'outbox.noResults')} description={t(lang, 'outbox.noMessageMatchesTheseFilters')}
                action={<Button icon={RotateCcw} onClick={reset}>{t(lang, 'outbox.resetFilters')}</Button>} />
            : <EmptyState icon={Inbox} tone="success" title={t(lang, 'outbox.noQueuedMessages')}
                description={t(lang, 'outbox.preparedInvitationsAndRemindersWillAppear')}
                action={!platform && <Button icon={Settings2} onClick={prepare} disabled={action.busy}>{t(lang, 'outbox.prepareReminders')}</Button>} />}
          footer={filtered.length > 10 && <Pagination page={current} pageSize={pageSize} total={filtered.length} onPage={setPage} sizes={[10, 25, 50]}
            onPageSize={size => { setPageSize(size); setPage(1); }}
            labels={{ range: (from, to, total) => t(lang, 'outbox.ofMessages', { from, to, total }),
              previous: t(lang, 'outbox.previousPage'), next: t(lang, 'outbox.nextPage'),
              perPage: t(lang, 'outbox.queuePagination'), page: n => `Page ${n}` }} />} />}
    {open && <Modal placement="side" title={open.subject || t(lang, 'outbox.message')} subtitle={open.recipient} icon={<Mail size={20} />} onClose={() => setOpen(null)}
      footer={<>
        {firstLink(open.body) && <Button icon={Link2} onClick={() => void copy(firstLink(open.body)!, t(lang, 'outbox.linkCopied'))}>{t(lang, 'outbox.copyLink')}</Button>}
        <Button variant="primary" icon={Copy} onClick={() => void copy(open.body, t(lang, 'outbox.messageCopied'))}>{t(lang, 'outbox.copyMessage')}</Button>
      </>}>
      <div className="ui-form">
        <dl className="ui-details outbox-meta">
          {platform && <div><dt>{t(lang, 'outbox.organization')}</dt><dd>{open.organization || t(lang, 'outbox.platform')}</dd></div>}
          <div><dt>{t(lang, 'generic.type')}</dt><dd>{TYPES[open.type || ''] ? t(lang, TYPES[open.type || ''].label) : t(lang, 'outbox.other')}</dd></div>
          <div><dt>{t(lang, 'outbox.status')}</dt><dd><StatusBadge tone={statusOf(open.status).tone}>{statusText(lang, open.status)}</StatusBadge></dd></div>
          {open.error && <div><dt>{t(lang, 'outbox.error')}</dt><dd className="ui-hint ui-hint-error">{open.error}</dd></div>}
        </dl>
        <pre className="ui-code outbox-body">{open.body}</pre>
      </div>
    </Modal>}
  </Card>;
}
