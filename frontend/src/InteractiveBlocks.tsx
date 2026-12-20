import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, CircleHelp, Layers3, Lightbulb, ListChecks, RotateCcw, ShieldCheck, Sparkles, Target } from 'lucide-react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { SafeText } from './SafeText';
import { useCollapsePanel, prefersReducedMotion } from './animations';
import type { Lang, PublicLearningBlock } from './types';
import './InteractiveBlocks.css';
import { t } from './i18n';

type Item = { id: string; title: string; body: string };
type Props = { block: PublicLearningBlock; lang: Lang };

/** Exploration is local: no assessment, progress API, timers or automatic advance. */
export function InteractiveBlocks({ block, lang }: Props) {
  const resetKey = JSON.stringify([block.id, block.kind, lang, block.cards, block.items]);
  if (block.kind === 'flashcards') return <FlipCards key={resetKey} cards={block.cards ?? []} title={block.title} lang={lang} />;
  if (block.kind === 'accordion') return <Accordion key={resetKey} items={block.items ?? []} title={block.title} lang={lang} />;
  if (block.kind === 'tabs') return <Tabs key={resetKey} items={block.items ?? []} title={block.title} lang={lang} />;
  if (block.kind === 'carousel') return <Carousel key={resetKey} items={block.items ?? []} title={block.title} lang={lang} />;
  return null;
}

function FlipCards({ cards, title, lang }: { cards: { front: string; back: string }[]; title: string; lang: Lang }) {
  if (!cards.length) return null;
  return <div className="ib-interaction ib-flashcards" data-learning-interaction>
    <p className="ib-instruction"><RotateCcw size={16} aria-hidden="true" />{t(lang, 'interactivePage.turnOverACardToExplore')}</p>
    <ul className="ib-card-grid" aria-label={title}>
      {cards.map((card, index) => <li key={index}><FlipCard card={card} index={index} lang={lang} /></li>)}
    </ul>
  </div>;
}

function FlipCard({ card, index, lang }: { card: { front: string; back: string }; index: number; lang: Lang }) {
  const [flipped, setFlipped] = useState(false);
  const rotorRef = useRef<HTMLDivElement | null>(null);
  const mounted = useRef(false);
  const id = useId();
  const toggle = () => setFlipped(value => !value);
  function keyboard(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault(); event.stopPropagation();
    if (!event.repeat) toggle();
  }
  // A short scale bounce mid-flip (1 → 1.02 → 1) gives the 3D rotation a sense of depth.
  useGSAP(() => {
    const el = rotorRef.current;
    if (!el) return;
    const rotationY = flipped ? 180 : 0;
    if (!mounted.current) { mounted.current = true; gsap.set(el, { rotationY }); return; }
    if (prefersReducedMotion()) { gsap.set(el, { rotationY }); return; }
    gsap.timeline()
      .to(el, { rotationY, scale: 1.02, duration: 0.3, ease: 'power2.out' })
      .to(el, { scale: 1, duration: 0.3, ease: 'power2.out' });
  }, [flipped]);
  return <div className={'ib-flip-card' + (flipped ? ' is-flipped' : '')} onClick={() => {
    if (!window.getSelection()?.toString()) toggle();
  }}>
    <div className="ib-flip-perspective"><div className="ib-flip-rotor" ref={rotorRef}>
      <div className={'ib-flip-face ib-flip-front' + (!flipped ? ' ib-active-face' : '')} aria-hidden={flipped}>
        <span className="ib-face-meta">{t(lang, 'interactivePage.card')} {String(index + 1).padStart(2, '0')}</span>
        <span className="ib-flip-icon" aria-hidden="true"><CircleHelp size={28} /></span>
        <SafeText text={card.front} className="ib-prose ib-front-copy" />
        <span className="ib-face-hint">{t(lang, 'interactivePage.clickToReveal')}</span>
      </div>
      <div id={id} className={'ib-flip-face ib-flip-back' + (flipped ? ' ib-active-face' : '')} aria-hidden={!flipped}>
        <span className="ib-flip-icon ib-flip-icon-back" aria-hidden="true"><Sparkles size={20} /></span>
        <span className="ib-face-meta">{t(lang, 'interactivePage.answer')}</span>
        <SafeText text={card.back} className="ib-prose" />
      </div>
    </div></div>
    <button type="button" className="ib-flip-toggle" aria-expanded={flipped} aria-controls={id}
      aria-label={t(lang, flipped ? 'interactivePage.reviewQuestionOfCard' : 'interactivePage.revealAnswerOfCard', { number: index + 1 })} onKeyDown={keyboard}>
      <RotateCcw size={15} aria-hidden="true" /><span>{t(lang, 'interactivePage.flipTheCard')}</span>
    </button>
  </div>;
}

