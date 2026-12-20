import type { Lang } from '../../types';
import { t, tOr } from '../../i18n';

/** The three cumulative training levels (course level and team level). */
export const LEVELS = [1, 2, 3] as const;
export function levelName(level: number, lang: Lang) {
  return tOr(lang, `levels.${level}`, String(level));
}

export const ROLES = ['user', 'manager', 'admin'] as const;
export function roleName(role: string, lang: Lang) {
  return role === 'superadmin' ? t(lang, 'shared.superadmin') : role === 'admin' ? t(lang, 'shared.administrator')
    : role === 'manager' ? 'Manager' : t(lang, 'shared.learner');
}
