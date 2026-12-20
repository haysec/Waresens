import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import { SimulationPage, SimulationRun } from './SimulationPlayer';
import type { ModuleDetail, SimDecision, SimulationIntro, SimulationState } from '../types';

vi.mock('../api', async importOriginal => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, module: vi.fn(), simulationAct: vi.fn(), simulationRestart: vi.fn() } };
});

const intro: SimulationIntro = { type: 'simulation', engine: 'chat_simulation', context: { title: 'Mardi, 16 h 40', body: 'Un message arrive.' },
  actors: [{ id: 'cfo', name: 'Marc Lefèvre', role: 'Directeur financier', avatar_seed: 4 }] };
const step: SimulationState = { decisions: [], finished: false, remaining: 2, node: { id: 'request', kind: 'step', title: 'La demande',
  events: [{ id: 'ask', type: 'message', actor_id: 'cfo', delay_ms: 0, body: 'Achète 5 cartes cadeaux, c’est urgent.' }],
  actions: [{ id: 'verify', label: 'Vérifier son identité', kind: 'choice' }, { id: 'comply', label: 'Exécuter la demande', kind: 'choice' }] } };
const decision: SimDecision = { node_id: 'request', node_title: 'La demande', events: step.node.kind === 'step' ? step.node.events : [], action_id: 'verify',
  label: 'Vérifier son identité', verdict: 'good', critical: false, consequence: { body: 'La demande était frauduleuse.', events: [] } };
const finished: SimulationState = { decisions: [{ ...decision, best_label: 'Vérifier son identité' }], finished: true, remaining: 0,
  node: { id: 'end', kind: 'end', outcome: 'success', title: 'Fraude déjouée', body: 'Vous avez vérifié par un canal connu.' },
  debrief: { title: 'À retenir', body: '', takeaways: ['Toujours vérifier une demande inhabituelle.'] },
  result: { score: 100, raw_score: 20, max_score: 20, passed: true, threshold: 70, outcome: 'success', critical: false } };
const detail: ModuleDetail = { id: 7, course_id: 3, course_title: 'Fraude au président', title: 'Message du directeur', description: 'Une demande urgente.',
  category: 'social_engineering', type: 'simulation', version: 'v1', threshold: 70,
  progress: { position: 0, completion_pct: 0, revision: 0, answers: {}, last_result: null }, content: intro, simulation: step };

