import type { ReactNode } from 'react';
import { Waves } from 'lucide-react';

/** Learner home banner: greeting, eyebrow, two-line title (second line in the brand gradient),
 * description and a decorative illustration on the right (hidden on small screens). */
export function LearnerHero({ greeting, eyebrow, title, accent, description, art, footnote }: {
  greeting?: ReactNode; eyebrow: ReactNode; title: ReactNode; accent: ReactNode; description: ReactNode; art?: ReactNode; footnote?: ReactNode;
}) {
  return <section className="ui-hero" data-reveal>
    <div className="ui-hero-copy">
      {greeting && <p className="ui-hero-greeting"><Waves size={16} aria-hidden="true" />{greeting}</p>}
      <p className="ui-eyebrow">{eyebrow}</p>
      <h1>{title}<span className="ui-hero-accent">{accent}</span></h1>
      <p className="ui-hero-description">{description}</p>
      {footnote && <p className="ui-hero-footnote">{footnote}</p>}
    </div>
    {art && <div className="ui-hero-art">{art}</div>}
  </section>;
}
