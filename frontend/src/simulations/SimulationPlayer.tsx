import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Award, Check, CircleCheck, CircleX, Lightbulb, Play, RotateCcw, ShieldCheck, TriangleAlert, Users, X } from 'lucide-react';
import { api, ApiError } from '../api';
import { categoryLabel, t } from '../i18n';
import type { Lang, ModuleDetail, SimAction, SimDecision, SimulationIntro, SimulationState, SimVerdict } from '../types';
import { useContentLang } from '../contentLanguage';
import { useEnterAnimation, useStaggerReveal } from '../animations';
import { Badge, Button, ButtonLink, Card, ErrorNotice, IconTile, LoadingState, ProgressBar, StatusBadge, type Tone } from '../components/ui';
import { CourseHeroHeader, LearningProgressCard, ModuleStepItem, UserAvatar } from '../components/shared';
import { ENGINES, engineIcon, engineLabel } from './engines';
import './simulations.css';

const VERDICT: Record<SimVerdict, { tone: Tone; icon: typeof Check; key: 'simulations.verdict.good' | 'simulations.verdict.risky' | 'simulations.verdict.bad' }> = {
  good: { tone: 'success', icon: Check, key: 'simulations.verdict.good' },
  risky: { tone: 'warning', icon: TriangleAlert, key: 'simulations.verdict.risky' },
  bad: { tone: 'danger', icon: X, key: 'simulations.verdict.bad' },
};

export type Played = { state: SimulationState; completion: number };

/** A simulation run, whatever feeds it (learner API or studio preview): briefing, steps, consequence of each
 *  decision, then the debrief. `act` and `restart` call the server, which grades every decision. */
