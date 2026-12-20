/** Waresens domain components built on the UI library (users, teams, training levels). */
import { Eye } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Lang } from '../../types';
import { Badge, StatusBadge, cx, type Tone } from '../ui';
import { levelName, roleName } from './labels';
import { t } from '../../i18n';
export { LEVELS, ROLES, levelName, roleName } from './labels';
export { courseTheme } from './courseTheme';
export { ShieldIllustration } from './ShieldIllustration';
export { LearnerHero } from './LearnerHero';
export { CourseCard, type CourseCardData } from './CourseCard';
export { CertificateCard } from './CertificateCard';
export { AchievementBadge } from './AchievementBadge';
export { NotificationRow } from './NotificationRow';
export { LanguageSwitcher, ThemeToggle } from './Preferences';
export { UserMenu } from './UserMenu';
export { LearningProgressCard, ModuleStepItem, type StepKind, type StepState } from './LearningProgress';
export { CourseHeroHeader } from './CourseHeroHeader';
export { SimulationInsights } from './SimulationInsights';
export { ExamInsights } from './ExamInsights';
export { TeamProgressRow } from './TeamProgressRow';
export { ScoreTrend } from './ScoreTrend';
export { MemberRow, memberStatus } from './MemberRow';

const LEVEL_TONES: Record<number, Tone> = { 1: 'slate', 2: 'indigo', 3: 'violet' };
/** Training level of a course or a team: Essentiel (slate), Renforcé (indigo), Avancé (violet). */
export function LevelBadge({ level, lang }: { level?: number | null; lang: Lang }) {
  return level ? <Badge tone={LEVEL_TONES[level] || 'neutral'} className="ui-level-badge">{levelName(level, lang)}</Badge> : null;
}
/** Kept for readability where the level belongs to a course. */
export const CourseLevelBadge = LevelBadge;

const ROLE_TONES: Record<string, Tone> = { admin: 'indigo', superadmin: 'indigo', manager: 'primary', user: 'slate' };
export function RoleBadge({ role, lang }: { role: string; lang: Lang }) {
  return <Badge tone={ROLE_TONES[role] || 'slate'}>{roleName(role, lang)}</Badge>;
}

/** Account state: green only for an active account. */
export function AccountStatusBadge({ active, lang }: { active: boolean; lang: Lang }) {
  return <StatusBadge tone={active ? 'success' : 'neutral'}>{active ? (t(lang, 'shared.active')) : (t(lang, 'shared.inactive'))}</StatusBadge>;
}

/** Team chip; `supervised` marks a team the person oversees without being a member. */
export function TeamBadge({ name, supervised, title }: { name: string; supervised?: boolean; title?: string }) {
  return <Badge variant="chip" dashed={supervised} icon={supervised ? Eye : undefined} title={title}>{name}</Badge>;
}

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || '?';
const AVATAR_TONES = ['primary', 'indigo', 'cyan', 'violet', 'slate'] as const;
/** Initials avatar; the color is stable per `seed` (usually the user id). */
export function UserAvatar({ name, seed = 0, size = 'md', muted }: { name: string; seed?: number; size?: 'sm' | 'md' | 'lg' | 'xl'; muted?: boolean }) {
  return <span className={cx('ui-avatar', 'ui-avatar-' + size, 'ui-tone-' + AVATAR_TONES[Math.abs(seed) % AVATAR_TONES.length], muted && 'is-muted')} aria-hidden="true">{initials(name)}</span>;
}

/** Compact list of people (avatar + name), e.g. a team's managers. Shows `empty` and an optional
 * `action` when the list is empty. */
export function PeopleList({ people, empty, action }: { people: { id: number; name: string }[]; empty: ReactNode; action?: ReactNode }) {
  if (!people.length) return <div className="ui-people-empty"><span>{empty}</span>{action}</div>;
  return <ul className="ui-people">{people.map(person => <li key={person.id}><UserAvatar name={person.name} seed={person.id} size="sm" /><span>{person.name}</span></li>)}</ul>;
}
