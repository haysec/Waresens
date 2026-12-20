import { useId, useState } from 'react';
import { Check, KeyRound, Pencil, Plus, Power, ShieldCheck, Trash2, UserRoundPlus } from 'lucide-react';
import type { Lang, User } from '../types';
import type { ManagedUser } from '../management-types';
import { managementApi } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import { useReveal } from '../animations';
import { Badge, Button, Card, DataTable, EmptyState, ErrorNotice, Field, Input, Menu, Modal, PageHeader, PasswordInput, PasswordStrength, toast, useErrorToast, type Column } from '../components/ui';
import { AccountStatusBadge, RoleBadge, UserAvatar } from '../components/shared';
import { parseServerDate } from '../components/shared/audit';
import { ResetPasswordDialog } from './Organizations';
import './superadmin.css';
import { t } from '../i18n';

type Props = { lang: Lang; onSessionExpired: () => void; user: User };
type Editing = { kind: 'create' } | { kind: 'edit' | 'password'; account: ManagedUser } | null;

/** Platform operators (SUPERADMIN accounts): same table, avatars and menus as the Admin "Utilisateurs" page. */
export function OperatorsPage({ lang, onSessionExpired, user }: Props) {
  const resource = useResource<{ users: ManagedUser[] }>('/superadmin/superadmins', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [editing, setEditing] = useState<Editing>(null);
  useErrorToast(action.error, lang);
  const run = async (fn: () => Promise<void>, title: string, detail?: string) => { if (await action.run(fn)) { toast.success(title, detail); resource.reload(); } };
  const accounts = resource.data?.users || [];
  const activeCount = accounts.filter(a => a.is_active).length;

  const columns: Column<ManagedUser>[] = [
    { id: 'user', header: t(lang, 'superadmin.user'), mobile: 'primary', cell: a => <span className="ui-identity"><UserAvatar name={a.name} seed={a.id} muted={!a.is_active} />
      <span><strong>{a.name}{a.id === user.id && <Badge variant="chip" className="sa-you">{t(lang, 'superadmin.you')}</Badge>}</strong><small>{a.email}</small></span></span> },
    { id: 'role', header: t(lang, 'superadmin.role'), cell: a => <RoleBadge role={a.role} lang={lang} /> },
    { id: 'status', header: t(lang, 'superadmin.status'), cell: a => <AccountStatusBadge active={a.is_active} lang={lang} /> },
    { id: 'login', header: t(lang, 'superadmin.lastLogin'), cell: a => <span className="ui-muted">{a.last_login ? parseServerDate(a.last_login).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' }) : t(lang, 'superadmin.never')}</span> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: a => {
      const self = a.id === user.id, lastActive = a.is_active && activeCount <= 1;
      return <Menu label={t(lang, 'superadmin.actionsFor') + a.name} items={[
        { label: t(lang, 'superadmin.edit'), icon: Pencil, onSelect: () => setEditing({ kind: 'edit', account: a }) },
        { label: t(lang, 'superadmin.resetPassword'), icon: KeyRound, onSelect: () => setEditing({ kind: 'password', account: a }) },
        // Never lock yourself (or the platform) out: no deactivate/delete on your own or the last active account.
        ...(self || lastActive ? [] : [
          { label: a.is_active ? t(lang, 'superadmin.deactivate') : t(lang, 'superadmin.activate'), icon: Power, danger: a.is_active, separatorBefore: true,
            onSelect: () => { if (!a.is_active || window.confirm(t(lang, 'superadmin.deactivateSAccount', { name: a.name })))
              void run(async () => { await managementApi.patch('/superadmin/users/' + a.id, { is_active: !a.is_active }); }, a.is_active ? t(lang, 'superadmin.accountDeactivated') : t(lang, 'superadmin.accountActivated'), a.name); } },
          { label: t(lang, 'superadmin.delete'), icon: Trash2, danger: true, onSelect: () => { if (window.confirm(t(lang, 'superadmin.deleteSSuperadminAccount', { name: a.name })))
            void run(async () => { await managementApi.remove('/superadmin/superadmins/' + a.id); }, t(lang, 'superadmin.accountDeleted'), a.name); } },
        ]),
      ]} />;
    } },
  ];
  const page = useReveal<HTMLDivElement>([resource.data]);

  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'superadmin.platformOperators')} title={t(lang, 'superadmin.superadminAccounts')}
      description={t(lang, 'superadmin.manageThePlatformSGlobalAdministrators')}
      actions={<Button variant="primary" icon={Plus} onClick={() => setEditing({ kind: 'create' })}>{t(lang, 'superadmin.createAccount')}</Button>} />
    {resource.error != null ? <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'superadmin.retry')}</Button></ErrorNotice>
      : <Card padding="none"><DataTable columns={columns} rows={accounts} rowKey={a => a.id} loading={resource.loading && !resource.data} skeletonRows={3} label={t(lang, 'superadmin.superadminAccounts')}
          empty={<EmptyState icon={ShieldCheck} title={t(lang, 'superadmin.noAccounts')} description={t(lang, 'superadmin.createAnOperatorAccount')} />} /></Card>}
    {editing?.kind === 'create' && <OperatorDialog lang={lang} onSessionExpired={onSessionExpired} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); resource.reload(); }} />}
    {editing?.kind === 'edit' && <OperatorDialog lang={lang} onSessionExpired={onSessionExpired} account={editing.account} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); resource.reload(); }} />}
    {editing?.kind === 'password' && <ResetPasswordDialog lang={lang} name={editing.account.name} busy={action.busy} onClose={() => setEditing(null)}
      onSave={value => void run(async () => { await managementApi.patch('/superadmin/users/' + editing.account.id, { password: value }); setEditing(null); }, t(lang, 'superadmin.passwordReset'), editing.account.name)} />}
  </div>;
}

