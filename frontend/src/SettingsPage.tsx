import { useEffect, useMemo, useState } from 'react';
import { Building2, Check, Copy, Eye, GraduationCap, Inbox, Link2, Mail, MailCheck, Pencil, RefreshCw, RotateCcw, Send, Settings2 } from 'lucide-react';
import type { Lang } from './types';
import type { GlobalSettings, ManagedUser } from './management-types';
import { managementApi } from './management-api';
import { useAction, useResource } from './hooks/useManagement';
import { useReveal } from './animations';
import {
  Badge, Button, Card, CardFooter, CardHeader, DataTable, EmptyState, ErrorNotice, Field, FormSection, ImageUploadField, Input, LoadingState,
  Menu, Modal, PageHeader, Pagination, Select, StatusBadge, TextArea, useErrorToast, useToast, type Column, type Tone,
} from './components/ui';
import { UserAvatar } from './components/shared';
import { parseServerDate } from './components/shared/audit';
import { OutboxPanel } from './OutboxPanel';
import { IntegrationsCard } from './superadmin';
import { SsoSettingsCard } from './sso/SsoSettingsCard';
import './settings.css';
import { t, tOr } from './i18n';
import { UI_LANGUAGES } from './languages';

type Props = { lang: Lang; onSessionExpired: () => void };
type Toasts = ReturnType<typeof useToast>;
const EDITABLE = ['company_name', 'logo_url', 'logo_url_dark', 'default_lang', 'min_pass_score', 'session_duration'] as const;
const editable = (config: GlobalSettings) => Object.fromEntries(EDITABLE.map(key => [key, config[key]]));

export function SettingsPage({ lang, onSessionExpired }: Props) {
  const toasts = useToast();
  const page = useReveal<HTMLDivElement>([]);
  return <div className="ds-page" ref={page}>
    <PageHeader eyebrow={t(lang, 'eyebrow.platformSettings')} title={t(lang, 'settings.settings')}
      description={t(lang, 'settings.customizeThePlatformAndCompletionRules')} />
    <ConfigurationCards lang={lang} onSessionExpired={onSessionExpired} toasts={toasts} />
    <SsoSettingsCard lang={lang} onSessionExpired={onSessionExpired} />
    <IntegrationsCard lang={lang} onSessionExpired={onSessionExpired} />
    <EmailTemplatesCard lang={lang} onSessionExpired={onSessionExpired} toasts={toasts} />
    <OutboxPanel scope="organization" lang={lang} onSessionExpired={onSessionExpired} />
  </div>;
}

/** Sections 1 and 2: one form, saved together (same API call as before). */
function ConfigurationCards({ lang, onSessionExpired, toasts }: Props & { toasts: Toasts }) {
  const resource = useResource<{ config: GlobalSettings }>('/admin/config', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [draft, setDraft] = useState<GlobalSettings | null>(null);
  useEffect(() => { if (resource.data) setDraft(resource.data.config); }, [resource.data]);
  const dirty = !!draft && !!resource.data && JSON.stringify(editable(draft)) !== JSON.stringify(editable(resource.data.config));
  const set = (patch: Partial<GlobalSettings>) => setDraft(current => current && { ...current, ...patch });
  const upload = async (file: File) => {
    let url: string | null = null;
    await action.run(async () => { url = (await managementApi.upload(file)).url; });
    return url;
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (await action.run(async () => { await managementApi.patch('/admin/config', editable(draft)); resource.reload(); }))
      toasts.success(t(lang, 'settings.settingsSaved'), t(lang, 'settings.changesNowApplyToYourOrganization'));
  }

  if (resource.loading && !draft) return <Card><LoadingState label={t(lang, 'settings.loading')} /></Card>;
  if (resource.error != null) return <ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'settings.retry')}</Button></ErrorNotice>;
  if (!draft) return null;
  const imageLabels = { upload: t(lang, 'settings.upload'), replace: t(lang, 'settings.replace'), remove: t(lang, 'settings.remove'),
    useUrl: t(lang, 'settings.useAUrl'), url: t(lang, 'settings.logoUrl'), empty: t(lang, 'settings.noLogo'), uploading: t(lang, 'settings.uploading') };

  return <form onSubmit={save} className="settings-form">
    <Card data-reveal aria-labelledby="settings-identity">
      <CardHeader id="settings-identity" icon={Building2} title={t(lang, 'settings.organizationIdentity')}
        description={t(lang, 'settings.nameAndLogosShownInThe')} />
      <div className="settings-identity">
        <Field label={t(lang, 'settings.name')} hint={t(lang, 'settings.shownInTheSidebarAndEmails')}>
          <Input required value={draft.company_name} onChange={e => set({ company_name: e.target.value })} /></Field>
        <div className="ui-cols-2">
          <ImageUploadField label={t(lang, 'settings.lightLogo')} hint={t(lang, 'settings.onLightBackgroundsLightTheme')}
            value={draft.logo_url} onChange={url => set({ logo_url: url })} onUpload={upload} disabled={action.busy} labels={imageLabels} />
          <ImageUploadField label={t(lang, 'settings.darkLogo')} background="dark" hint={t(lang, 'settings.onDarkBackgroundsOptionalTheLight')}
            value={draft.logo_url_dark} onChange={url => set({ logo_url_dark: url })} onUpload={upload} disabled={action.busy} labels={imageLabels} />
        </div>
      </div>
    </Card>

    <Card data-reveal aria-labelledby="settings-rules">
      <CardHeader id="settings-rules" icon={GraduationCap} title={t(lang, 'settings.trainingRules')}
        description={t(lang, 'settings.defaultsAppliedToLearnersAndAssessments')} />
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <div className="ui-cols-3 settings-rules">
        <Field label={t(lang, 'settings.defaultLanguage')} hint={t(lang, 'settings.forNewAccounts')}>
          <Select value={draft.default_lang} onChange={e => set({ default_lang: e.target.value as Lang })} options={UI_LANGUAGES.map(l => ({ value: l.code, label: l.label }))} /></Field>
        <Field label={t(lang, 'settings.passingScore')} hint={t(lang, 'settings.between0And100')}>
          <Input required type="number" min={0} max={100} value={draft.min_pass_score} onChange={e => set({ min_pass_score: Number(e.target.value) })} /></Field>
        <Field label={t(lang, 'settings.sessionDurationHours')} hint={t(lang, 'settings.beforeSigningInAgain')}>
          <Input required type="number" min={1} max={720} value={draft.session_duration} onChange={e => set({ session_duration: Number(e.target.value) })} /></Field>
      </div>
      <CardFooter status={dirty ? t(lang, 'settings.unsavedChanges') : t(lang, 'settings.everythingIsSaved')}>
        <Button icon={RotateCcw} disabled={!dirty || action.busy} onClick={() => resource.data && setDraft(resource.data.config)}>{t(lang, 'settings.discardChanges')}</Button>
        <Button type="submit" variant="primary" icon={Check} loading={action.busy} disabled={!dirty}>{t(lang, 'settings.saveSettings')}</Button>
      </CardFooter>
    </Card>
  </form>;
}

