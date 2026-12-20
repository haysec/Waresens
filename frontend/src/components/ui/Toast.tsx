import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import gsap from 'gsap';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useEnterAnimation, prefersReducedMotion } from '../../animations';
import { cx } from './cx';
import { errorMessage } from '../../ui';
import type { Lang } from '../../types';

/** The single feedback system of Waresens: compact toasts, top-right of the main area.
 *  - `toast.success(title, detail?)` / `.error` / `.warning` / `.info` — callable from anywhere.
 *  - `<Toaster />` is mounted once (App root); it renders and animates the queue.
 * Form validation errors stay inline (ErrorNotice) next to the form they belong to; toasts are for
 * the outcome of an action. */
export type ToastTone = 'success' | 'error' | 'warning' | 'info';
export type ToastItem = { id: number; tone: ToastTone; title: ReactNode; detail?: ReactNode; leaving?: boolean };

const DURATION: Record<ToastTone, number> = { success: 4500, info: 4500, warning: 6000, error: 7000 };
let items: ToastItem[] = [];
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const emit = () => listeners.forEach(listener => listener());
const set = (next: ToastItem[]) => { items = next; emit(); };

function schedule(id: number, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => dismiss(id), ms));
}
/** Starts the exit animation; the card removes itself when it is done. */
function dismiss(id: number) {
  clearTimeout(timers.get(id)); timers.delete(id);
  set(items.map(item => item.id === id ? { ...item, leaving: true } : item));
}
function remove(id: number) { set(items.filter(item => item.id !== id)); }
let lastKey = '', lastAt = 0;
function push(tone: ToastTone, title: ReactNode, detail?: ReactNode) {
  // The same message raised twice in the same moment (e.g. two views of one action) shows once.
  const key = tone + '|' + String(title) + '|' + String(detail ?? '');
  if (key === lastKey && Date.now() - lastAt < 500) return -1;
  lastKey = key; lastAt = Date.now();
  const id = Date.now() + Math.random();
  set([...items.slice(-3), { id, tone, title, detail }]);  // at most 4 visible
  schedule(id, DURATION[tone]);
  return id;
}

export const toast = {
  success: (title: ReactNode, detail?: ReactNode) => push('success', title, detail),
  error: (title: ReactNode, detail?: ReactNode) => push('error', title, detail),
  warning: (title: ReactNode, detail?: ReactNode) => push('warning', title, detail),
  info: (title: ReactNode, detail?: ReactNode) => push('info', title, detail),
  dismiss,
  /** Removes every toast immediately (tests, sign-out). */
  clear() { timers.forEach(timer => clearTimeout(timer)); timers.clear(); set([]); },
  /** Legacy one-line messages ("Équipe enregistrée. Les cours…"): first sentence becomes the title. */
  fromMessage(message: string, tone: ToastTone = 'success') {
    const [title, ...rest] = message.trim().split(/(?<=\.)\s+/);
    return push(tone, title.replace(/\.$/, ''), rest.join(' ') || undefined);
  },
};
/** Hook form, for components that prefer it. */
export const useToast = () => toast;

const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };

function ToastCard({ item, dismissLabel }: { item: ToastItem; dismissLabel: string }) {
  const ref = useEnterAnimation<HTMLDivElement>(true, 'toast');
  const Icon = ICONS[item.tone];
  useEffect(() => {
    if (!item.leaving) return;
    if (!ref.current || prefersReducedMotion()) { remove(item.id); return; }
    gsap.to(ref.current, { opacity: 0, y: -6, scale: 0.98, duration: 0.18, ease: 'power1.in', onComplete: () => remove(item.id) });
  }, [item.leaving, item.id, ref]);
  return <div ref={ref} className={cx('ui-toast', 'is-' + item.tone)} role={item.tone === 'error' ? 'alert' : 'status'}
    onMouseEnter={() => clearTimeout(timers.get(item.id))} onMouseLeave={() => !item.leaving && schedule(item.id, 2500)}>
    <span className="ui-toast-icon" aria-hidden="true"><Icon size={18} strokeWidth={2} /></span>
    <div className="ui-toast-copy"><strong>{item.title}</strong>{item.detail && <span>{item.detail}</span>}</div>
    <button type="button" className="ui-icon-button ui-icon-button-sm" aria-label={dismissLabel} onClick={() => dismiss(item.id)}><X size={15} aria-hidden="true" /></button>
  </div>;
}

/** Renders the toast queue. Mount once, at the application root. */
export function Toaster({ dismissLabel = 'Fermer / Dismiss' }: { dismissLabel?: string }) {
  const list = useSyncExternalStore(subscribe => { listeners.add(subscribe); return () => listeners.delete(subscribe); }, () => items, () => items);
  const root = useRef<HTMLDivElement>(null);
  // Modals live in the browser's top layer; re-showing the popover puts the toasts above an open modal.
  useEffect(() => {
    const el = root.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el?.showPopover) return;
    try { if (el.matches(':popover-open')) el.hidePopover?.(); if (list.length) el.showPopover(); } catch { /* unsupported: stays a fixed element */ }
  }, [list.length, list[list.length - 1]?.id]);
  return <div ref={root} className="ui-toasts" popover="manual" aria-live="polite">{list.map(item => <ToastCard key={item.id} item={item} dismissLabel={dismissLabel} />)}</div>;
}

/** Shows an action failure (not a form error) as an error toast whenever `error` changes. The title is
 * the standard error message; the server's own detail, when meaningful, becomes the description. */
export function useErrorToast(error: unknown, lang: Lang) {
  const last = useRef<unknown>(null);
  useEffect(() => {
    if (error == null || error === last.current) return;
    last.current = error;
    const detail = error instanceof Error && error.message && !['network', 'request_failed'].includes(error.message) ? error.message : undefined;
    toast.error(errorMessage(error, lang), detail);
  }, [error, lang]);
}
