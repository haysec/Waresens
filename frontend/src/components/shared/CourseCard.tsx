import type { ReactNode } from 'react';
import { AlertTriangle, ArrowRight, Check, Crosshair, FileQuestion, Layers3, Lock, PencilRuler, Play, RotateCcw } from 'lucide-react';
import type { Lang } from '../../types';
import { Badge, ButtonLink, IconTile, Menu, ProgressBar, StatusBadge, cx, type MenuItem, type Tone } from '../ui';
import { CourseLevelBadge } from './index';
import { courseTheme } from './courseTheme';
import { t, type TextKey } from '../../i18n';

export type CourseCardData = {
  id: number; title: string; description?: string; category: string; categoryLabel: string; level?: number | null;
  modulesCount: number; progress?: number; mandatory?: boolean; deadline?: string | null; overdue?: boolean;
  /** Admin mode: catalogue status (draft / published / archived) and a conversion warning. */
  status?: string; needsConversion?: boolean;
  /** "simulation": a Simulations entry (simulation chip instead of the module count, launch / replay wording). */
  kind?: 'course' | 'simulation' | 'exam';
  /** Exam whose prerequisites are not done yet. */
  examLocked?: boolean;
};
const DAY = 86400000;
const STATUS: Record<string, { tone: Tone; label: TextKey }> = {
  draft: { tone: 'neutral', label: 'status.draft' }, published: { tone: 'success', label: 'status.published' },
  archived: { tone: 'warning', label: 'status.archived' },
};

/** One course, everywhere a course is listed — same visual structure for every role.
 *  - `mode="learner"` (default): state (À découvrir / En cours / Terminé, Obligatoire, Échéance), progress, resume CTA.
 *  - `mode="admin"`: catalogue status, "Ouvrir l’éditeur" CTA and a ••• menu given by the page (`actions`). */
export function CourseCard({ course, lang, href, formatDate, mode = 'learner', actions, ctaLabel }: {
  course: CourseCardData; lang: Lang; href: string; formatDate?: (value: string) => string;
  mode?: 'learner' | 'admin'; actions?: MenuItem[]; ctaLabel?: string;
}) {
  const theme = courseTheme(course.category), simulation = course.kind === 'simulation';
  const progress = course.progress ?? 0;
  const done = progress >= 100, started = progress > 0 && !done;
  const due = course.deadline ? new Date(course.deadline.length === 10 ? course.deadline + 'T12:00:00' : course.deadline).getTime() - Date.now() : null;
  const dueSoon = !done && !course.overdue && due != null && due >= 0 && due <= 7 * DAY;
  let deadline: ReactNode = null;
  if (!done && course.overdue) deadline = <StatusBadge tone="warning">{t(lang, 'shared.overdue')}</StatusBadge>;
  else if (dueSoon) deadline = <StatusBadge tone="warning">{t(lang, 'shared.dueSoon')}</StatusBadge>;
  const status = course.status ? STATUS[course.status] || { tone: 'neutral' as Tone, label: null } : null;

  return <article className={cx('ui-card ui-card-interactive ui-course-card', 'ui-tone-' + theme.tone, mode === 'admin' && 'is-admin')} data-reveal aria-label={course.title}>
    <div className="ui-course-top">
      <IconTile icon={theme.icon} tone={theme.tone} />
      <span className="ui-course-category">{course.categoryLabel}</span>
      <span className="ui-course-state">
        {mode === 'admin' ? status && <StatusBadge tone={status.tone}>{status.label ? t(lang, status.label) : course.status}</StatusBadge>
          : done ? <StatusBadge tone="success">{t(lang, 'shared.completed')}</StatusBadge>
          : started ? <StatusBadge tone="primary">{t(lang, 'shared.inProgress')}</StatusBadge>
          : <StatusBadge tone="neutral">{t(lang, 'shared.new')}</StatusBadge>}
      </span>
    </div>
    <div className="ui-course-body">
      <h3><a href={href}>{course.title}</a></h3>
      {course.description && <p>{course.description}</p>}
      <div className="ui-course-meta">
        {course.kind === 'exam' ? <span><FileQuestion size={14} aria-hidden="true" />{t(lang, 'shared.exam')}</span>
          : course.kind === 'simulation' ? <span><Crosshair size={14} aria-hidden="true" />{t(lang, 'shared.simulation')}</span>
          : <span><Layers3 size={14} aria-hidden="true" />{course.modulesCount} {course.modulesCount > 1 ? 'modules' : 'module'}</span>}
        <CourseLevelBadge level={course.level} lang={lang} />
        {course.mandatory && <Badge tone="primary" variant="chip">{t(lang, 'shared.required')}</Badge>}
        {deadline}
        {course.needsConversion && <Badge tone="warning" variant="chip" icon={AlertTriangle}>{t(lang, 'shared.needsConversion')}</Badge>}
      </div>
      {mode === 'learner' && course.mandatory && course.deadline && !done && formatDate && <p className="ui-course-deadline">{t(lang, 'shared.dueBy')}{formatDate(course.deadline)}</p>}
    </div>
    {mode === 'learner' && <div className="ui-course-progress">
      <div><span>{t(lang, 'shared.progress')}</span><b>{Math.round(progress)}%</b></div>
      <ProgressBar size="md" animate value={progress} tone={done ? 'success' : started ? 'primary' : 'neutral'} label={course.title + ' — ' + t(lang, 'shared.progress2')} />
    </div>}
    <div className="ui-course-cta">
      {mode === 'admin' ? <ButtonLink href={href} size="sm" variant="primary" icon={PencilRuler}>{ctaLabel || t(lang, 'shared.openEditor')}</ButtonLink>
        : done ? <ButtonLink href={href} size="sm" icon={RotateCcw}>{t(lang, simulation ? 'shared.playAgain' : 'shared.reviewCourse')}</ButtonLink>
        : course.kind === 'exam' && course.examLocked ? <ButtonLink href={href} size="sm" variant="secondary" icon={Lock}>{t(lang, 'shared.seePrerequisites')}</ButtonLink>
        : course.kind === 'exam' ? <ButtonLink href={href} size="sm" variant="primary" icon={Play}>{t(lang, 'shared.takeExam')}</ButtonLink>
        : simulation && !started ? <ButtonLink href={href} size="sm" variant="secondary" icon={Play}>{t(lang, 'shared.launch')}</ButtonLink>
        : <ButtonLink href={href} size="sm" variant={started ? 'primary' : 'secondary'} iconRight={ArrowRight}>{started ? t(lang, 'shared.continue') : t(lang, 'shared.start')}</ButtonLink>}
      {mode === 'learner' && done && <span className="ui-course-done"><Check size={15} aria-hidden="true" />{t(lang, 'shared.passed')}</span>}
      {mode === 'admin' && actions && actions.length > 0 && <Menu label={t(lang, 'shared.actionsFor') + course.title} items={actions} />}
    </div>
  </article>;
}