interface EmailTemplate { type: string; subject_fr: string; subject_en: string; body_fr: string; body_en: string }
/** The template types the server knows; without a saved template it sends its built-in message. */
const TEMPLATE_TYPES = ['invitation', 'password_reset', 'reminder_7d', 'reminder_1d', 'reminder_overdue', 'manager_nudge', 'certificate'];
// Email templates are stored in French and English until they move to the translation table.
const templateSubject = (template: { subject_fr: string; subject_en?: string | null }, lang: Lang) => (lang === 'en' && template.subject_en) || template.subject_fr; // i18n-ignore: bilingual data
const templateName = (type: string, lang: Lang) => tOr(lang, `settings.templateType.${type}`, type);
const NEEDS_LINK = ['invitation', 'password_reset'];

function EmailTemplatesCard({ lang, onSessionExpired, toasts }: Props & { toasts: Toasts }) {
  const resource = useResource<{ templates: EmailTemplate[] }>('/admin/email-templates', onSessionExpired);
  const [draft, setDraft] = useState<EmailTemplate | null>(null);
  const saved = resource.data?.templates || [];
  const rows = useMemo(() => {
    const types = [...TEMPLATE_TYPES, ...saved.map(row => row.type).filter(type => !TEMPLATE_TYPES.includes(type))];
    return types.map(type => ({ type, template: saved.find(t => t.type === type) || null }));
  }, [saved]);
  type Row = (typeof rows)[number];
  const columns: Column<Row>[] = [
    { id: 'type', header: t(lang, 'settings.template'), mobile: 'primary', cell: row => <span className="settings-template">
      <strong>{templateName(row.type, lang)}</strong><small>{row.template ? templateSubject(row.template, lang) : t(lang, 'settings.builtInWaresensMessage')}</small></span> },
    { id: 'lang', header: t(lang, 'settings.languages'), cell: row => row.template
      ? <span className="ui-chips"><Badge variant="chip">FR</Badge>{row.template.subject_en && <Badge variant="chip">EN</Badge>}</span> : <span className="ui-muted">FR · EN</span> /* i18n-ignore: template languages */ },
    { id: 'status', header: t(lang, 'settings.status'), cell: row => row.template
      ? <StatusBadge tone="primary">{t(lang, 'settings.customized')}</StatusBadge> : <StatusBadge tone="neutral">{t(lang, 'settings.default')}</StatusBadge> },
    { id: 'actions', header: t(lang, 'generic.actions'), srOnlyHeader: true, mobile: 'actions', className: 'ui-cell-actions', cell: row =>
      <Button size="sm" icon={Pencil} onClick={() => setDraft(row.template ? { ...row.template } : { type: row.type, subject_fr: '', subject_en: '', body_fr: NEEDS_LINK.includes(row.type) ? '{{login_url}}' : '', body_en: '' })}
        aria-label={t(lang, 'settings.edit') + templateName(row.type, lang)}>{row.template ? t(lang, 'settings.edit2') : t(lang, 'settings.customize')}</Button> },
  ];
  return <Card padding="none" data-reveal aria-labelledby="settings-templates" className="settings-table-card">
    <div className="ui-table-card-head"><CardHeader id="settings-templates" icon={Mail} title={t(lang, 'settings.emailTemplates')}
      description={t(lang, 'settings.customizeTheMessagesSentInFrench')} /></div>
    {resource.error != null ? <div className="ui-table-card-pad"><ErrorNotice error={resource.error} lang={lang}><Button size="sm" onClick={resource.reload}>{t(lang, 'settings.retry')}</Button></ErrorNotice></div>
      : <DataTable columns={columns} rows={rows} rowKey={row => row.type} loading={resource.loading && !resource.data} skeletonRows={4} label={t(lang, 'settings.emailTemplates')}
          empty={<EmptyState icon={Mail} title={t(lang, 'settings.noTemplates')} description={t(lang, 'settings.waresensBuiltInMessagesAreUsed')} />} />}
    {draft && <TemplateDialog lang={lang} draft={draft} onChange={setDraft} onSessionExpired={onSessionExpired} onClose={() => setDraft(null)}
      onSaved={() => { setDraft(null); resource.reload(); toasts.success(t(lang, 'settings.templateSaved'), templateName(draft.type, lang)); }} />}
  </Card>;
}

