import { useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Ref for a collapsible panel (accordion, disclosure). The panel element itself only ever
 * animates `height` — a single, uninterrupted GSAP tween with no delay — while its top-level
 * content elements fade/translate in on the exact same tick, so the two visibly overlap instead
 * of reading as two separate steps. Deliberately does NOT also fade/translate the panel element:
 * doing that in addition to the children's own fade compounds two opacity ramps into one uneven,
 * stall-looking curve, which is what previously read as a micro pause at the start of the open.
 * The native `hidden` attribute stays the source of truth for accessibility — set imperatively
 * here so a close finishes animating before the content leaves the accessibility tree, rather
 * than through a React prop that would remove it mid-animation.
 */
export function useCollapsePanel<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T | null>(null);
  const mounted = useRef(false);
  useGSAP(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = prefersReducedMotion();
    const children = Array.from(el.firstElementChild?.children ?? []);
    gsap.killTweensOf(el);
    gsap.killTweensOf(children);
    if (!mounted.current) {
      mounted.current = true;
      el.hidden = !open;
      gsap.set(el, { height: open ? 'auto' : 0 });
      gsap.set(children, { opacity: open ? 1 : 0, y: open ? 0 : 10 });
      return;
    }
    // Opening one row closes another in the same frame: both must share duration and easing, or the
    // list's total height changes unevenly and the clicked row jolts. Tweens always start from the
    // current height so an interrupted open/close never snaps back to 0.
    const motion = { duration: 0.4, ease: 'power2.inOut' };
    if (open) {
      const from = el.hidden ? 0 : el.getBoundingClientRect().height;
      el.hidden = false;
      if (reduced) {
        gsap.set(el, { height: 'auto' });
        gsap.set(children, { opacity: 1, y: 0 });
      } else {
        gsap.set(el, { height: 'auto' });
        const targetHeight = el.getBoundingClientRect().height;
        gsap.fromTo(el, { height: from }, { height: targetHeight, ...motion, onComplete() { el.style.height = 'auto'; } });
        if (children.length) gsap.fromTo(children, { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.35, delay: 0.05, ease: 'power2.out', stagger: 0.04 });
      }
    } else if (reduced) {
      gsap.set(el, { height: 0 });
      gsap.set(children, { opacity: 0, y: 8 });
      el.hidden = true;
    } else {
      gsap.fromTo(el, { height: el.getBoundingClientRect().height }, { height: 0, ...motion, onComplete() { el.hidden = true; } });
      if (children.length) gsap.to(children, { opacity: 0, duration: 0.2, ease: 'power1.out' });
    }
  }, [open]);
  return ref;
}

/** Ref for a container whose direct children should reveal with a stagger whenever `deps` change
 * (e.g. new content just mounted). Skips the animation and shows everything immediately under
 * prefers-reduced-motion.
 */
export function useStaggerReveal<T extends HTMLElement>(deps: unknown[] = []) {
  const ref = useRef<T | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useGSAP(() => {
    const el = ref.current;
    if (!el) return;
    const children = Array.from(el.children);
    if (!children.length) return;
    gsap.killTweensOf(children);
    if (prefersReducedMotion()) { gsap.set(children, { opacity: 1, y: 0 }); return; }
    gsap.fromTo(children, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out', stagger: 0.08 });
  }, deps);
  return ref;
}

/** Shared motion presets so every page uses the same durations and easings (200–450ms). */
const ENTER_PRESETS = {
  modal: { from: { opacity: 0, scale: 0.98 }, duration: 0.24 },
  popover: { from: { opacity: 0, y: -4 }, duration: 0.16 },
  drawer: { from: { opacity: 0, x: 24 }, duration: 0.28 },
  toast: { from: { opacity: 0, y: -8, scale: 0.98 }, duration: 0.25 },
  pop: { from: { opacity: 0, scale: 0.8 }, duration: 0.35 },
  drop: { from: { opacity: 0, y: -6 }, duration: 0.25 },
  rise: { from: { opacity: 0, y: 10 }, duration: 0.4 },
} as const;
export type EnterPreset = keyof typeof ENTER_PRESETS;

/** Ref for an element that should animate in each time `active` becomes true (modal open, menu open,
 * conditional field appearing). Uses `clearProps` so no inline style lingers after the animation. */
export function useEnterAnimation<T extends HTMLElement>(active = true, preset: EnterPreset = 'rise') {
  const ref = useRef<T | null>(null);
  useGSAP(() => {
    const el = ref.current;
    if (!active || !el || prefersReducedMotion()) return;
    const { from, duration } = ENTER_PRESETS[preset];
    gsap.fromTo(el, from, { opacity: 1, x: 0, y: 0, scale: 1, duration, ease: 'power2.out', clearProps: 'opacity,transform' });
  }, [active, preset]);
  return ref;
}

/** Modal entrance: opacity + scale .98 → 1. */
export const useModalAnimation = <T extends HTMLElement>(open = true) => useEnterAnimation<T>(open, 'modal');

/** Scope ref whose descendants matching `selector` reveal with a light stagger. It runs again when `deps`
 * change, but only animates elements it has not revealed yet: content that stays on screen while data
 * arrives (hero, KPI cards…) is never faded out and in a second time — that read as the page reloading. */
export function useReveal<T extends HTMLElement>(deps: unknown[] = [], selector = '[data-reveal]') {
  const ref = useRef<T | null>(null);
  const revealed = useRef(new WeakSet<Element>());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useGSAP(() => {
    if (!ref.current) return;
    const fresh = Array.from(ref.current.querySelectorAll(selector)).filter(element => !revealed.current.has(element));
    fresh.forEach(element => revealed.current.add(element));
    if (!fresh.length || prefersReducedMotion()) return;
    gsap.fromTo(fresh, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out', stagger: 0.04, clearProps: 'opacity,transform' });
  }, { scope: ref, dependencies: deps });
  return ref;
}

/** Ref for a text element that counts up to `value` (rendered as `value + suffix`). The final text is
 * rendered by React, so reduced motion, tests and screen readers always get the real value. The
 * animation only rewrites the value of React's own text node (never `textContent`, which would replace
 * the node and break React's next update), so render the text as a single string. */
export function useCountUp<T extends HTMLElement>(value: number | null | undefined, suffix = '') {
  const ref = useRef<T | null>(null);
  useGSAP(() => {
    const node = ref.current?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE || value == null || !Number.isFinite(value) || prefersReducedMotion()) return;
    const counter = { n: 0 };
    gsap.to(counter, { n: value, duration: 0.45, ease: 'power2.out', onUpdate: () => { node.nodeValue = Math.round(counter.n) + suffix; },
      onComplete: () => { node.nodeValue = value + suffix; } });
  }, [value, suffix]);
  return ref;
}

/** Ref for a progress fill that grows from 0 to its rendered width. */
export function useProgressAnimation<T extends HTMLElement>(value: number, enabled = true) {
  const ref = useRef<T | null>(null);
  useGSAP(() => {
    const el = ref.current;
    if (!enabled || !el || prefersReducedMotion()) return;
    gsap.from(el, { width: 0, duration: 0.45, ease: 'power2.out' });
  }, [value, enabled]);
  return ref;
}
