import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, BatteryFull, Bell, ChevronLeft, Crosshair, GitBranch, Globe, Inbox, Link2, Lock, Mail, MessagesSquare, Paperclip, RotateCw, SignalHigh, Smartphone, Wifi, type LucideIcon } from 'lucide-react';
import type { Lang, SimAction, SimActor, SimDecision, SimEvent, SimNode, SimulationEngine, SimulationIntro } from '../types';
import { prefersReducedMotion, useEnterAnimation } from '../animations';
import { Button, cx } from '../components/ui';
import { UserAvatar } from '../components/shared';
import { t, tOr } from '../i18n';

export type StepNode = Extract<SimNode, { kind: 'step' }>;
/** What every engine receives: the briefing (cast), the current step, the decisions already taken (a chat
 *  shows the whole conversation), the decision just taken (shown until the learner continues) and `onAct`. */
export type EngineProps = {
  intro: SimulationIntro; node: StepNode; history: SimDecision[]; pending: SimDecision | null;
  busy: boolean; lang: Lang; onAct: (action: SimAction) => void;
};

const ENGINE_ICONS: Partial<Record<SimulationEngine, LucideIcon>> = { chat_simulation: MessagesSquare, phishing_email: Mail, sms_simulation: Smartphone, fake_login: Globe, branching_scenario: GitBranch };
export const engineIcon = (engine: SimulationEngine) => ENGINE_ICONS[engine] || Crosshair;
export const engineLabel = (engine: SimulationEngine, lang: Lang) => tOr(lang, `simulations.engine.${engine}`, engine);

/** Shows the step's events one after the other (typing pause for messages), all at once under reduced motion. */
function useSequence(events: SimEvent[], resetKey: string) {
  const instant = prefersReducedMotion();
  const [shown, setShown] = useState(instant ? events.length : 0);
  useEffect(() => { setShown(instant ? events.length : 0); }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (shown >= events.length) return;
    const timer = window.setTimeout(() => setShown(count => count + 1), Math.min(events[shown].delay_ms, shown ? 1800 : 700));
    return () => window.clearTimeout(timer);
  }, [shown, events]);
  return { shown, typing: shown < events.length && events[shown].type === 'message', done: shown >= events.length, skip: () => setShown(events.length) };
}

/** Keeps a conversation scrolled to its latest message, like a real chat or phone. */
function useStickToBottom<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T | null>(null);
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

const actorOf = (intro: SimulationIntro, event: SimEvent) => intro.actors.find(actor => actor.id === event.actor_id) || null;

/** One event of a scene: a message bubble, an alert, a narration line or an email card. */
export function SimEventView({ event, actor, lang, hotspots, onAct, onHover, busy }: {
  event: SimEvent; actor: SimActor | null; lang: Lang;
  hotspots?: Map<string, SimAction>; onAct?: (action: SimAction) => void; onHover?: (url: string | null) => void; busy?: boolean;
}) {
  const ref = useEnterAnimation<HTMLLIElement>(true, 'rise');
  if (event.type === 'alert') return <li ref={ref} className="sim-alert" role="note"><AlertTriangle size={17} aria-hidden="true" /><p>{event.body}</p></li>;
  if (event.type === 'narration') return <li ref={ref} className="sim-narration"><p>{event.body}</p></li>;
  if (event.type === 'notification') return <li ref={ref} className="sim-notification" role="note">
    <span className="sim-notification-icon" aria-hidden="true"><Bell size={15} /></span>
    <div>{event.subject && <strong>{event.subject}</strong>}<p>{event.body}</p></div>
  </li>;
  if (event.type === 'email') return <li ref={ref} className="sim-event-email"><EmailCard event={event} actor={actor} lang={lang} hotspots={hotspots} onAct={onAct} onHover={onHover} busy={busy} /></li>;
  return <li ref={ref} className="sim-message">
    {actor ? <UserAvatar name={actor.name} seed={actor.avatar_seed} size="sm" /> : <span className="sim-message-system" aria-hidden="true" />}
    <div className="sim-bubble">{actor && <strong>{actor.name}</strong>}<p>{event.body}</p></div>
  </li>;
}

/** The learner's own move in a conversation: what they did, revealed with its verdict once played. */
function MoveLine({ decision, lang }: { decision: SimDecision; lang: Lang }) {
  const ref = useEnterAnimation<HTMLLIElement>(true, 'rise');
  return <li ref={ref} className={cx('sim-move', 'is-' + decision.verdict)}>
    <span className="sim-move-label">{t(lang, 'simulations.you')}</span><p>{decision.label}</p>
  </li>;
}

