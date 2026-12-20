import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Eye, TriangleAlert } from 'lucide-react';
import type { Lang, SimAction, SimulationIntro, SimulationState } from '../types';
import type { ModuleDraft } from '../management-types';
import { managementApi } from '../management-api';
import { Badge, Button, Card, ErrorNotice, Field, LoadingState, TextArea } from '../components/ui';
import { SimulationRun, type Played } from '../simulations/SimulationPlayer';
import { engineLabel } from '../simulations/engines';
import { t, tOr } from '../i18n';
import template from './simulation-template.json';

/** Starting point of a new simulation module: one step, two decisions, two endings (valid as is). French is
 *  the source language of every simulation; other languages are translated in the Translations tab. */
export const simulationTemplate = (): Record<string, unknown> => structuredClone(template);

type Summary = { engine: string; steps: number; endings: number } | null;
export type Issue = { level: 'error' | 'warning'; code: string; element: string; message: string };

/** Result of the quality check: green when nothing is wrong, otherwise every error and warning with the id of
 *  the element to fix. */
export function SimulationIssues({ issues, lang }: { issues: Issue[]; lang: Lang }) {
  if (!issues.length) return <p className="ui-info-note sim-check-ok"><CircleCheck size={16} aria-hidden="true" /><span>{t(lang, 'studio.simulationCheckOk')}</span></p>;
  const errors = issues.filter(issue => issue.level === 'error').length;
  return <section className="sim-check" aria-label={t(lang, 'studio.simulationCheck')}>
    <p className="sim-check-head"><TriangleAlert size={16} aria-hidden="true" />{t(lang, 'studio.simulationCheckSummary', { errors, warnings: issues.length - errors })}</p>
    <ul>{issues.map((issue, index) => <li key={index} className={'is-' + issue.level}>
      <Badge tone={issue.level === 'error' ? 'danger' : 'warning'}>{t(lang, issue.level === 'error' ? 'studio.checkError' : 'studio.checkWarning')}</Badge>
      {issue.element && <code>{issue.element}</code>}<span>{issue.code === 'structure' ? issue.message : tOr(lang, `studio.check.${issue.code}`, issue.message)}</span>
    </li>)}</ul>
  </section>;
}
function summarize(content: Record<string, unknown> | undefined): Summary {
  const nodes = Array.isArray(content?.nodes) ? content!.nodes as { kind?: string }[] : null;
  if (!content || !nodes || typeof content.engine !== 'string') return null;
  return { engine: content.engine, steps: nodes.filter(node => node.kind !== 'end').length, endings: nodes.filter(node => node.kind === 'end').length };
}

/** Simulation module editor: the scenario as JSON (see content/simulations.json for complete examples),
 *  checked as you type, and a playable preview graded by the server. */
