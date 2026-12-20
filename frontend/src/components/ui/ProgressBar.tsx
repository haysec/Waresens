import { useProgressAnimation } from '../../animations';
import { cx, type Tone } from './cx';

/** Progress bar. Without `tone` it keeps the historical learner look (blue, green when complete);
 * `tone`, `size` and `animate` opt into the design-system variants. `value={null}` renders an empty
 * dashed track for "no data" (distinct from a measured 0). */
export function ProgressBar({ value, label, tone, size, animate = false }: {
  value: number | null; label: string; tone?: Tone; size?: 'sm' | 'md'; animate?: boolean;
}) {
  const safe = value == null ? 0 : Math.max(0, Math.min(100, value));
  const fill = useProgressAnimation<HTMLSpanElement>(safe, animate);
  if (value == null) return <span className={cx('progress-track', 'ui-progress-empty', size && 'ui-progress-' + size)} aria-hidden="true" />;
  return <div className={cx('progress-track', !tone && safe >= 100 && 'is-complete', tone && 'ui-progress-tone ui-tone-' + tone, size && 'ui-progress-' + size)}
    role="progressbar" aria-label={label} aria-valuenow={Math.round(safe)} aria-valuemin={0} aria-valuemax={100}>
    <span ref={fill} style={{ width: safe + '%' }} />
  </div>;
}
