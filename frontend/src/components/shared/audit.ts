import type { Lang } from '../../types';
import type { Tone } from '../ui';
import { t, tOr } from '../../i18n';

/** Human reading of the activity log. The backend codes (`admin.team.update`…) and stored data are
 * unchanged; this only maps them to labels, tones and one-line summaries for administrators. */


export type AuditKind = 'create' | 'update' | 'delete' | 'security' | 'publish' | 'import' | 'assign' | 'notify' | 'system';
const KIND_TONES: Record<AuditKind, Tone> = {
  create: 'success', update: 'primary', delete: 'danger', security: 'warning', publish: 'success',
  import: 'indigo', assign: 'primary', notify: 'cyan', system: 'slate',
};

/** Target types as stored in `target_type`. */
export const targetTypeName = (type: string | null | undefined, lang: Lang) => type ? tOr(lang, `audit.target.${type}`, type) : '';

/** Known actions: label + kind. Unknown/legacy codes fall back to `fallbackAction`. */
const ACTIONS: Record<string, AuditKind> = {
  'admin.user.create': 'create',
  'admin.user.update': 'update',
  'admin.users.import': 'import',
  'admin.team.create': 'create',
  'admin.team.update': 'update',
  'admin.team.delete': 'delete',
  'admin.course.create': 'create',
  'admin.course.update': 'update',
  'admin.course.delete': 'delete',
  'admin.course.publish': 'publish',
  'admin.course.archive': 'system',
  'admin.course.restore': 'update',
  'admin.course.import': 'import',
  'admin.module.create': 'create',
  'admin.module.update': 'update',
  'admin.module.delete': 'delete',
  'admin.module.reorder': 'update',
  'admin.question.create': 'create',
  'admin.question.update': 'update',
  'admin.question.delete': 'delete',
  'admin.questions.import': 'import',
  'admin.assignment.save': 'assign',
  'admin.assignment.update': 'update',
  'admin.assignment.delete': 'delete',
  'admin.exception.save': 'assign',
  'admin.exception.delete': 'delete',
  'admin.config.update': 'update',
  'admin.email_template.update': 'update',
  'admin.integration.save': 'update',
  'admin.integration.delete': 'delete',
  'admin.integration.course_draft': 'create',
  'admin.media.upload': 'create',
  'admin.outbox.dispatch': 'notify',
  'admin.translation.correct': 'update',
  'admin.translation.generate': 'create',
  'manager.course.assign': 'assign',
  'manager.course.unassign': 'delete',
  'manager.reminder': 'notify',
  'system.reminder': 'notify',
  'system.reminders.run': 'notify',
  'user.change_password': 'security',
  'user.reset_password': 'security',
  'user.update_profile': 'update',
  'superadmin.organization.create': 'create',
  'superadmin.organization.update': 'update',
  'superadmin.organization.delete': 'delete',
  'superadmin.organization.admin_create': 'create',
  'superadmin.user.update': 'update',
  'superadmin.user.delete': 'delete',
  'superadmin.superadmin.create': 'security',
  'superadmin.superadmin.delete': 'security',
};

const VERBS: Record<string, AuditKind> = {
  create: 'create', save: 'update', update: 'update',
  delete: 'delete', import: 'import', publish: 'publish',
};
/** Legacy or unknown codes: "admin.profile.create" → "Création · Profil de formation". */
function fallbackAction(code: string, lang: Lang): { label: string; kind: AuditKind } {
  const parts = code.split('.'), verb = parts[parts.length - 1], kind = VERBS[verb], object = parts.length > 2 ? parts[parts.length - 2] : '';
  if (!kind) return { label: code, kind: 'system' };
  return { label: tOr(lang, `audit.verb.${verb}`, verb) + (object ? ' · ' + targetTypeName(object, lang) : ''), kind };
}

export function auditAction(code: string, lang: Lang) {
  const known = ACTIONS[code];
  const { label, kind } = known ? { label: tOr(lang, `audit.action.${code.replaceAll('.', '_')}`, code), kind: known } : fallbackAction(code, lang);
  return { label, kind, tone: KIND_TONES[kind] };
}

/** Field names found in `details.fields`. */
export const fieldName = (field: string, lang: Lang) => tOr(lang, `audit.field.${field}`, field);

/** Label for the other detail keys shown in the event drawer. */
export const detailKeyName = (key: string, lang: Lang) => tOr(lang, `audit.detail.${key}`, key);

export type AuditDetails = Record<string, unknown> | null;
export function parseDetails(details: unknown): AuditDetails {
  if (details == null) return null;
  if (typeof details === 'object') return details as Record<string, unknown>;
  if (typeof details === 'string') { try { const value = JSON.parse(details); return value && typeof value === 'object' ? value : { value }; } catch { return { value: details }; } }
  return { value: details };
}

/** One-line summary. `target` is the resolved display name of the target (or null when unknown,
 * e.g. a deleted record); `course` resolves a `details.course_id`. */