export function SimulationEditor({ draft, moduleId, dirty, lang, onChange }: {
  draft: ModuleDraft; moduleId: number; dirty: boolean; lang: Lang; onChange: (draft: ModuleDraft) => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(draft.content ?? {}, null, 2)), [invalid, setInvalid] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const summary = summarize(draft.content);
  // Every problem at once, checked by the server as the author types (errors block publication).
  const [issues, setIssues] = useState<Issue[] | null>(null);
  useEffect(() => {
    if (!draft.content) return;
    const timer = window.setTimeout(() => {
      managementApi.post<{ issues: Issue[] }>('/studio/simulations/check', { content: draft.content }).then(r => setIssues(r.issues)).catch(() => setIssues(null));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [draft.content]);
  function edit(value: string) {
    setText(value);
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(t(lang, 'studio.simulationMustBeObject'));
      setInvalid(null); onChange({ ...draft, content: parsed as Record<string, unknown> });
    } catch (e) { setInvalid(e instanceof Error ? e.message : String(e)); }
  }
  return <Card padding="md" className="ce-format-editor">
    <div className="ui-form">
      <div className="ui-chips">
        {summary ? <><Badge tone="primary">{engineLabel(summary.engine as SimulationIntro['engine'], lang)}</Badge>
          <Badge tone="neutral">{t(lang, 'studio.simulationSteps', { count: summary.steps })}</Badge>
          <Badge tone="neutral">{t(lang, 'studio.simulationEndings', { count: summary.endings })}</Badge></> : null}
        {invalid ? <Badge tone="danger" icon={TriangleAlert}>{t(lang, 'studio.invalidJson')}</Badge> : <Badge tone="success" icon={CircleCheck}>{t(lang, 'studio.validJson')}</Badge>}
      </div>
      {issues && <SimulationIssues issues={issues} lang={lang} />}
      <Field label={t(lang, 'studio.simulationScenario')} hint={invalid || t(lang, 'studio.simulationScenarioHint')}>
        <TextArea mono rows={22} value={text} onChange={e => edit(e.target.value)} spellCheck={false} /></Field>
      <div className="ui-page-actions">
        <Button icon={Eye} disabled={dirty} onClick={() => setPreviewing(!previewing)}>{previewing ? t(lang, 'studio.backToEditor') : t(lang, 'studio.playPreview')}</Button>
        {dirty && <span className="ui-hint">{t(lang, 'studio.saveToPreview')}</span>}
      </div>
      {previewing && !dirty && <SimulationPreview moduleId={moduleId} lang={lang} />}
    </div>
  </Card>;
}

/** Plays a saved simulation without recording anything: the path is kept here and the server grades it. */
export function SimulationPreview({ moduleId, content, lang }: { moduleId?: number; content?: Record<string, unknown>; lang: Lang }) {
  const [data, setData] = useState<{ intro: SimulationIntro; state: SimulationState; completion_pct: number } | null>(null), [error, setError] = useState<unknown>(null);
  const path = useRef<string[]>([]);
  async function request(next: string[]) {
    // A saved module is played from the database; a draft (not imported yet) is sent with each move.
    const response = await managementApi.post<{ intro: SimulationIntro; state: SimulationState; completion_pct: number }>(
      content ? '/studio/simulations/preview' : '/studio/modules/' + moduleId + '/simulation/preview', content ? { content, path: next } : { lang: 'fr', path: next });
    path.current = next;
    return response;
  }
  useEffect(() => { request([]).then(setData).catch(setError); }, [moduleId, content]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action: SimAction): Promise<Played | null> {
    try { const response = await request([...path.current, action.id]); return { state: response.state, completion: response.completion_pct }; }
    catch (e) { setError(e); return null; }
  }
  async function restart(): Promise<Played | null> {
    try { const response = await request([]); return { state: response.state, completion: response.completion_pct }; }
    catch (e) { setError(e); return null; }
  }
  if (error != null && !data) return <ErrorNotice error={error} lang={lang} detail />;
  if (!data) return <LoadingState label={t(lang, 'loading')} />;
  return <div className="ce-simulation-preview">
    {error != null && <ErrorNotice error={error} lang={lang} detail />}
    <SimulationRun intro={data.intro} initial={data.state} completion={data.completion_pct} lang={lang} act={act} restart={restart} preview />
  </div>;
}

/** Review of a simulation before import (AI draft or pasted JSON): summary, quality check and a playable
 *  preview, all computed by the server from the draft itself (nothing is saved). */
export function SimulationDraftReview({ content, lang }: { content: Record<string, unknown>; lang: Lang }) {
  const summary = summarize(content);
  const [issues, setIssues] = useState<Issue[] | null>(null), [playing, setPlaying] = useState(false);
  useEffect(() => {
    managementApi.post<{ issues: Issue[] }>('/studio/simulations/check', { content }).then(r => setIssues(r.issues)).catch(() => setIssues(null));
  }, [content]);
  const blocked = !!issues?.some(issue => issue.level === 'error');
  return <div className="ui-form">
    {summary && <div className="ui-chips"><Badge tone="primary">{engineLabel(summary.engine as SimulationIntro['engine'], lang)}</Badge>
      <Badge tone="neutral">{t(lang, 'studio.simulationSteps', { count: summary.steps })}</Badge>
      <Badge tone="neutral">{t(lang, 'studio.simulationEndings', { count: summary.endings })}</Badge></div>}
    {issues ? <SimulationIssues issues={issues} lang={lang} /> : <LoadingState label={t(lang, 'loading')} />}
    <div><Button size="sm" icon={Eye} disabled={blocked} onClick={() => setPlaying(!playing)}>{playing ? t(lang, 'studio.closePreview') : t(lang, 'studio.playPreview')}</Button></div>
    {playing && !blocked && <SimulationPreview content={content} lang={lang} />}
  </div>;
}
