import { ChevronDown, LogOut, SlidersHorizontal, UserRound } from 'lucide-react';
import type { Lang } from '../../types';
import { Menu } from '../ui';
import { UserAvatar } from './index';
import { t } from '../../i18n';


/** Avatar + name trigger opening the account menu (profile, preferences, sign out). */
export function UserMenu({ name, email, seed, role, lang, onProfile, onPreferences, onLogout, logoutDisabled }: {
  name: string; email?: string; seed?: number; role?: string; lang: Lang;
  onProfile: () => void; onPreferences: () => void; onLogout: () => void; logoutDisabled?: boolean;
}) {
  return <Menu label={t(lang, 'shared.accountMenuFor') + name} triggerClassName="ui-user-menu"
    trigger={<><UserAvatar name={name} seed={seed} size="sm" /><span className="ui-user-menu-name">{name}</span><ChevronDown className="ui-user-menu-chevron" size={15} aria-hidden="true" /></>}
    header={<><strong>{name}</strong>{email && <small>{email}</small>}{role && <small>{role}</small>}</>}
    items={[
      { label: t(lang, 'shared.myProfile'), icon: UserRound, onSelect: onProfile },
      { label: t(lang, 'shared.preferences'), icon: SlidersHorizontal, onSelect: onPreferences },
      { label: t(lang, 'shared.signOut'), icon: LogOut, onSelect: onLogout, disabled: logoutDisabled, separatorBefore: true },
    ]} />;
}
