import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import type { Lang } from '../types';
import { managementApi } from '../management-api';
import { useAction, useResource } from '../hooks/useManagement';
import { Button, ButtonLink, Card, CardHeader, Field, Input, LoadingState, Switch, toast, useErrorToast } from '../components/ui';
import { t } from '../i18n';

interface Settings { microsoft_enabled: boolean; google_enabled: boolean; microsoft_tenant_id: string | null; allowed_domains: string[]; enforce_sso: boolean }
interface Detail { settings: Settings; available: { microsoft: boolean; google: boolean }; redirect_uris: Record<string, string>; microsoft_consent_url: string | null }

/** An organisation admin's single sign-on settings (the platform owns the Microsoft and Google apps). */
export function SsoSettingsCard({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  const resource = useResource<Detail>('/admin/sso', onSessionExpired);
  const action = useAction(onSessionExpired);
  const [draft, setDraft] = useState<Settings | null>(null), [domains, setDomains] = useState('');
  useEffect(() => { if (resource.data) { setDraft(resource.data.settings); setDomains(resource.data.settings.allowed_domains.join(', ')); } }, [resource.data]);
  useErrorToast(action.error, lang);
  const available = resource.data?.available;
  async function save() {
    if (!draft) return;
    const body = { ...draft, microsoft_tenant_id: draft.microsoft_tenant_id?.trim() || null,
      allowed_domains: domains.split(/[,\s]+/).map(domain => domain.trim()).filter(Boolean) };
    if (await action.run(async () => { await managementApi.put('/admin/sso', body); resource.reload(); })) toast.success(t(lang, 'sso.saved'));
  }
  return <Card aria-labelledby="sso-settings">
    <CardHeader id="sso-settings" icon={KeyRound} title={t(lang, 'sso.title')} description={t(lang, 'sso.description')} />
    {!draft || !available ? <LoadingState label={t(lang, 'sso.loading')} /> : <div className="ui-form">
      <Switch checked={draft.microsoft_enabled} disabled={!available.microsoft} onChange={microsoft_enabled => setDraft({ ...draft, microsoft_enabled })}
        label={t(lang, 'sso.microsoft')} description={available.microsoft ? t(lang, 'sso.microsoftHint') : t(lang, 'sso.notConfigured')} />
      {draft.microsoft_enabled && <>
        <Field label={t(lang, 'sso.tenant')} optional={t(lang, 'sso.optional')} hint={t(lang, 'sso.tenantHint')}>
          <Input value={draft.microsoft_tenant_id || ''} placeholder="00000000-0000-0000-0000-000000000000"
            onChange={e => setDraft({ ...draft, microsoft_tenant_id: e.target.value })} /></Field>
        {resource.data?.microsoft_consent_url && <p className="ui-hint">{t(lang, 'sso.consentHint')}{' '}
          <ButtonLink size="sm" variant="ghost" iconRight={ExternalLink} href={resource.data.microsoft_consent_url} target="_blank" rel="noopener noreferrer">{t(lang, 'sso.consent')}</ButtonLink></p>}
      </>}
      <Switch checked={draft.google_enabled} disabled={!available.google} onChange={google_enabled => setDraft({ ...draft, google_enabled })}
        label={t(lang, 'sso.google')} description={available.google ? t(lang, 'sso.googleHint') : t(lang, 'sso.notConfigured')} />
      <Field label={t(lang, 'sso.domains')} optional={t(lang, 'sso.optional')} hint={t(lang, 'sso.domainsHint')}>
        <Input value={domains} placeholder={t(lang, 'sso.domainsPlaceholder')} onChange={e => setDomains(e.target.value)} /></Field>
      <Switch checked={draft.enforce_sso} disabled={!draft.microsoft_enabled && !draft.google_enabled} onChange={enforce_sso => setDraft({ ...draft, enforce_sso })}
        label={t(lang, 'sso.enforce')} description={t(lang, 'sso.enforceHint')} />
      <div><Button variant="primary" loading={action.busy} onClick={() => void save()}>{t(lang, 'sso.save')}</Button></div>
    </div>}
  </Card>;
}