function Typing({ actor, lang }: { actor: SimActor | null; lang: Lang }) {
  return <li className="sim-message sim-typing" aria-label={t(lang, 'simulations.typing', { name: actor?.name || '' })}>
    {actor ? <UserAvatar name={actor.name} seed={actor.avatar_seed} size="sm" /> : <span className="sim-message-system" aria-hidden="true" />}
    <div className="sim-bubble"><span className="sim-dots" aria-hidden="true"><i /><i /><i /></span></div>
  </li>;
}

/** Buttons for the step's choice actions (hotspots are played from the scene itself). */
export function ChoiceList({ actions, lang, busy, chosen, onAct, title, sceneHotspots = false }: {
  actions: SimAction[]; lang: Lang; busy: boolean; chosen: string | null; onAct: (action: SimAction) => void; title?: ReactNode;
  /** The scene renders the hotspots (email): list only the choices. Elsewhere a hotspot is shown as a button. */
  sceneHotspots?: boolean;
}) {
  const choices = actions.filter(action => action.kind === 'choice' || !sceneHotspots);
  if (!choices.length) return null;
  return <div className="sim-choices" role="group" aria-label={t(lang, 'simulations.whatDoYouDo')}>
    <p className="sim-choices-title">{title || t(lang, 'simulations.whatDoYouDo')}</p>
    <ol>{choices.map((action, index) => <li key={action.id}>
      <button type="button" className={cx('sim-choice', chosen === action.id && 'is-chosen')} disabled={busy || chosen !== null} aria-pressed={chosen === action.id}
        onClick={() => onAct(action)}><span className="sim-choice-key" aria-hidden="true">{String.fromCharCode(65 + index)}</span><span>{action.label}</span></button>
    </li>)}</ol>
  </div>;
}

/** Chat (team messaging, interpreted in the Waresens style): the full conversation, then reply choices. */
export function ChatEngine({ intro, node, history, pending, busy, lang, onAct }: EngineProps) {
  const sequence = useSequence(node.events, node.id);
  const speaker = node.events.map(event => actorOf(intro, event)).find(Boolean) || intro.actors[0] || null;
  const thread = useStickToBottom<HTMLOListElement>([sequence.shown, pending, history.length]);
  const next = node.events[sequence.shown];
  return <div className="sim-frame sim-chat">
    <header className="sim-frame-bar">
      {speaker && <UserAvatar name={speaker.name} seed={speaker.avatar_seed} size="sm" />}
      <div><strong>{speaker?.name || engineLabel(intro.engine, lang)}</strong>{speaker?.role && <small>{speaker.role}</small>}</div>
      <span className="sim-presence"><i aria-hidden="true" />{t(lang, 'simulations.online')}</span>
    </header>
    <ol className="sim-thread" aria-live="polite" ref={thread}>
      {history.map(decision => <Turn key={decision.action_id} decision={decision} intro={intro} lang={lang} />)}
      {node.events.slice(0, sequence.shown).map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}
      {sequence.typing && next && <Typing actor={actorOf(intro, next)} lang={lang} />}
      {pending && <><MoveLine decision={pending} lang={lang} />
        {pending.consequence.events.map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}</>}
    </ol>
    <div className="sim-composer">
      {sequence.done ? <ChoiceList actions={node.actions} lang={lang} busy={busy} chosen={pending?.action_id ?? null} onAct={onAct} title={t(lang, 'simulations.yourReply')} />
        : <button type="button" className="sim-skip" onClick={sequence.skip}>{t(lang, 'simulations.showAll')}</button>}
    </div>
  </div>;
}

/** A past step of a conversation: its messages, the learner's move and the replies it triggered. */
function Turn({ decision, intro, lang }: { decision: SimDecision; intro: SimulationIntro; lang: Lang }) {
  return <>
    {decision.events.map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}
    <MoveLine decision={decision} lang={lang} />
    {decision.consequence.events.map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}
  </>;
}

/** Email reading pane. The sender, links and attachments are buttons when the step lets the learner act on
 *  them; a link only ever shows its real destination (status bar), it never navigates. */