beforeEach(() => {
  // Reduced motion: the scene shows every event at once (no typing pauses in tests).
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.scrollTo = vi.fn(); Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('plays a chat simulation: briefing, server-graded decision, consequence, debrief and replay', async () => {
  vi.mocked(api.module).mockResolvedValue(detail);
  vi.mocked(api.simulationAct).mockResolvedValue({ progress: { ...detail.progress, completion_pct: 100, revision: 1 }, simulation: finished });
  vi.mocked(api.simulationRestart).mockResolvedValue({ progress: { ...detail.progress, completion_pct: 100, revision: 2 }, simulation: step });
  render(<SimulationPage id={7} lang="fr" onSessionExpired={() => {}} />);

  expect(await screen.findByRole('heading', { name: 'Mardi, 16 h 40' })).toBeTruthy();
  expect(screen.getByText('Directeur financier')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Commencer la simulation' }));
  expect(screen.getByText('Achète 5 cartes cadeaux, c’est urgent.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Vérifier son identité/ }));
  await waitFor(() => expect(api.simulationAct).toHaveBeenCalledWith(7, { version: 'v1', revision: 0, node_id: 'request', action_id: 'verify' }, 'fr'));
  expect(await screen.findByRole('heading', { name: 'Bon réflexe' })).toBeTruthy();
  expect(screen.getByText('La demande était frauduleuse.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Exécuter la demande/ })).toHaveProperty('disabled', true);

  fireEvent.click(screen.getByRole('button', { name: /Voir le débrief/ }));
  expect(await screen.findByRole('heading', { name: 'Fraude déjouée' })).toBeTruthy();
  expect(screen.getByText('Réussie')).toBeTruthy();
  expect(screen.getByText('Toujours vérifier une demande inhabituelle.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Rejouer/ }));
  await waitFor(() => expect(api.simulationRestart).toHaveBeenCalledWith(7, { version: 'v1', revision: 1 }, 'fr'));
  expect(await screen.findByText('Achète 5 cartes cadeaux, c’est urgent.')).toBeTruthy();
});

it('lets the learner inspect an email: clickable sender, link destination in the status bar', async () => {
  const mail: SimulationIntro = { ...intro, engine: 'phishing_email', actors: [{ id: 'hr', name: 'Service RH', role: '', avatar_seed: 7 }] };
  const state: SimulationState = { decisions: [], finished: false, remaining: 1, node: { id: 'inbox', kind: 'step', title: 'L’email', events: [{
    id: 'mail', type: 'email', actor_id: 'hr', delay_ms: 0, body: 'Validez votre révision.', subject: 'Action requise', from_address: 'rh@portail-rh.example',
    links: [{ id: 'link', label: 'Consulter', url: 'https://portail-rh.example.invalid/login' }] }],
    actions: [{ id: 'sender', label: 'Examiner l’expéditeur', kind: 'hotspot', target: 'sender' }, { id: 'click', label: 'Cliquer sur le lien', kind: 'hotspot', target: 'link' },
      { id: 'report', label: 'Signaler', kind: 'choice' }] } };
  const act = vi.fn().mockResolvedValue(null);
  render(<SimulationRun intro={mail} initial={{ ...state, decisions: [] }} completion={0} lang="fr" act={act} restart={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Commencer la simulation' }));
  expect(screen.getByRole('heading', { name: 'Action requise' })).toBeTruthy();
  fireEvent.mouseEnter(screen.getByRole('button', { name: 'Cliquer sur le lien' }));
  expect(screen.getByText('https://portail-rh.example.invalid/login')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Examiner l’expéditeur' }));
  await waitFor(() => expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: 'sender' }), 'inbox'));
  expect(screen.getByRole('button', { name: /Signaler/ })).toBeTruthy();
});

it('shows a scene action as a button outside the email engine', () => {
  const story: SimulationIntro = { ...intro, engine: 'branching_scenario', actors: [] };
  const state: SimulationState = { decisions: [], finished: false, remaining: 1, node: { id: 'start', kind: 'step', title: 'Un SMS',
    events: [{ id: 'sms', type: 'sms', actor_id: null, delay_ms: 0, body: 'Votre colis est bloqué.' }],
    actions: [{ id: 'inspect', label: 'Examiner l’expéditeur', kind: 'hotspot', target: 'sender' }, { id: 'report', label: 'Signaler', kind: 'choice' }] } };
  render(<SimulationRun intro={story} initial={state} completion={0} lang="fr" act={vi.fn()} restart={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Commencer la simulation' }));
  expect(screen.getByRole('button', { name: /Examiner l’expéditeur/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Signaler/ })).toBeTruthy();
});

it('plays a text message on the phone: notification, clickable sender and link preview', async () => {
  const phone: SimulationIntro = { ...intro, engine: 'sms_simulation', actors: [{ id: 'fake', name: 'Support IT', role: '+33 7 00 00 00 00', avatar_seed: 2 }] };
  const state: SimulationState = { decisions: [], finished: false, remaining: 1, node: { id: 'sms', kind: 'step', title: 'Le support écrit', events: [
    { id: 'push', type: 'notification', actor_id: null, delay_ms: 0, subject: 'Demande de connexion', body: 'Approuver ?' },
    { id: 'msg', type: 'sms', actor_id: 'fake', delay_ms: 0, body: 'Acceptez la prochaine notification.', links: [{ id: 'link', label: 'support.example/maj', url: 'https://support.example/maj' }] }],
    actions: [{ id: 'inspect', label: 'Examiner le numéro', kind: 'hotspot', target: 'sender' }, { id: 'open', label: 'Ouvrir le lien', kind: 'hotspot', target: 'link' },
      { id: 'deny', label: 'Refuser la notification', kind: 'choice' }] } };
  const act = vi.fn().mockResolvedValue(null);
  render(<SimulationRun intro={phone} initial={state} completion={0} lang="fr" act={act} restart={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Commencer la simulation' }));
  expect(screen.getByText('Demande de connexion')).toBeTruthy();
  fireEvent.mouseEnter(screen.getByRole('button', { name: 'Ouvrir le lien' }));
  expect(screen.getByText('https://support.example/maj')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^[A-Z]Examiner le numéro/ })).toBeNull();  // a clue of the scene, not a choice
  fireEvent.click(screen.getByRole('button', { name: 'Examiner le numéro' }));
  await waitFor(() => expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: 'inspect' }), 'sms'));
  expect(screen.getByRole('button', { name: /Refuser la notification/ })).toBeTruthy();
});

it('shows a sign-in page whose fields are never sent, with clickable address bar and sign-in button', async () => {
  const browser: SimulationIntro = { ...intro, engine: 'fake_login', actors: [] };
  const state: SimulationState = { decisions: [], finished: false, remaining: 1, node: { id: 'page', kind: 'step', title: 'La page', events: [
    { id: 'login', type: 'login', actor_id: null, delay_ms: 0, subject: 'Portail RH', body: 'Votre session a expiré.', from_address: 'https://portail-rh.example.login.invalid/s' }],
    actions: [{ id: 'url', label: 'Examiner l’adresse', kind: 'hotspot', target: 'url' }, { id: 'submit', label: 'Se connecter sur cette page', kind: 'hotspot', target: 'submit' },
      { id: 'close', label: 'Fermer l’onglet', kind: 'choice' }] } };
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const act = vi.fn().mockResolvedValue(null);
  render(<SimulationRun intro={browser} initial={state} completion={0} lang="fr" act={act} restart={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Commencer la simulation' }));
  expect(screen.getByText('https://portail-rh.example.login.invalid/s')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter sur cette page' }));
  await waitFor(() => expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: 'submit' }), 'page'));
  expect(JSON.stringify(act.mock.calls)).not.toContain('secret');  // only the action id leaves the component
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});
