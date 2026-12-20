import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Lang } from '../../types';
import type { TeamMember } from '../../management-types';
import { ProgressBar, StatusBadge, cx, type Tone } from '../ui';
import { LevelBadge, UserAvatar } from './index';
import { t } from '../../i18n';

const STATUS: Record<string, { tone: Tone; key: 'management.overdue2' | 'management.completed' | 'management.inProgress' | 'management.notStarted' }> = {
  late: { tone: 'warning', key: 'management.overdue2' }, completed: { tone: 'success', key: 'management.completed' },
  in_progress: { tone: 'primary', key: 'management.inProgress' }, not_started: { tone: 'neutral', key: 'management.notStarted' },
};
export const memberStatus = (status: string) => STATUS[status] || STATUS.not_started;

/** A collaborator, read left to right: identity (avatar, name, team, level, email), progress with the course
 *  count, status, then the toggle that opens `children` (the detail). */
export function MemberRow({ member, lang, open, onToggle, children }: {
  member: TeamMember; lang: Lang; open: boolean; onToggle: () => void; children?: ReactNode;
}) {
  const status = memberStatus(member.status), pct = Math.round(member.completion_pct || 0);
  return <li className={cx('ui-member', open && 'is-open')}>
    <button type="button" className="ui-member-row" aria-expanded={open} aria-label={t(lang, 'management.detailsFor') + member.name} onClick={onToggle}>
      <UserAvatar name={member.name} seed={member.id} />
      <span className="ui-member-identity">
        <strong>{member.name}</strong>
        <span className="ui-member-team">{member.team_name}<LevelBadge level={member.team_level} lang={lang} /></span>
        <small>{member.email}</small>
      </span>
      <span className="ui-member-progress">
        <span><small>{member.completed_count}/{member.assigned_count} {t(lang, 'management.courses')}</small><b>{pct}%</b></span>
        <ProgressBar size="md" animate value={pct} tone={pct >= 100 ? 'success' : 'primary'} label={member.name} />
      </span>
      <span className="ui-member-status"><StatusBadge tone={status.tone}>{t(lang, status.key)}</StatusBadge></span>
      <ChevronRight className="ui-member-chevron" size={18} aria-hidden="true" />
    </button>
    {open && children && <div className="ui-member-detail">{children}</div>}
  </li>;
}
