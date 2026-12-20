import { useLayoutEffect, useRef, useState } from 'react';

/** Small, dependency-free charts for the phishing dashboard. One series per chart (the app palette has a
 *  single chromatic accent, the blue); result categories use the reserved status colors, always labelled. */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;  // jsdom
    const observer = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface TrendPoint { id: number; label: string; date: string; value: number; detail: string }

/** Click rate per campaign, in launch order: 2px line, 10% area wash, ringed dots, crosshair tooltip. */
export function TrendChart({ points, label, onSelect }: { points: TrendPoint[]; label: string; onSelect?: (id: number) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const height = 220, pad = { top: 16, right: 16, bottom: 30, left: 40 };
  const inner = Math.max(0, width - pad.left - pad.right), plot = height - pad.top - pad.bottom;
  const top = Math.max(25, Math.ceil(Math.max(...points.map(p => p.value), 0) / 25) * 25);
  const x = (index: number) => pad.left + (points.length === 1 ? inner / 2 : index / (points.length - 1) * inner);
  const y = (value: number) => pad.top + plot - value / top * plot;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = points.length > 1 ? `${line} L${x(points.length - 1).toFixed(1)} ${pad.top + plot} L${x(0).toFixed(1)} ${pad.top + plot} Z` : '';
  const ticks = Array.from({ length: top / 25 + 1 }, (_, i) => i * 25);
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(inner / 90))));
  function nearest(clientX: number) {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !points.length) return;
    const local = clientX - box.left;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - local) < Math.abs(x(best) - local)) best = i; });
    setActive(best);
  }
  const current = active != null ? points[active] : null;
  return <div className="ph-chart" ref={ref} onPointerMove={event => nearest(event.clientX)} onPointerLeave={() => setActive(null)}>
    {width > 0 && <svg width={width} height={height} role="img" aria-label={label}>
      {ticks.map(tick => <g key={tick}>
        <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="ph-grid" />
        <text x={pad.left - 8} y={y(tick)} className="ph-axis" textAnchor="end" dominantBaseline="middle">{tick}%</text>
      </g>)}
      {area && <path d={area} className="ph-area" />}
      {points.length > 1 && <path d={line} className="ph-line" />}
      {current && <line x1={x(active!)} x2={x(active!)} y1={pad.top} y2={pad.top + plot} className="ph-crosshair" />}
      {points.map((p, i) => <g key={p.id}>
        <circle cx={x(i)} cy={y(p.value)} r={active === i ? 6 : 4} className="ph-dot" />
        {/* Generous, invisible hit target; keyboard users get the same readout on focus. */}
        <circle cx={x(i)} cy={y(p.value)} r={14} className="ph-hit" tabIndex={0} role="button"
          aria-label={`${p.label}, ${p.date} : ${p.detail}`} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
          onClick={() => onSelect?.(p.id)} onKeyDown={event => { if (event.key === 'Enter') onSelect?.(p.id); }} />
        {i % labelEvery === 0 && <text x={x(i)} y={height - 8} className="ph-axis" textAnchor="middle">{p.date}</text>}
      </g>)}
    </svg>}
    {current && <div className="ph-tooltip" style={{ left: Math.min(Math.max(x(active!), 90), width - 90), top: Math.max(y(current.value) - 12, 0) }}>
      <strong>{current.value.toLocaleString()} %</strong><span>{current.label}</span><span className="ph-tooltip-meta">{current.date} · {current.detail}</span>
    </div>}
  </div>;
}

export interface FunnelStep { key: string; label: string; value: number; note?: string }

/** Recipients' journey: one bar per step, length relative to the emails sent, value and share at the tip. */
export function Funnel({ steps, base }: { steps: FunnelStep[]; base: number }) {
  return <ol className="ph-funnel">{steps.map(step => {
    const share = base ? Math.round(step.value / base * 1000) / 10 : 0;
    return <li key={step.key}>
      <span className="ph-funnel-label">{step.label}{step.note && <small>{step.note}</small>}</span>
      <span className="ph-funnel-track"><span className="ph-funnel-bar" style={{ width: `${base ? Math.max(step.value / base * 100, step.value ? 1.5 : 0) : 0}%` }} /></span>
      <span className="ph-funnel-value"><strong>{step.value.toLocaleString()}</strong><small>{base ? `${share.toLocaleString()} %` : '—'}</small></span>
    </li>;
  })}</ol>;
}

export type PartTone = 'success' | 'warning' | 'danger' | 'neutral';
export interface Part { key: string; label: string; value: number; tone: PartTone }

/** One whole split into result categories (tall segmented bar) with its legend. */
export function SegmentedBar({ parts, label }: { parts: Part[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const share = (value: number) => total ? Math.round(value / total * 100) : 0;
  return <div className="ph-segments">
    <div className="ph-segbar" role="img" aria-label={label + ' : ' + parts.map(p => `${p.label} ${p.value} (${share(p.value)} %)`).join(', ')}>
      {parts.filter(part => part.value > 0).map(part => <span key={part.key} className={'ph-seg ph-seg-' + part.tone} style={{ flexGrow: part.value }}
        title={`${part.label} : ${part.value} (${share(part.value)} %)`}>{share(part.value) >= 12 ? `${share(part.value)} %` : ''}</span>)}
    </div>
    <ul className="ph-legend">{parts.map(part => <li key={part.key}><span className={'ph-swatch ph-seg-' + part.tone} aria-hidden="true" />
      <span>{part.label}</span><strong>{part.value.toLocaleString()}</strong></li>)}</ul>
  </div>;
}

/** Thin severity meter for a rate (blue under 10 %, amber up to 25 %, red above). */
export function RateMeter({ value }: { value: number | null }) {
  if (value == null) return <span className="ph-rate">—</span>;
  const tone = value > 25 ? 'danger' : value >= 10 ? 'warning' : 'primary';
  return <span className="ph-rate"><span>{value.toLocaleString()} %</span>
    <span className="ph-meter" aria-hidden="true"><span className={'ph-meter-fill ph-meter-' + tone} style={{ width: `${Math.min(value, 100)}%` }} /></span></span>;
}