export function auditSummary(code: string, target: string | null, details: AuditDetails, lang: Lang, course?: string | null): string {
  const q = (name: string | null) => name ? `“${name}”` : '';
  const fields = Array.isArray(details?.fields) ? (details!.fields as string[]) : [];
  const fieldList = fields.slice(0, 3).map(f => fieldName(f, lang).toLowerCase()).join(', ') + (fields.length > 3 ? '…' : '');
  const count = (key: string) => Number(details?.[key] ?? 0);
  switch (code) {
    case 'admin.user.create': case 'superadmin.organization.admin_create': return target ? t(lang, 'audit.accountCreated', { target }) : t(lang, 'audit.accountCreatedUnknown');
    case 'admin.user.update': case 'superadmin.user.update': {
      const who = target || t(lang, 'shared.theUser');
      if (fields.length === 1 && fields[0] === 'role') return t(lang, 'shared.sRoleChanged', { who });
      if (fields.length === 1 && fields[0] === 'team_id') return t(lang, 'shared.sTeamChanged', { who });
      if (fields.length === 1 && fields[0] === 'is_active') return t(lang, 'shared.sAccountStatusChanged', { who });
      return fields.length ? t(lang, 'shared.sAccountUpdated', { who, fieldList }) : t(lang, 'shared.sAccountUpdated2', { who });
    }
    case 'superadmin.user.delete': return target ? t(lang, 'audit.accountDeleted', { target }) : t(lang, 'audit.accountDeletedUnknown');
    case 'admin.users.import': return t(lang, 'shared.accountsImported', { value: count('created') });
    case 'admin.team.create': return t(lang, 'shared.teamCreated', { value: q(target) });
    case 'admin.team.update': return t(lang, 'shared.teamUpdated', { value: q(target) });
    case 'admin.team.delete': return target ? t(lang, 'audit.teamDeleted', { target: q(target) }) : t(lang, 'audit.teamDeletedUnknown');
    case 'admin.course.create': return t(lang, 'shared.courseCreated', { value: q(target) });
    case 'admin.course.update': return t(lang, 'shared.courseUpdated', { value: q(target) });
    case 'admin.course.delete': return target ? t(lang, 'audit.courseDeleted', { target: q(target) }) : t(lang, 'audit.courseDeletedUnknown');
    case 'admin.course.publish': return t(lang, 'shared.coursePublished', { value: q(target) });
    case 'admin.course.archive': return t(lang, 'shared.courseArchived', { value: q(target) });
    case 'admin.course.restore': return t(lang, 'shared.courseRestored', { value: q(target) });
    case 'admin.course.import': return t(lang, 'shared.courseImported', { value: q(target) });
    case 'admin.module.reorder': return target ? t(lang, 'audit.modulesReordered', { target: q(target) }) : t(lang, 'audit.modulesReorderedUnknown');
    case 'admin.questions.import': return t(lang, 'shared.questionsImported', { value: count('created') });
    case 'admin.assignment.save': return target ? t(lang, 'audit.trainingAssigned', { target }) : t(lang, 'audit.trainingAssignedUnknown');
    case 'admin.assignment.update': return target ? t(lang, 'audit.deadlineUpdated', { target }) : t(lang, 'audit.deadlineUpdatedUnknown');
    case 'admin.assignment.delete': return t(lang, 'shared.trainingAssignmentRemoved');
    case 'admin.config.update': return fields.length ? t(lang, 'shared.settingsUpdated', { fieldList }) : t(lang, 'shared.settingsUpdated2');
    case 'admin.integration.save': case 'admin.integration.delete': case 'admin.integration.course_draft':
      return auditAction(code, lang).label + (details?.provider ? ` · ${String(details.provider)}` : '');
    case 'admin.outbox.dispatch': return t(lang, 'shared.emailsSent', { value: count('sent') });
    case 'admin.translation.correct': case 'admin.translation.generate':
      return auditAction(code, lang).label + (details?.lang ? ` (${String(details.lang).toUpperCase()})` : '') + (target ? ` · ${target}` : '');
    case 'manager.course.assign': return t(lang, 'audit.courseAssigned', { course: course ? q(course) : t(lang, 'audit.aCourse'), target: target || t(lang, 'audit.aMember') });
    case 'manager.course.unassign': return t(lang, 'audit.courseUnassigned', { course: course ? q(course) : t(lang, 'audit.aCourse'), target: target || t(lang, 'audit.aMember') });
    case 'manager.reminder': case 'system.reminder': return course ? t(lang, 'audit.reminderSentFor', { target: target || t(lang, 'audit.aMember'), course: q(course) }) : t(lang, 'audit.reminderSent', { target: target || t(lang, 'audit.aMember') });
    case 'system.reminders.run': return t(lang, 'shared.automaticRemindersRunEligible', { value: count('eligible') });
    case 'user.change_password': return t(lang, 'audit.passwordChanged', { target: target || t(lang, 'audit.aUser') });
    case 'user.reset_password': return target ? t(lang, 'audit.passwordReset', { target }) : t(lang, 'audit.passwordResetUnknown');
    case 'user.update_profile': return t(lang, 'audit.profileUpdated', { target: target || t(lang, 'audit.aUser') });
    case 'superadmin.organization.delete': return t(lang, 'shared.organizationDeleted', { value: q(details?.name ? String(details.name) : target) });
    default: {
      const { label } = auditAction(code, lang);
      return target ? `${label} · ${target}` : label;
    }
  }
}

/** The backend stores naive UTC timestamps (no offset); read them as UTC. */
export function parseServerDate(value: string) {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : value + 'Z');
}