function EmailCard({ event, actor, lang, hotspots, onAct, onHover, busy }: {
  event: SimEvent; actor: SimActor | null; lang: Lang; hotspots?: Map<string, SimAction>; onAct?: (action: SimAction) => void;
  onHover?: (url: string | null) => void; busy?: boolean;
}) {
  const spot = (target: string) => hotspots?.get(target);
  const play = (target: string) => { const action = spot(target); if (action && onAct && !busy) onAct(action); };
  const sender = spot('sender');
  return <div className="sim-mail-card">
    <h3>{event.subject}</h3>
    <div className="sim-mail-from">
      <UserAvatar name={actor?.name || event.from_address || '?'} seed={actor?.avatar_seed} size="sm" />
      <div><strong>{actor?.name}</strong>
        {sender ? <button type="button" className="sim-hotspot" disabled={busy} title={sender.label} aria-label={sender.label} onClick={() => play('sender')}>{'<' + event.from_address + '>'}</button>
          : event.from_address && <span>{'<' + event.from_address + '>'}</span>}</div>
      <small>{t(lang, 'simulations.toMe')}</small>
    </div>
    <div className="sim-mail-body">{event.body.split('\n').map((line, index) => line ? <p key={index}>{line}</p> : <br key={index} />)}</div>
    {event.links?.length ? <div className="sim-mail-links">{event.links.map(link => {
      const action = spot(link.id);
      return <button key={link.id} type="button" className="sim-link" disabled={busy || !action} aria-label={action?.label || link.label}
        onMouseEnter={() => onHover?.(link.url)} onMouseLeave={() => onHover?.(null)} onFocus={() => onHover?.(link.url)} onBlur={() => onHover?.(null)}
        onClick={() => play(link.id)}>{link.label}</button>;
    })}</div> : null}
    {event.attachments?.length ? <ul className="sim-mail-files">{event.attachments.map(file => {
      const action = spot(file.id);
      return <li key={file.id}><button type="button" className="sim-file" disabled={busy || !action} aria-label={action?.label || file.name} onClick={() => play(file.id)}>
        <Paperclip size={15} aria-hidden="true" />{file.name}</button></li>;
    })}</ul> : null}
  </div>;
}

/** Mail client: a short inbox, the reading pane with clickable clues, a status bar and mail actions. Steps
 *  without an email (what happens after a click) are told as a scene. */
export function EmailEngine(props: EngineProps) {
  const { intro, node, pending, busy, lang, onAct } = props;
  const [hover, setHover] = useState<string | null>(null);
  const email = node.events.find(event => event.type === 'email');
  if (!email) return <StoryEngine {...props} />;
  const hotspots = new Map(node.actions.filter(action => action.kind === 'hotspot' && action.target).map(action => [action.target!, action]));
  const actor = actorOf(intro, email);
  const others = node.events.filter(event => event !== email);
  return <div className="sim-frame sim-mail">
    <header className="sim-frame-bar"><Inbox size={17} aria-hidden="true" /><div><strong>{t(lang, 'simulations.inbox')}</strong></div></header>
    <div className="sim-mail-layout">
      <aside className="sim-mail-list" aria-label={t(lang, 'simulations.inbox')}>
        <div className="sim-mail-item is-selected"><strong>{actor?.name || email.from_address}</strong><span>{email.subject}</span><small>{email.body.slice(0, 80)}</small></div>
      </aside>
      <div className="sim-mail-reader">
        <p className="sim-hint">{t(lang, 'simulations.inspectHint')}</p>
        <ol className="sim-scene"><SimEventView event={email} actor={actor} lang={lang} hotspots={hotspots} onAct={onAct} onHover={setHover} busy={busy || pending !== null} />
          {others.map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}</ol>
        <ChoiceList actions={node.actions} lang={lang} busy={busy} chosen={pending?.action_id ?? null} onAct={onAct} sceneHotspots />
      </div>
    </div>
    <footer className="sim-statusbar" aria-live="polite">{hover ? <><span>{t(lang, 'simulations.linkDestination')}</span><code>{hover}</code></> : t(lang, 'simulations.hoverHint')}</footer>
  </div>;
}

/** Branching scenario: the scene of the current step told as a story, then the decisions. */
export function StoryEngine({ intro, node, pending, busy, lang, onAct }: EngineProps) {
  const sequence = useSequence(node.events, node.id);
  return <div className="sim-frame sim-story">
    <ol className="sim-scene" aria-live="polite">
      {node.events.slice(0, sequence.shown).map(event => <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />)}
    </ol>
    {sequence.done ? <ChoiceList actions={node.actions} lang={lang} busy={busy} chosen={pending?.action_id ?? null} onAct={onAct} />
      : <button type="button" className="sim-skip" onClick={sequence.skip}>{t(lang, 'simulations.showAll')}</button>}
  </div>;
}