function Accordion({ items, title, lang }: { items: Item[]; title: string; lang: Lang }) {
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();
  if (!items.length) return null;
  return <div className="ib-interaction ib-accordion" data-learning-interaction>
    <p className="ib-instruction"><Layers3 size={16} aria-hidden="true" />{t(lang, 'interactivePage.openOneTopicAtATime')}</p>
    <div className="ib-accordion-list" aria-label={title}>
      {items.map((item, index) => <AccordionRow key={item.id} item={item} index={index} uid={uid}
        expanded={open === item.id} onToggle={() => setOpen(previous => previous === item.id ? null : item.id)} />)}
    </div>
  </div>;
}

function AccordionRow({ item, index, uid, expanded, onToggle }:
  { item: Item; index: number; uid: string; expanded: boolean; onToggle: () => void }) {
  const panelRef = useCollapsePanel<HTMLDivElement>(expanded);
  const header = `${uid}-heading-${index}`, panel = `${uid}-panel-${index}`;
  return <div className={'ib-accordion-item' + (expanded ? ' is-open' : '')}>
    <h3><button type="button" id={header} aria-expanded={expanded} aria-controls={panel} onClick={onToggle}>
      <span className="ib-item-icon" aria-hidden="true"><Layers3 size={17} /></span>
      <span className="ib-item-title">{item.title}</span>
      <span className="ib-chevron-btn" aria-hidden="true"><ChevronDown size={15} /></span>
    </button></h3>
    <div ref={panelRef} id={panel} role="region" aria-labelledby={header} className="ib-accordion-panel">
      <SafeText text={item.body} className="ib-prose" />
    </div>
  </div>;
}

const TAB_ICONS = [Target, ListChecks, Lightbulb, ShieldCheck, BookOpen, Sparkles];

