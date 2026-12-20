import type { ReactNode } from 'react';
import { CircleCheck, Lightbulb, OctagonAlert, Quote, TriangleAlert } from 'lucide-react';

/** Small text-only Markdown subset. HTML, URL protocols and embeds never execute. */
export function InlineText({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={index}>{part.slice(1, -1)}</em>;
    return part;
  })}</>;
}

type CalloutVariant = 'note' | 'success' | 'warning' | 'danger' | 'neutral';

/** Labels (FR/EN) that pick a callout's color and are shown back as the box's own title.
 * A quote whose first line doesn't match one of these reads as a plain citation/example instead
 * of being forced into a colored tip it didn't ask for. */
const CALLOUT_LABELS: Record<string, CalloutVariant> = {
  'à retenir': 'note', 'a retenir': 'note', 'note': 'note', 'tip': 'note',
  'conseil': 'note', 'astuce': 'note', 'advice': 'note',
  'succès': 'success', 'succes': 'success', 'success': 'success', 'bonne pratique': 'success', 'best practice': 'success',
  'attention': 'warning', 'avertissement': 'warning', 'warning': 'warning', 'caution': 'warning',
  'danger': 'danger',
  'citation': 'neutral', 'exemple': 'neutral', 'example': 'neutral', 'quote': 'neutral',
};
const CALLOUT_ICON: Record<CalloutVariant, ReactNode> = {
  note: <Lightbulb size={16} aria-hidden="true" />, success: <CircleCheck size={16} aria-hidden="true" />,
  warning: <TriangleAlert size={16} aria-hidden="true" />, danger: <OctagonAlert size={16} aria-hidden="true" />,
  neutral: <Quote size={16} aria-hidden="true" />,
};

function calloutVariant(firstLine: string): { variant: CalloutVariant; label: string | null; rest: string } {
  const match = firstLine.match(/^\s*(?:\*\*)?([^:*\n]{2,40}?)(?:\*\*)?\s*:\s*(.*)$/);
  const rawLabel = match?.[1]?.trim();
  const variant = rawLabel ? CALLOUT_LABELS[rawLabel.toLowerCase()] : undefined;
  return variant ? { variant, label: rawLabel ?? null, rest: match![2] } : { variant: 'neutral', label: null, rest: firstLine };
}

export function SafeText({ text, className = 'slide-prose' }: { text: string; className?: string }) {
  const elements: ReactNode[] = [];
  let paragraph: string[] = [];
  let items: string[] = [];
  let ordered = false;
  let quote: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length) elements.push(<p key={elements.length}><InlineText text={paragraph.join('\n')} /></p>);
    paragraph = [];
  };
  const flushList = () => {
    if (!items.length) return;
    const content = items.map((item, index) => <li key={index}><InlineText text={item} /></li>);
    elements.push(ordered ? <ol key={elements.length}>{content}</ol> : <ul key={elements.length}>{content}</ul>);
    items = [];
  };
  const flushQuote = () => {
    if (!quote.length) return;
    const { variant, label, rest } = calloutVariant(quote[0]);
    const lines = [rest, ...quote.slice(1)].filter(Boolean);
    elements.push(<div key={elements.length} className={'callout callout-' + variant}>
      <span className="callout-icon" aria-hidden="true">{CALLOUT_ICON[variant]}</span>
      <div className="callout-body">
        {label && <span className="callout-label">{label}</span>}
        <p><InlineText text={lines.join('\n')} /></p>
      </div>
    </div>);
    quote = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const quoted = line.match(/^\s*>\s?(.*)$/);
    if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1]); continue; }
    if (quote.length) flushQuote();
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) { flushParagraph(); flushList(); elements.push(<h3 key={elements.length}><InlineText text={heading[1]} /></h3>); continue; }
    const list = line.match(/^\s*(?:([-*])|\d+\.)\s+(.+)$/);
    if (list) {
      flushParagraph();
      const nextOrdered = !list[1];
      if (items.length && ordered !== nextOrdered) flushList();
      ordered = nextOrdered;
      items.push(list[2]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph(); flushList(); flushQuote();
  return <div className={className}>{elements}</div>;
}