function TemplateDialog({ lang, draft, onChange, onSessionExpired, onClose, onSaved }: {
  lang: Lang; draft: EmailTemplate; onChange: (draft: EmailTemplate) => void; onSessionExpired: () => void; onClose: () => void; onSaved: () => void;
}) {
  const action = useAction(onSessionExpired);
  const needsLink = NEEDS_LINK.includes(draft.type);
  const missingLink = needsLink && (!draft.body_fr.includes('{{login_url}}') || (!!draft.body_en && !draft.body_en.includes('{{login_url}}')));
  const valid = !!draft.subject_fr.trim() && !!draft.body_fr.trim() && !missingLink;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (await action.run(async () => { await managementApi.put('/admin/email-templates/' + encodeURIComponent(draft.type), { subject_fr: draft.subject_fr, subject_en: draft.subject_en, body_fr: draft.body_fr, body_en: draft.body_en }); }))
      onSaved();
  }
  const set = (patch: Partial<EmailTemplate>) => onChange({ ...draft, ...patch });
  return <Modal size="lg" title={templateName(draft.type, lang)} subtitle={t(lang, 'settings.emailTemplate')} icon={<Mail size={20} />} onClose={onClose} busy={action.busy}
    footer={<><Button onClick={onClose} disabled={action.busy}>{t(lang, 'settings.cancel')}</Button>
      <Button type="submit" form="template-form" variant="primary" icon={Check} loading={action.busy} disabled={!valid}>{t(lang, 'settings.saveTemplate')}</Button></>}>
    <form id="template-form" className="ui-form" onSubmit={save} noValidate>
      {action.error != null && <ErrorNotice error={action.error} lang={lang} detail />}
      <p className="ui-hint">{t(lang, 'settings.availablePlaceholders')} <code className="settings-placeholders">{'{{user_name}} · {{email}} · {{course_title}} · {{deadline}} · {{score}} · {{login_url}}'}</code></p>
      <FormSection title="Français">
        <Field label={t(lang, 'settings.subject')}><Input required maxLength={255} value={draft.subject_fr} onChange={e => set({ subject_fr: e.target.value })} /></Field>
        <Field label={t(lang, 'settings.messagePlainText')} error={needsLink && !draft.body_fr.includes('{{login_url}}') ? t(lang, 'settings.mustContainToGiveAccountAccess') : undefined}>
          <TextArea required rows={8} value={draft.body_fr} onChange={e => set({ body_fr: e.target.value })} /></Field>
      </FormSection>
      <FormSection title="English">
        <Field label={t(lang, 'settings.subject')} optional={t(lang, 'settings.optional')}><Input maxLength={255} value={draft.subject_en} onChange={e => set({ subject_en: e.target.value })} /></Field>
        <Field label={t(lang, 'settings.messagePlainText')} optional={t(lang, 'settings.optional')}
          error={needsLink && !!draft.body_en && !draft.body_en.includes('{{login_url}}') ? t(lang, 'settings.mustContain') : undefined}>
          <TextArea rows={8} value={draft.body_en} onChange={e => set({ body_en: e.target.value })} /></Field>
      </FormSection>
      {needsLink && <p className="ui-hint">{t(lang, 'settings.becomesThePersonalLinkValidFor')}</p>}
    </form>
  </Modal>;
}