function Tabs({ items, title, lang }: { items: Item[]; title: string; lang: Lang }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const panels = useRef<(HTMLDivElement | null)[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const panelWrapRef = useRef<HTMLDivElement | null>(null);
  const previousActive = useRef(0);
  const activeRef = useRef(0);
  activeRef.current = active;
  const uid = useId();

  /** Moves the indicator under the active tab and fits the panel area to the active panel. */
  function syncLayout(animate: boolean) {
    const index = activeRef.current;
    const button = tabs.current[index], indicator = indicatorRef.current;
    const wrap = panelWrapRef.current, panel = panels.current[index];
    const motion = animate && !prefersReducedMotion();
    if (button && indicator) {
      const target = { x: button.offsetLeft, y: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight };
      if (motion) gsap.to(indicator, { ...target, duration: 0.4, ease: 'power3.out' });
      else gsap.set(indicator, target);
    }
    if (wrap && panel) {
      const height = panel.offsetHeight;
      if (motion) gsap.to(wrap, { height, duration: 0.4, ease: 'power2.out' });
      else gsap.set(wrap, { height });
    }
  }

  // Tabs wrap onto several rows on narrow screens: keep indicator and panel height in sync on resize.
  useEffect(() => {
    const list = tabListRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncLayout(false));
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  useGSAP(() => {
    const previous = previousActive.current;
    previousActive.current = active;
    const outgoing = panels.current[previous], incoming = panels.current[active];
    if (previous === active || !incoming) { syncLayout(false); return; }
    // Rapid switching can leave a third panel mid-fade: settle every panel not in this transition.
    panels.current.forEach((panel, index) => {
      if (!panel || index === active || index === previous) return;
      gsap.killTweensOf(panel); panel.hidden = true;
    });
    const reveal = Array.from(incoming.querySelectorAll<HTMLElement>('[data-tab-reveal]'));
    gsap.killTweensOf([incoming, ...reveal, ...(outgoing ? [outgoing] : [])]);
    incoming.hidden = false;
    if (prefersReducedMotion()) {
      if (outgoing) outgoing.hidden = true;
      gsap.set([incoming, ...reveal], { opacity: 1, x: 0, y: 0 });
      syncLayout(false);
      return;
    }
    const direction = active > previous ? 1 : -1;
    if (outgoing) gsap.fromTo(outgoing, { opacity: 1, x: 0 },
      { opacity: 0, x: -direction * 20, duration: 0.3, ease: 'power2.out', onComplete() { outgoing.hidden = true; } });
    gsap.fromTo(incoming, { opacity: 0, x: direction * 20 }, { opacity: 1, x: 0, duration: 0.4, ease: 'power2.out' });
    gsap.fromTo(reveal, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out', stagger: 0.06, delay: 0.12 });
    syncLayout(true);
  }, { dependencies: [active], scope: rootRef });

  function select(next: number) { setActive(next); tabs.current[next]?.focus(); }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault(); event.stopPropagation(); select(next);
  }
  if (!items.length) return null;
  const count = String(items.length).padStart(2, '0');
  return <div className="ib-interaction ib-tabs" data-learning-interaction ref={rootRef}>
    <p className="ib-instruction"><Layers3 size={16} aria-hidden="true" />{t(lang, 'interactivePage.chooseATopicToExplore')}</p>
    <div className="ib-tabs-card">
      <div className="ib-tab-list" role="tablist" aria-label={title} aria-orientation="horizontal" ref={tabListRef}>
        <span className="ib-tab-indicator" ref={indicatorRef} aria-hidden="true" />
        {items.map((item, index) => {
          const Icon = TAB_ICONS[index % TAB_ICONS.length];
          return <button key={item.id} type="button" role="tab" id={`${uid}-tab-${index}`}
            ref={node => { tabs.current[index] = node; }} aria-selected={active === index} aria-controls={`${uid}-panel-${index}`}
            tabIndex={active === index ? 0 : -1} onClick={() => setActive(index)} onKeyDown={event => navigate(event, index)}>
            <span className="ib-tab-icon" aria-hidden="true"><Icon size={16} /></span><span className="ib-tab-label">{item.title}</span>
          </button>;
        })}
      </div>
      <div className="ib-tab-panel-wrap" ref={panelWrapRef}>
        {items.map((item, index) => {
          const Icon = TAB_ICONS[index % TAB_ICONS.length];
          const next = items[index + 1];
          return <div key={item.id} ref={node => { panels.current[index] = node; }} className="ib-tab-panel" role="tabpanel"
            id={`${uid}-panel-${index}`} aria-labelledby={`${uid}-tab-${index}`} hidden={index !== 0} tabIndex={0}>
            <div className="ib-tab-layout">
              <div className="ib-tab-main">
                <span className="ib-tab-badge" data-tab-reveal><b>{String(index + 1).padStart(2, '0')}</b>{t(lang, 'interactivePage.topic')} {index + 1} / {items.length}</span>
                <h3 className="ib-tab-title" data-tab-reveal>{item.title}</h3>
                <div data-tab-reveal><SafeText text={item.body} className="ib-prose ib-tab-body" /></div>
              </div>
              <aside className="ib-tab-aside" data-tab-reveal>
                <span className="ib-tab-art" aria-hidden="true"><Icon size={26} /></span>
                <div className="ib-tab-steps" aria-hidden="true">
                  {items.map((step, stepIndex) => <span key={step.id} className={stepIndex <= index ? 'is-done' : undefined} />)}
                </div>
                <p className="ib-tab-aside-label">{next
                  ? <>{t(lang, 'interactivePage.upNext')} · <strong>{next.title}</strong></>
                  : t(lang, 'interactivePage.youHaveExploredAllTopics', { count })}</p>
                {items.length > 1 && <button type="button" className="ib-tab-next" onClick={() => select(next ? index + 1 : 0)}>
                  <span>{next ? t(lang, 'interactivePage.nextTopic') : t(lang, 'interactivePage.startOver')}</span>
                  {next ? <ArrowRight size={16} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}
                </button>}
              </aside>
            </div>
          </div>;
        })}
      </div>
    </div>
  </div>;
}

function Carousel({ items, title, lang }: { items: Item[]; title: string; lang: Lang }) {
  const [active, setActive] = useState(0);
  const [direction, setDirection] = useState(1);
  const [previous, setPrevious] = useState<Item | null>(null);
  const pointer = useRef<{ x: number; y: number; id: number } | null>(null);
  const uid = useId();
  const current = items[active];
  // Belt-and-suspenders cleanup: the CSS animationend handler below is the normal path, but it
  // never fires under prefers-reduced-motion (animation:none) or if the browser drops the event,
  // which would otherwise leave `previous` set forever and permanently lock out further clicks.
  useEffect(() => {
    if (!previous) return;
    const timer = setTimeout(() => setPrevious(value => value?.id === previous.id ? null : value), 400);
    return () => clearTimeout(timer);
  }, [previous]);

  function go(index: number) {
    if (previous) return; // ignore clicks while the current slide transition is still animating out
    const next = Math.max(0, Math.min(items.length - 1, index));
    if (next === active) return;
    setDirection(next > active ? 1 : -1); setPrevious(current); setActive(next);
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    let next: number;
    if (event.key === 'ArrowRight') next = active + 1;
    else if (event.key === 'ArrowLeft') next = active - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault(); event.stopPropagation(); go(next);
  }
  function swipe(event: PointerEvent<HTMLDivElement>) {
    const start = pointer.current; pointer.current = null;
    if (!start || start.id !== event.pointerId || window.getSelection()?.toString()) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(active + (dx < 0 ? 1 : -1));
  }
  if (!current) return null;
  const position = t(lang, 'interactivePage.itemOf', { value: active + 1, length: items.length });
  return <section className="ib-interaction ib-carousel" aria-roledescription={t(lang, 'interactivePage.carousel')}
    aria-label={title} data-learning-interaction onKeyDown={keyboard}>
    <p className="ib-instruction">{t(lang, 'interactivePage.moveAtYourOwnPaceUsing')}</p>
    <div className="ib-carousel-stage" onPointerDown={event => {
      if (event.isPrimary && event.button === 0) pointer.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    }} onPointerUp={swipe} onPointerCancel={() => { pointer.current = null; }}>
      {previous && <div className={'ib-carousel-slide ib-carousel-outgoing ' + (direction > 0 ? 'ib-slide-forward' : 'ib-slide-backward')} key={'previous-' + previous.id}
        aria-hidden="true" onAnimationEnd={event => { if (event.target === event.currentTarget) setPrevious(value => value?.id === previous.id ? null : value); }}>
        <span className="ib-tab-badge"><b>{String(active).padStart(2, '0')}</b>{t(lang, 'interactivePage.step')} {active} / {items.length}</span>
        <h3 className="ib-carousel-title">{previous.title}</h3><SafeText text={previous.body} className="ib-prose ib-carousel-body" />
      </div>}
      <div className={'ib-carousel-slide ' + (direction > 0 ? 'ib-slide-forward' : 'ib-slide-backward')} key={current.id} role="group" aria-roledescription={t(lang, 'interactivePage.slide')} aria-label={position}>
        <span className="ib-tab-badge"><b>{String(active + 1).padStart(2, '0')}</b>{t(lang, 'interactivePage.step')} {active + 1} / {items.length}</span>
        <h3 className="ib-carousel-title" id={`${uid}-title`}>{current.title}</h3><SafeText text={current.body} className="ib-prose ib-carousel-body" />
      </div>
    </div>
    <div className="ib-carousel-controls">
      <button type="button" className="ib-arrow" disabled={active === 0 || !!previous} onClick={() => go(active - 1)} aria-label={t(lang, 'interactivePage.previousItem')}><ArrowLeft size={20} aria-hidden="true" /></button>
      <span className="ib-carousel-position" aria-hidden="true">{active + 1}<span> / {items.length}</span></span>
      <button type="button" className="ib-arrow" disabled={active === items.length - 1 || !!previous} onClick={() => go(active + 1)} aria-label={t(lang, 'interactivePage.nextItem')}><ArrowRight size={20} aria-hidden="true" /></button>
    </div>
    <div className="ib-carousel-dots" role="group" aria-label={t(lang, 'interactivePage.chooseAnItem')}>
      {items.map((item, index) => <button key={item.id} type="button" disabled={!!previous} aria-current={active === index ? 'true' : undefined}
        aria-label={t(lang, 'interactivePage.showItem', { value: index + 1 })} onClick={() => go(index)}><span /></button>)}
    </div>
    <p className="ib-sr-only" aria-live="polite" aria-atomic="true">{position} : {current.title}</p>
  </section>;
}

