import type { ReactNode } from 'react';

/** Page title block: eyebrow ("PILOTAGE / VUE D'ENSEMBLE"), h1, description and right-aligned actions.
 * `aside` shows a decorative illustration on the right (hidden below 1180px). */
export function PageHeader({ eyebrow, title, description, actions, aside, media, meta }: {
  eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; actions?: ReactNode; aside?: ReactNode;
  /** Leading visual (e.g. a profile avatar). */ media?: ReactNode;
  /** Row of badges under the title (role, language, team…). */ meta?: ReactNode;
}) {
  return <header className={'ui-page-header' + (aside ? ' has-aside' : '') + (media ? ' has-media' : '')}>
    {media && <div className="ui-page-media">{media}</div>}
    <div className="ui-page-heading">{eyebrow && <p className="ui-eyebrow">{eyebrow}</p>}<h1>{title}</h1>{meta && <div className="ui-page-meta">{meta}</div>}{description && <p className="ui-page-description">{description}</p>}</div>
    {actions && <div className="ui-page-actions">{actions}</div>}
    {aside && <div className="ui-page-aside">{aside}</div>}
  </header>;
}