export function SimulationRun({ intro, initial, completion, threshold, lang, act, restart, backHref, preview }: {
  intro: SimulationIntro; initial: SimulationState; completion: number; threshold?: number; lang: Lang;
  act: (action: SimAction, node: string) => Promise<Played | null>; restart: () => Promise<Played | null>; backHref?: string; preview?: boolean;
}) {
  const [shown, setShown] = useState(initial), [latest, setLatest] = useState<Played | null>(null), [pct, setPct] = useState(completion);
  const [started, setStarted] = useState(initial.decisions.length > 0 || initial.finished), [busy, setBusy] = useState(false);
  const pending = latest ? latest.state.decisions[latest.state.decisions.length - 1] : null;
  const top = useRef<HTMLDivElement>(null);
  const Engine = ENGINES[intro.engine];

  async function play(action: SimAction) {
    if (busy || pending || shown.node.kind !== 'step') return;
    setBusy(true);
    try { const played = await act(action, shown.node.id); if (played) { setLatest(played); setPct(played.completion); } }
    finally { setBusy(false); }
  }
  function next() {
    if (!latest) return;
    setShown(latest.state); setLatest(null);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
  async function again() {
    setBusy(true);
    try { const played = await restart(); if (played) { setShown(played.state); setLatest(null); setPct(played.completion); setStarted(true); } }
    finally { setBusy(false); }
  }

  const steps = shown.decisions;
  const current = shown.node.kind === 'step' ? shown.node : null;
  return <div className="lesson-layout sim-layout" ref={top}>
    <aside className="lesson-outline" aria-label={t(lang, 'simulations.journey')}>
      <LearningProgressCard value={pct} label={t(lang, 'progress')}
        caption={t(lang, 'simulations.decisionsTaken', { count: steps.length + (pending ? 1 : 0) })} />
      <div className="lesson-outline-steps">
        <h2>{t(lang, 'simulations.journey')}</h2>
        <ol className="ui-steps">
          {steps.map((decision, index) => <ModuleStepItem key={decision.action_id} index={index} state="done"
            title={decision.node_title || t(lang, 'simulations.step', { number: index + 1 })} />)}
          {current && started && <ModuleStepItem index={steps.length} state={pending ? 'done' : 'current'}
            title={current.title || t(lang, 'simulations.step', { number: steps.length + 1 })} />}
          <ModuleStepItem index={steps.length + 1} kind="result" title={t(lang, 'simulations.debrief')} state={shown.finished ? 'current' : 'upcoming'} attempted={shown.finished} />
        </ol>
      </div>
      {threshold != null && <p className="ui-info-note"><ShieldCheck size={16} aria-hidden="true" /><span>{t(lang, 'requiredScore', { score: threshold })}</span></p>}
    </aside>
    <section className="lesson-workspace sim-workspace">
      {preview && <p className="ce-preview-banner">{t(lang, 'studio.authorPreviewNoProgressRecorded')}</p>}
      {!Engine ? <Card padding="md"><p>{t(lang, 'simulations.engineUnavailable', { engine: engineLabel(intro.engine, lang) })}</p></Card>
        : !started ? <Briefing intro={intro} lang={lang} onStart={() => setStarted(true)} />
        : shown.finished ? <Debrief state={shown} lang={lang} busy={busy} onRestart={() => void again()} backHref={backHref} />
        : current && <Stage key={current.id}>
          <Engine intro={intro} node={current} history={steps} pending={pending} busy={busy} lang={lang} onAct={action => void play(action)} />
          {pending && latest && <Consequence decision={pending} engine={intro.engine} finished={latest.state.finished} lang={lang} onContinue={next} />}
        </Stage>}
    </section>
  </div>;
}

function Stage({ children }: { children: React.ReactNode }) {
  const ref = useEnterAnimation<HTMLDivElement>(true, 'rise');
  return <div className="sim-stage" ref={ref}>{children}</div>;
}

function Briefing({ intro, lang, onStart }: { intro: SimulationIntro; lang: Lang; onStart: () => void }) {
  const ref = useEnterAnimation<HTMLDivElement>(true, 'rise');
  const Icon = engineIcon(intro.engine);
  return <div ref={ref}><Card padding="lg" className="sim-briefing">
    <div className="sim-briefing-head"><IconTile icon={Icon} size="lg" /><div><p className="ui-eyebrow">{t(lang, 'simulations.briefing')}</p><h2>{intro.context.title}</h2></div></div>
    <p className="sim-briefing-body">{intro.context.body}</p>
    {intro.actors.length > 0 && <section className="sim-cast" aria-label={t(lang, 'simulations.cast')}>
      <h3><Users size={15} aria-hidden="true" />{t(lang, 'simulations.cast')}</h3>
      <ul>{intro.actors.map(actor => <li key={actor.id}><UserAvatar name={actor.name} seed={actor.avatar_seed} size="sm" /><span><strong>{actor.name}</strong>{actor.role && <small>{actor.role}</small>}</span></li>)}</ul>
    </section>}
    <p className="ui-info-note"><Lightbulb size={16} aria-hidden="true" /><span>{t(lang, 'simulations.briefingRule')}</span></p>
    <div className="sim-briefing-actions"><Button variant="primary" icon={Play} onClick={onStart}>{t(lang, 'simulations.start')}</Button></div>
  </Card></div>;
}

/** What the decision caused. In a chat, its replies already appear in the conversation. */
function Consequence({ decision, engine, finished, lang, onContinue }: { decision: SimDecision; engine: string; finished: boolean; lang: Lang; onContinue: () => void }) {
  const ref = useEnterAnimation<HTMLElement>(true, 'rise');
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { button.current?.focus({ preventScroll: true }); ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const verdict = VERDICT[decision.verdict];
  return <section ref={ref} className={'sim-consequence ui-tone-' + verdict.tone} role="status" aria-labelledby="sim-consequence-title">
    <header><IconTile icon={verdict.icon} tone={verdict.tone} />
      <div><p className="ui-eyebrow">{t(lang, 'simulations.consequence')}</p><h3 id="sim-consequence-title">{t(lang, verdict.key)}</h3></div>
      {decision.critical && <Badge tone="danger" icon={TriangleAlert}>{t(lang, 'simulations.critical')}</Badge>}</header>
    <p className="sim-you-chose">{t(lang, 'simulations.yourChoice')} <strong>{decision.label}</strong></p>
    {decision.consequence.body && <p>{decision.consequence.body}</p>}
    {engine !== 'chat_simulation' && decision.consequence.events.map(event => <p key={event.id} className="sim-consequence-event">{event.body}</p>)}
    <div className="sim-consequence-actions"><Button ref={button} variant="primary" iconRight={ArrowRight} onClick={onContinue}>{finished ? t(lang, 'simulations.seeDebrief') : t(lang, 'simulations.continue')}</Button></div>
  </section>;
}

function Debrief({ state, lang, busy, onRestart, backHref }: { state: SimulationState; lang: Lang; busy: boolean; onRestart: () => void; backHref?: string }) {
  const list = useStaggerReveal<HTMLOListElement>([state.decisions.length]);
  const ref = useEnterAnimation<HTMLDivElement>(true, 'rise');
  const end = state.node.kind === 'end' ? state.node : null, result = state.result;
  const passed = result ? result.passed : end?.outcome === 'success';
  return <div ref={ref}><Card padding="lg" className="sim-debrief">
    <header className="sim-debrief-head">
      <IconTile icon={passed ? CircleCheck : CircleX} tone={passed ? 'success' : 'danger'} size="lg" />
      <div><p className="ui-eyebrow">{t(lang, 'simulations.debrief')}</p><h2>{end?.title || t(lang, 'simulations.debrief')}</h2></div>
      <StatusBadge tone={passed ? 'success' : 'danger'}>{t(lang, passed ? 'simulations.passed' : 'simulations.failed')}</StatusBadge>
    </header>
    {result?.passed && <p className="sim-badge-earned"><Award size={17} aria-hidden="true" />{t(lang, 'simulations.badgeEarned')}</p>}
    {end?.body && <p className="sim-debrief-body">{end.body}</p>}
    {result && <div className="sim-score">
      <div><span>{t(lang, 'simulations.score')}</span><strong>{Math.round(result.score)}<small>%</small></strong></div>
      <ProgressBar value={result.score} label={t(lang, 'simulations.score')} tone={passed ? 'success' : 'danger'} size="md" animate />
      <p>{t(lang, 'requiredScore', { score: result.threshold })}{result.critical ? ' · ' + t(lang, 'simulations.criticalFails') : ''}</p>
    </div>}
    <section className="sim-review" aria-labelledby="sim-review-title">
      <h3 id="sim-review-title">{t(lang, 'simulations.yourDecisions')}</h3>
      <ol ref={list}>{state.decisions.map((decision, index) => {
        const verdict = VERDICT[decision.verdict];
        return <li key={decision.action_id} className={'sim-review-item ui-tone-' + verdict.tone}>
          <span className="sim-review-marker"><verdict.icon size={14} aria-hidden="true" /></span>
          <div><div className="sim-review-head"><small>{decision.node_title || t(lang, 'simulations.step', { number: index + 1 })}</small>
            <Badge tone={verdict.tone}>{t(lang, verdict.key)}</Badge>{decision.critical && <Badge tone="danger">{t(lang, 'simulations.critical')}</Badge>}</div>
            <strong>{decision.label}</strong>
            {decision.consequence.body && <p>{decision.consequence.body}</p>}
            {decision.verdict !== 'good' && decision.best_label && decision.best_label !== decision.label && <p className="sim-best">{t(lang, 'simulations.bestOption')} <strong>{decision.best_label}</strong></p>}
          </div>
        </li>;
      })}</ol>
    </section>
    {state.debrief && (state.debrief.body || state.debrief.takeaways.length > 0) && <section className="sim-takeaways" aria-labelledby="sim-takeaways-title">
      <h3 id="sim-takeaways-title"><Lightbulb size={16} aria-hidden="true" />{state.debrief.title || t(lang, 'simulations.remember')}</h3>
      {state.debrief.body && <p>{state.debrief.body}</p>}
      <ul>{state.debrief.takeaways.map((item, index) => <li key={index}><CircleCheck size={16} aria-hidden="true" />{item}</li>)}</ul>
    </section>}
    <div className="sim-debrief-actions">
      <Button variant="primary" icon={RotateCcw} loading={busy} onClick={onRestart}>{t(lang, 'simulations.playAgain')}</Button>
      {backHref && <ButtonLink href={backHref}>{t(lang, 'simulations.backToSimulations')}</ButtonLink>}
    </div>
  </Card></div>;
}

/** Learner page of a simulation module (#/simulations/:moduleId). */
export function SimulationPage({ id, lang, onSessionExpired }: { id: number; lang: Lang; onSessionExpired: () => void }) {
  const contentLang = useContentLang();
  const [module, setModule] = useState<ModuleDetail | null>(null), [error, setError] = useState<unknown>(null), [refresh, setRefresh] = useState(0);
  const moduleRef = useRef<ModuleDetail | null>(null); moduleRef.current = module;
  useEffect(() => {
    const controller = new AbortController();
    setModule(null); setError(null);
    api.module(id, contentLang, controller.signal).then(data => {
      if (data.type !== 'simulation') { location.replace('#/modules/' + id); return; }
      setModule(data);
    }).catch(err => {
      if (err?.name === 'AbortError') return;
      if (err instanceof ApiError && err.status === 401) onSessionExpired(); else setError(err);
    });
    return () => controller.abort();
  }, [id, contentLang, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  function failed(err: unknown) { if (err instanceof ApiError && err.status === 401) onSessionExpired(); else setError(err); return null; }
  async function act(action: SimAction, node: string): Promise<Played | null> {
    const current = moduleRef.current; if (!current) return null;
    try {
      const response = await api.simulationAct(current.id, { version: current.version, revision: current.progress.revision, node_id: node, action_id: action.id }, contentLang);
      setModule({ ...current, progress: response.progress, simulation: response.simulation });
      setError(null);
      return { state: response.simulation, completion: response.progress.completion_pct };
    } catch (err) { return failed(err); }
  }
  async function restart(): Promise<Played | null> {
    const current = moduleRef.current; if (!current) return null;
    try {
      const response = await api.simulationRestart(current.id, { version: current.version, revision: current.progress.revision }, contentLang);
      setModule({ ...current, progress: response.progress, simulation: response.simulation });
      setError(null);
      return { state: response.simulation, completion: response.progress.completion_pct };
    } catch (err) { return failed(err); }
  }

  const back = <a className="back-link" href="#/simulations">{t(lang, 'simulations.backToSimulations')}</a>;
  if (!module) return error != null ? <>{back}<ErrorNotice error={error} lang={lang}><Button size="sm" onClick={() => setRefresh(n => n + 1)}>{t(lang, 'retry')}</Button></ErrorNotice></>
    : <LoadingState label={t(lang, 'loading')} />;
  const intro = module.content as SimulationIntro;
  return <div className="lesson sim-page">
    <CourseHeroHeader lang={lang} backHref="#/simulations" backLabel={t(lang, 'simulations.backToSimulations')}
      courseTitle={module.course_title} moduleTitle={module.title} description={module.description || undefined}
      category={module.category} categoryLabel={categoryLabel(module.category, lang)}
      typeLabel={engineLabel(intro.engine, lang)} typeIcon={engineIcon(intro.engine)} icon={engineIcon(intro.engine)} minutes={module.estimated_minutes} />
    {error != null && <ErrorNotice error={error} lang={lang} lesson><Button size="sm" onClick={() => setRefresh(n => n + 1)}>{t(lang, 'reload')}</Button></ErrorNotice>}
    <SimulationRun key={module.version} intro={intro} initial={module.simulation!} completion={module.progress.completion_pct} threshold={module.threshold}
      lang={lang} act={act} restart={restart} backHref="#/simulations" />
  </div>;
}
