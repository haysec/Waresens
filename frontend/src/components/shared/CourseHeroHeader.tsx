import type { ReactNode } from 'react';
import { ArrowLeft, Clock3, Layers3, type LucideIcon } from 'lucide-react';
import type { Lang } from '../../types';
import { Badge, ProgressBar } from '../ui';
import { useEnterAnimation, useStaggerReveal } from '../../animations';
import { courseTheme } from './courseTheme';
import { CourseLevelBadge } from './index';
import { t } from '../../i18n';

/** Top of the course and module readers: back link, category and type badges, title (the module's when
 *  given, otherwise the course's), description, a compact meta line (modules, level, duration, course
 *  progress) and a themed visual. Every field except the title is optional and hidden when unknown. */
export function CourseHeroHeader({ lang, backHref, backLabel, courseTitle, moduleTitle, description, category, categoryLabel,
  typeLabel, typeIcon, level, moduleCount, moduleIndex, minutes, progress, icon, actions }: {
  lang: Lang; backHref: string; backLabel: string; courseTitle: string; moduleTitle?: string; description?: string;
  category: string; categoryLabel: string; typeLabel?: string; typeIcon?: LucideIcon; level?: number | null;
  /** Number of modules of the course; with `moduleIndex` (0-based) it reads "Module 3 sur 10". */
  moduleCount?: number; moduleIndex?: number; minutes?: number; progress?: number; icon?: LucideIcon; actions?: ReactNode;
}) {
  const theme = courseTheme(category), Visual = icon || theme.icon;
  const hero = useEnterAnimation<HTMLElement>(true, 'rise');
  const badges = useStaggerReveal<HTMLDivElement>([categoryLabel, typeLabel]);
  const visual = useEnterAnimation<HTMLDivElement>(true, 'modal');
  const title = moduleTitle || courseTitle;
  // The course name gives context above a module title, unless the category badge already says it.
  const context = moduleTitle && courseTitle && courseTitle.trim().toLowerCase() !== categoryLabel.trim().toLowerCase() ? courseTitle : null;
  const modules = moduleCount ? moduleIndex != null && moduleIndex >= 0
    ? t(lang, 'courseHero.moduleOf', { index: moduleIndex + 1, total: moduleCount })
    : t(lang, 'courseHero.modules', { count: moduleCount }) : null;
  const rounded = progress == null ? null : Math.round(Math.max(0, Math.min(100, progress)));
  const hasMeta = modules || level || minutes || rounded != null;

  return <header className="ui-course-hero" ref={hero}>
    <a className="ui-course-hero-back" href={backHref}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</a>
    <div className="ui-course-hero-main">
      <div className="ui-course-hero-copy">
        <div className="ui-course-hero-badges" ref={badges}>
          <Badge tone="primary" icon={theme.icon}>{categoryLabel}</Badge>
          {typeLabel && <Badge tone="neutral" icon={typeIcon}>{typeLabel}</Badge>}
        </div>
        {context && <p className="ui-course-hero-context">{context}</p>}
        <h1>{title}</h1>
        {description && <p className="ui-course-hero-description">{description}</p>}
        {hasMeta && <div className="ui-course-hero-meta">
          {modules && <span><Layers3 size={15} aria-hidden="true" />{modules}</span>}
          <CourseLevelBadge level={level} lang={lang} />
          {!!minutes && <span><Clock3 size={15} aria-hidden="true" />{t(lang, 'courseHero.minutes', { count: minutes })}</span>}
          {rounded != null && <span className="ui-course-hero-progress">
            {t(lang, 'courseHero.courseProgress')}
            <ProgressBar value={rounded} label={t(lang, 'courseHero.courseProgress')} tone={rounded >= 100 ? 'success' : 'primary'} size="md" />
            <b>{rounded}%</b>
          </span>}
        </div>}
        {actions && <div className="ui-course-hero-actions">{actions}</div>}
      </div>
      <div className="ui-course-hero-visual" ref={visual} aria-hidden="true">
        <span className="ui-course-hero-ring" /><span className="ui-course-hero-ring is-inner" />
        <span className="ui-course-hero-icon"><Visual size={34} strokeWidth={1.7} /></span>
      </div>
    </div>
  </header>;
}
