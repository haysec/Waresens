import { Award, Download, ExternalLink } from 'lucide-react';
import type { Lang } from '../../types';
import { ButtonLink, IconTile } from '../ui';
import { t } from '../../i18n';

/** Earned certificate: course, completion date, optional score, view + download actions. */
export function CertificateCard({ title, completedAt, score, url, lang }: { title: string; completedAt: string; score?: number | null; url: string; lang: Lang }) {
  return <article className="ui-card ui-card-interactive ui-certificate" data-reveal aria-label={title}>
    <div className="ui-certificate-head"><IconTile icon={Award} tone="success" />
      <div><h3>{title}</h3><p>{t(lang, 'shared.completedOn')}{completedAt}{score != null && <> · {t(lang, 'shared.averageScore')}<b>{Math.round(score)}%</b></>}</p></div></div>
    <div className="ui-certificate-actions">
      <ButtonLink size="sm" href={url} target="_blank" rel="noreferrer" icon={ExternalLink}>{t(lang, 'shared.viewCertificate')}</ButtonLink>
      <ButtonLink size="sm" variant="ghost" href={url} download icon={Download}>{t(lang, 'shared.download')}</ButtonLink>
    </div>
  </article>;
}