function OperatorDialog({ lang, onSessionExpired, account, onClose, onSaved }: { lang: Lang; onSessionExpired: () => void; account?: ManagedUser; onClose: () => void; onSaved: () => void }) {
  const action = useAction(onSessionExpired), formId = useId();
  const [draft, setDraft] = useState({ name: account?.name || '', email: account?.email || '', password: '' });
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email);
  const valid = !!draft.name.trim() && emailOk && (account ? true : draft.password.length >= 12);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (await action.run(async () => {
      if (account) await managementApi.patch('/superadmin/users/' + account.id, { name: draft.name.trim(), email: draft.email.trim() });
      else await managementApi.post('/superadmin/superadmins', { name: draft.name.trim(), email: draft.email.trim(), password: draft.password });
    })) { toast.success(account ? t(lang, 'superadmin.accountUpdated') : t(lang, 'superadmin.accountCreated'), draft.name); onSaved(); }
  }
  return <Modal title={account ? t(lang, 'superadmin.editAccount') : t(lang, 'superadmin.createASuperadminAccount')}
    subtitle={t(lang, 'superadmin.fullAccessToEveryOrganization')} icon={account ? <UserAvatar name={account.name} seed={account.id} size="lg" /> : <UserRoundPlus size={20} />}
    onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'superadmin.cancel')}</Button><Button type="submit" form={formId} variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{account ? t(lang, 'superadmin.save') : t(lang, 'superadmin.createAccount2')}</Button></>}>
    <form id={formId} className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <div className="ui-cols-2">
        <Field label={t(lang, 'superadmin.fullName')}><Input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
        <Field label={t(lang, 'generic.email')} error={draft.email && !emailOk ? t(lang, 'superadmin.invalidEmailAddress') : undefined}><Input type="email" required value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })} /></Field>
      </div>
      {!account && <>
        <Field label={t(lang, 'superadmin.password')}><PasswordInput required autoComplete="new-password" value={draft.password} onChange={e => setDraft({ ...draft, password: e.target.value })}
          showLabel={t(lang, 'superadmin.showPassword')} hideLabel={t(lang, 'superadmin.hidePassword')} /></Field>
        <PasswordStrength value={draft.password} labels={[t(lang, 'superadmin.weak'), t(lang, 'superadmin.fair'), t(lang, 'superadmin.good'), t(lang, 'superadmin.strong')]}
          rules={[{ label: t(lang, 'superadmin.atLeast12Characters'), met: draft.password.length >= 12 }]} />
      </>}
    </form>
  </Modal>;
}
