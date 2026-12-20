/** Minimal trend line (no axes) for KPI cards. */
export function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const max = Math.max(...points, 1), min = Math.min(...points, 0), span = max - min || 1;
  const xy = points.map((value, index) => [index / (points.length - 1) * 100, 28 - (value - min) / span * 24]);
  const line = xy.map(([x, y], index) => (index ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' ');
  return <svg className="ui-sparkline" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
    <path d={line + ' L100 30 L0 30 Z'} className="ui-sparkline-area" /><path d={line} className="ui-sparkline-line" />
  </svg>;
}
