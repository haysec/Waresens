import type { Lang } from '../types';
import { PageHeader } from '../components/ui';
import { LogsPage } from '../LogsPage';
import { OutboxPanel } from '../OutboxPanel';
import { t } from '../i18n';
export { SuperadminOverview } from './Overview';
export { OrganizationsPage } from './Organizations';
export { IntegrationsCard, StudioPage } from './Studio';
export { QuestionBankPage } from './QuestionBank';
export { OperatorsPage } from './Operators';


/** Global activity log: the Admin activity log, platform scope. */
export function GlobalLogsPage({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  return <LogsPage lang={lang} onSessionExpired={onSessionExpired} scope="platform" />;
}

/** Global delivery queue: the Settings delivery queue, platform scope. */
export function GlobalOutboxPage({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  return <div className="ds-page">
    <PageHeader eyebrow={t(lang, 'superadmin.platformEmail')} title={t(lang, 'superadmin.globalDeliveryQueue')}
      description={t(lang, 'superadmin.messagesPreparedAcrossEveryOrganization')} />
    <OutboxPanel scope="platform" lang={lang} onSessionExpired={onSessionExpired} />
  </div>;
}