/** One text message on the phone. Its links are buttons when the step lets the learner act on them; their real
 *  destination shows in the preview line, they never open. */
function SmsBubble({ event, actor, lang, hotspots, onAct, onHover, busy }: {
  event: SimEvent; actor: SimActor | null; lang: Lang; hotspots: Map<string, SimAction>; onAct: (action: SimAction) => void;
  onHover: (url: string | null) => void; busy: boolean;
}) {
  const ref = useEnterAnimation<HTMLLIElement>(true, 'rise');
  return <li ref={ref} className="sim-sms">
    <div className="sim-sms-bubble">
      <p>{event.body}</p>
      {event.links?.map(link => {
        const action = hotspots.get(link.id);
        return <button key={link.id} type="button" className="sim-sms-link" disabled={busy || !action} aria-label={action?.label || link.label}
          onMouseEnter={() => onHover(link.url)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(link.url)} onBlur={() => onHover(null)}
          onClick={() => { if (action && !busy) onAct(action); }}><Link2 size={14} aria-hidden="true" />{link.label}</button>;
      })}
    </div>
    {actor && <span className="sim-sms-meta">{t(lang, 'simulations.textMessage')}</span>}
  </li>;
}

/** Phone (text messages and system notifications): smishing, MFA fatigue. The sender and the links of a message
 *  are clickable clues; the conversation keeps the earlier steps and the learner's own moves. */
export function SmsEngine({ intro, node, history, pending, busy, lang, onAct }: EngineProps) {
  const sequence = useSequence(node.events, node.id);
  const [hover, setHover] = useState<string | null>(null);
  const hotspots = new Map(node.actions.filter(action => action.kind === 'hotspot' && action.target).map(action => [action.target!, action]));
  const all = [...history.flatMap(decision => [...decision.events, ...decision.consequence.events]), ...node.events];
  const sender = all.filter(event => event.type === 'sms').map(event => actorOf(intro, event)).find(Boolean) || null;
  const senderAction = hotspots.get('sender'), locked = busy || pending !== null;
  const thread = useStickToBottom<HTMLOListElement>([sequence.shown, pending, history.length]);
  const render = (event: SimEvent, live: boolean) => event.type === 'sms'
    ? <SmsBubble key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} hotspots={live ? hotspots : new Map()} onAct={onAct} onHover={setHover} busy={locked || !live} />
    : <SimEventView key={event.id} event={event} actor={actorOf(intro, event)} lang={lang} />;
  return <div className="sim-phone-stage">
    <div className="sim-phone">
      <div className="sim-phone-status" aria-hidden="true"><span /><span><SignalHigh size={13} /><Wifi size={13} /><BatteryFull size={15} /></span></div>
      <header className="sim-phone-head">
        <ChevronLeft size={18} aria-hidden="true" />
        {sender && <UserAvatar name={sender.name} seed={sender.avatar_seed} size="sm" />}
        <div>{senderAction ? <button type="button" className="sim-hotspot sim-phone-sender" disabled={locked} aria-label={senderAction.label} title={senderAction.label}
            onClick={() => onAct(senderAction)}>{sender?.name || t(lang, 'simulations.unknownSender')}</button>
          : <strong>{sender?.name || t(lang, 'simulations.unknownSender')}</strong>}
          {sender?.role && <small>{sender.role}</small>}</div>
      </header>
      <ol className="sim-phone-thread" aria-live="polite" ref={thread}>
        {history.map(decision => <PhoneTurn key={decision.action_id} decision={decision} render={render} lang={lang} />)}
        {node.events.slice(0, sequence.shown).map(event => render(event, true))}
        {pending && <><MoveLine decision={pending} lang={lang} />{pending.consequence.events.map(event => render(event, false))}</>}
      </ol>
      <footer className="sim-phone-preview" aria-live="polite">{hover ? <><span>{t(lang, 'simulations.linkDestination')}</span><code>{hover}</code></> : t(lang, 'simulations.smsHint')}</footer>
    </div>
    {sequence.done ? <ChoiceList actions={node.actions} lang={lang} busy={busy} chosen={pending?.action_id ?? null} onAct={onAct} sceneHotspots />
      : <button type="button" className="sim-skip" onClick={sequence.skip}>{t(lang, 'simulations.showAll')}</button>}
  </div>;
}

