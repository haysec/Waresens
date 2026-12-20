import type { ReactNode } from 'react';
import { Users } from 'lucide-react';
import type { Lang } from '../../types';
import type { TeamMetrics } from '../../management-types';
import { ProgressBar } from '../ui';
import { LevelBadge } from './index';
import { t } from '../../i18n';

// Same thresholds as the admin overview: under them a figure turns amber.
const LOW_COMPLETION = 50, LOW_SCORE = 60;
const pct = (value: number | null | undefined) => value == null ? '—' : Math.round(value) + '%';

/** One team: name and level, member count, completion and score bars, overdue count, and an optional action
 *  (e.g. "Voir les collaborateurs"). Used by the admin overview and the manager dashboard. */
export function TeamProgressRow({ team, lang, action }: { team: TeamMetrics; lang: Lang; action?: ReactNode }) {
  const completion = team.completion_rate || 0, members = team.members_count || 0, name = team.name || team.team_name || '';
  return <li className="ui-team">
    <div className="ui-team-head">
      <div className="ui-team-name"><strong>{name}</strong><LevelBadge level={team.level} lang={lang} /></div>
      <span className="ui-team-members"><Users size={13} strokeWidth={1.9} />{t(lang, 'adminOverview.memberCount', { count: members })}</span>
    </div>
    {members ? <div className="ui-team-metrics">
      <div className="ui-team-metric"><span>{t(lang, 'adminOverview.completion')}</span><b>{pct(completion)}</b>
        <ProgressBar size="md" animate value={completion} tone={completion >= 80 ? 'success' : completion < LOW_COMPLETION ? 'warning' : 'primary'} label={name + ' — ' + t(lang, 'adminOverview.completion2')} /></div>
      <div className="ui-team-metric"><span>{t(lang, 'generic.score')}</span><b>{pct(team.average_score)}</b>
        <ProgressBar size="md" animate value={team.average_score ?? null} tone={(team.average_score ?? 100) < LOW_SCORE ? 'warning' : 'primary'} label={name + ' — score'} /></div>
      <div className="ui-team-metric is-compact"><span>{t(lang, 'adminOverview.overdue')}</span><b className={team.overdue_count ? 'is-critical' : ''}>{team.overdue_count || 0}</b></div>
    </div> : <p className="ui-hint">{t(lang, 'adminOverview.noMemberAssignedYet')}</p>}
    {action && <div className="ui-team-action">{action}</div>}
  </li>;
}
