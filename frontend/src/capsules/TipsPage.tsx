import { ArrowRight, ExternalLink, Lightbulb } from 'lucide-react';
import type { Lang } from '../types';
import { managementApi } from '../management-api';
import { useLoader } from '../hooks/useManagement';
import { Badge, ButtonLink, Card, EmptyState, ErrorNotice, LoadingState, PageHeader } from '../components/ui';
import { SafeText } from '../SafeText';
import { KIND_TONE, type CapsuleKind } from './CapsulesPage';
import { t } from '../i18n';
import { SLOGAN } from '../brand';
import './capsules.css';

interface Item { id: number; kind: CapsuleKind; title: string; body: string; reflex: string | null; course_id: number | null; link_url: string | null; sent_at: string; minutes: number; image?: string | null }

/** "Le saviez-vous ?": every awareness capsule the learner's organization sent them, newest first. */
export function TipsPage({ lang, onSessionExpired }: { lang: Lang; onSessionExpired: () => void }) {
  const feed = useLoader<{ capsules: Item[] }>(signal => managementApi.get('/capsules', signal), 'capsules', onSessionExpired);
  const date = (value: string) => new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(new Date(value.endsWith('Z') ? value : value + 'Z'));
  const items = feed.data?.capsules || [];
  return <div className="ds-page">
    <PageHeader eyebrow={SLOGAN} title={t(lang, 'capsules.feedTitle')} description={t(lang, 'capsules.feedDescription')} />
    {feed.error != null ? <ErrorNotice error={feed.error} lang={lang} />
      : feed.loading && !feed.data ? <LoadingState label={t(lang, 'capsules.loading')} />
      : items.length ? <div className="cp-feed">{items.map(item => <Card key={item.id} padding="lg" className="cp-tip">
          {item.image && <img className="cp-illustration" src={item.image} alt="" loading="lazy" />}
          <div className="cp-card-head">
            <Badge tone={KIND_TONE[item.kind]}>{t(lang, `capsules.kind.${item.kind}`)}</Badge>
            <span className="cp-minutes">{date(item.sent_at)} · {t(lang, 'capsules.minutes', { count: item.minutes })}</span>
          </div>
          <h2>{item.title}</h2>
          <SafeText text={item.body} className="cp-tip-body" />
          {item.reflex && <div className="cp-reflex"><strong>{t(lang, 'capsules.reflex')}</strong><SafeText text={item.reflex} className="cp-reflex-text" /></div>}
          {item.course_id ? <div><ButtonLink size="sm" iconRight={ArrowRight} href={'#/courses/' + item.course_id}>{t(lang, 'capsules.reviewCourse')}</ButtonLink></div>
            : item.link_url ? <div><ButtonLink size="sm" variant="ghost" iconRight={ExternalLink} href={item.link_url} target="_blank" rel="noopener noreferrer">{t(lang, 'capsules.learnMore')}</ButtonLink></div> : null}
        </Card>)}</div>
      : <Card padding="none"><EmptyState icon={Lightbulb} title={t(lang, 'capsules.feedEmpty')} description={t(lang, 'capsules.feedEmptyHint')} /></Card>}
  </div>;
}