function PhoneTurn({ decision, render, lang }: { decision: SimDecision; render: (event: SimEvent, live: boolean) => ReactNode; lang: Lang }) {
  return <>{decision.events.map(event => render(event, false))}<MoveLine decision={decision} lang={lang} />{decision.consequence.events.map(event => render(event, false))}</>;
}

/** Sign-in page in a browser (fake_login). The address bar, the sign-in button and the page links are clues of the
 *  scene. The fields are only a decor: what the learner types stays in this component, is never stored and never
 *  sent (there is no form submission; "sign in" plays the corresponding action). */
export function LoginEngine(props: EngineProps) {
  const { node, pending, busy, lang, onAct } = props;
  const [hover, setHover] = useState<string | null>(null), [identifier, setIdentifier] = useState(''), [secret, setSecret] = useState('');
  const page = node.events.find(event => event.type === 'login');
  if (!page) return <StoryEngine {...props} />;
  const hotspots = new Map(node.actions.filter(action => action.kind === 'hotspot' && action.target).map(action => [action.target!, action]));
  const locked = busy || pending !== null, url = page.from_address || '';
  const play = (target: string) => { const action = hotspots.get(target); if (action && !locked) onAct(action); };
  const urlAction = hotspots.get('url'), submitAction = hotspots.get('submit');
  const others = node.events.filter(event => event !== page);
  return <div className="sim-browser-stage">
    <div className="sim-frame sim-browser">
      <div className="sim-browser-bar">
        <span className="sim-browser-nav" aria-hidden="true"><ArrowLeft size={15} /><ArrowRight size={15} /><RotateCw size={14} /></span>
        {urlAction ? <button type="button" className="sim-browser-url sim-hotspot" disabled={locked} aria-label={urlAction.label} title={urlAction.label}
            onClick={() => play('url')} onMouseEnter={() => setHover(url)} onMouseLeave={() => setHover(null)}><Lock size={13} aria-hidden="true" /><span>{url}</span></button>
          : <span className="sim-browser-url"><Lock size={13} aria-hidden="true" /><span>{url}</span></span>}
      </div>
      <div className="sim-browser-page">
        <form className="sim-login" autoComplete="off" onSubmit={event => { event.preventDefault(); play('submit'); }}>
          <span className="sim-login-logo" aria-hidden="true"><Globe size={22} /></span>
          <h3>{page.subject}</h3>
          <p>{page.body}</p>
          <label>{t(lang, 'simulations.loginIdentifier')}<input type="text" autoComplete="off" spellCheck={false} value={identifier} onChange={e => setIdentifier(e.target.value)} disabled={locked} /></label>
          <label>{t(lang, 'simulations.loginPassword')}<input type="password" autoComplete="new-password" value={secret} onChange={e => setSecret(e.target.value)} disabled={locked} /></label>
          <button type="submit" className="sim-login-submit" disabled={locked || !submitAction} aria-label={submitAction?.label || t(lang, 'simulations.signIn')}>{t(lang, 'simulations.signIn')}</button>
          {page.links?.length ? <div className="sim-login-links">{page.links.map(link => {
            const action = hotspots.get(link.id);
            return <button key={link.id} type="button" className="sim-sms-link" disabled={locked || !action} aria-label={action?.label || link.label}
              onMouseEnter={() => setHover(link.url)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(link.url)} onBlur={() => setHover(null)}
              onClick={() => play(link.id)}>{link.label}</button>;
          })}</div> : null}
          <p className="sim-login-safe">{t(lang, 'simulations.loginSafe')}</p>
        </form>
        {others.length > 0 && <ol className="sim-scene">{others.map(event => <SimEventView key={event.id} event={event} actor={actorOf(props.intro, event)} lang={lang} />)}</ol>}
      </div>
      <footer className="sim-statusbar" aria-live="polite">{hover ? <><span>{t(lang, 'simulations.linkDestination')}</span><code>{hover}</code></> : t(lang, 'simulations.loginHint')}</footer>
    </div>
    <ChoiceList actions={node.actions} lang={lang} busy={busy} chosen={pending?.action_id ?? null} onAct={onAct} sceneHotspots />
  </div>;
}

/** Engine registry: adding a simulation type means adding one entry here (and its renderer). */
export const ENGINES: Partial<Record<SimulationEngine, (props: EngineProps) => ReactNode>> = {
  chat_simulation: ChatEngine,
  phishing_email: EmailEngine,
  sms_simulation: SmsEngine,
  fake_login: LoginEngine,
  branching_scenario: StoryEngine,
};
