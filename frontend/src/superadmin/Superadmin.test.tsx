import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Management } from '../Management';
import { managementApi } from '../management-api';
import { Toaster, toast } from '../components/ui';
import type { User } from '../types';

vi.mock('../management-api', () => ({ managementApi: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), remove: vi.fn(), upload: vi.fn() }, downloadText: vi.fn(), downloadReport: vi.fn() }));
const superadmin: User = { id: 9, name: 'QA Local', email: 'qa@example.invalid', role: 'superadmin', organization_id: null, lang: 'fr', appearance: 'light' };
let responses: Record<string, unknown>;
beforeEach(() => {
  const now = new Date().toISOString().slice(0, 19);
  responses = {
    '/superadmin/dashboard': { organizations_count: 3, active_organizations_count: 2, users_count: 40, courses_count: 10, published_courses_count: 7, version: 'c12e372' },
    '/superadmin/organizations': { organizations: [
      { id: 1, name: 'ACME', slug: 'acme', is_active: true, users_count: 9, courses_count: 0, max_users: 10, max_courses: null, created_at: now },
      { id: 2, name: 'Acme', slug: 'acme', is_active: false, users_count: 2, courses_count: 0, max_users: null, max_courses: null, created_at: '2025-01-01T00:00:00' }] },
    '/superadmin/users': { users: [{ id: 9, name: 'QA Local', email: 'qa@example.invalid', role: 'superadmin', is_active: true, team_id: null, lang: 'fr', created_at: now },
      { id: 17, name: 'Abdelhakim H', email: 'ah@example.invalid', role: 'admin', is_active: true, team_id: null, lang: 'fr', organization_id: 1, created_at: now }] },
    '/studio/courses': { courses: [{ id: 5, title: 'Ingénierie sociale', description: 'Manipulation', category: 'social_engineering', level: 2, status: 'draft', modules_count: 4 }] },
    '/superadmin/logs': { logs: [{ id: 1, organization_id: 1, user_id: 17, action: 'admin.exception.save', target_type: 'course_exception', target_id: 1, details: { course_id: 5 }, created_at: now }] },
    '/superadmin/outbox': { messages: [{ id: 1, recipient: 'ah@example.invalid', subject: 'Nouvelle formation', body: 'Bonjour https://example.invalid/x', status: 'pending', type: 'assignment', organization: 'ACME', created_at: now }] },
    '/superadmin/superadmins': { users: [{ id: 9, name: 'QA Local', email: 'qa@example.invalid', role: 'superadmin', is_active: true, team_id: null, lang: 'fr' },
      { id: 12, name: 'Ops Two', email: 'ops@example.invalid', role: 'superadmin', is_active: true, team_id: null, lang: 'fr' }] },
    '/studio/questions': { questions: [{ id: 3, module_id: null, question_text: 'Que faire face à un lien suspect ?', question_type: 'mcq_single', choices: ['Cliquer', 'Signaler'], correct_answer: '1', level: 1, category: 'phishing', score: 1, explanation_text: 'Signaler.' }] },
    '/integration': { integration: { configured: false, base_url: null, model: null, has_key: false } },
  };
  vi.mocked(managementApi.get).mockImplementation(async path => responses[path] as never);
  vi.mocked(managementApi.post).mockResolvedValue({}); vi.mocked(managementApi.patch).mockResolvedValue({}); vi.mocked(managementApi.remove).mockResolvedValue(undefined as never);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
});
afterEach(() => { act(() => toast.clear()); cleanup(); vi.restoreAllMocks(); });
const page = (section: string) => render(<><Management section={section} lang="fr" user={superadmin} onSessionExpired={vi.fn()} /><Toaster /></>);

it('uses the shared KPI cards and readable activity on the overview', async () => {
  page('superadmin/dashboard');
  expect(await screen.findByText('Organisations actives')).toBeTruthy();
  expect(screen.getByText('sur 3 organisations')).toBeTruthy();
  expect(screen.getAllByText('+1 ce mois-ci').length).toBeGreaterThan(0);
  expect(await screen.findByText(/Exception de formation/)).toBeTruthy();
  expect(screen.queryByText('admin.exception.save')).toBeNull();
  expect(screen.getByText('Acme')).toBeTruthy();
  expect(screen.getByText('Version déployée : c12e372')).toBeTruthy();
});

it('shows organization cards with secondary actions in a menu', async () => {
  page('superadmin/organizations');
  const card = await screen.findByRole('article', { name: 'ACME' });
  expect(within(card).getByText('Active')).toBeTruthy();
  expect(within(card).queryByRole('button', { name: /Supprimer/ })).toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: 'Actions pour ACME' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Désactiver' }));
  await waitFor(() => expect(managementApi.patch).toHaveBeenCalledWith('/superadmin/organizations/1', { is_active: false }));
  fireEvent.change(screen.getByLabelText('Statut'), { target: { value: 'inactive' } });
  expect(screen.queryByRole('article', { name: 'ACME' })).toBeNull();
  expect(screen.getByRole('article', { name: 'Acme' })).toBeTruthy();
});

it('lists studio courses with the shared CourseCard and real level names', async () => {
  page('superadmin/courses');
  const card = await screen.findByRole('article', { name: 'Ingénierie sociale' });
  expect(within(card).getByText('Renforcé')).toBeTruthy();
  expect(within(card).getByText('Brouillon')).toBeTruthy();
  expect(within(card).getByRole('link', { name: /Ouvrir l’éditeur/ }).getAttribute('href')).toBe('#/superadmin/courses/5');
  expect(screen.queryByText(/Niveau 2/)).toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: 'Actions pour Ingénierie sociale' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Publier' }));
  await waitFor(() => expect(managementApi.post).toHaveBeenCalledWith('/studio/courses/5/publish'));
  expect(await screen.findByText('Cours publié')).toBeTruthy();
});

it('edits a question in a sectioned modal and keeps the payload unchanged', async () => {
  page('superadmin/questions');
  expect(await screen.findByText('QCU')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Modifier la question' }));
  const dialog = screen.getByRole('dialog');
  for (const name of ['Configuration', 'Question', 'Réponses', 'Feedback']) expect(within(dialog).getByRole('region', { name })).toBeTruthy();
  fireEvent.click(within(dialog).getByLabelText('Bonne réponse A'));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer la question' }));
  await waitFor(() => expect(managementApi.patch).toHaveBeenCalledWith('/studio/questions/3', expect.objectContaining({ correct_answer: '0', choices: ['Cliquer', 'Signaler'] })));
});

it('reuses the admin log and queue with organization context and human labels', async () => {
  page('superadmin/logs');
  expect(await screen.findByText('Journal d’activité global')).toBeTruthy();
  expect(await screen.findAllByText('ACME')).toBeTruthy();
  expect(screen.queryByText('admin.exception.save')).toBeNull();
  cleanup();
  page('superadmin/outbox');
  // The table exists while loading (skeleton rows): wait for the data itself.
  const table = within(await screen.findByRole('table', { name: 'File d’envoi' }));
  expect(await table.findByText('Nouvelle formation', {}, { timeout: 3000 })).toBeTruthy();
  expect(table.getByText('En attente')).toBeTruthy();
  expect(table.queryByText('pending')).toBeNull();
});

it('never offers to delete or deactivate your own operator account', async () => {
  page('superadmin/superadmins');
  fireEvent.click(await screen.findByRole('button', { name: 'Actions pour QA Local' }));
  expect(screen.queryByRole('menuitem', { name: 'Supprimer' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Actions pour Ops Two' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Supprimer' }));
  await waitFor(() => expect(managementApi.remove).toHaveBeenCalledWith('/superadmin/superadmins/12'));
});

it('tests the AI connection with the form values before saving it', async () => {
  vi.mocked(managementApi.post).mockResolvedValue({ ok: true, model: 'gpt-test', reply: 'OK', latency_ms: 420 } as never);
  vi.mocked(managementApi.put).mockResolvedValue({} as never);
  page('superadmin/settings');
  fireEvent.click(await screen.findByRole('button', { name: 'Configurer' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Endpoint/), { target: { value: 'https://api.openai.com/v1' } });
  fireEvent.change(within(dialog).getByLabelText(/Clé API/), { target: { value: 'sk-test' } });
  fireEvent.change(within(dialog).getByLabelText(/Nom du modèle/), { target: { value: 'gpt-test' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tester' }));
  const values = { base_url: 'https://api.openai.com/v1', model: 'gpt-test', api_key: 'sk-test' };
  await waitFor(() => expect(managementApi.post).toHaveBeenCalledWith('/integration/test', values));
  expect(await within(dialog).findByText('Connexion réussie : gpt-test a répondu en 420 ms.')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(managementApi.put).toHaveBeenCalledWith('/integration', values));
});

it('shows why an AI connection test failed', async () => {
  vi.mocked(managementApi.post).mockRejectedValue(new Error('The AI endpoint rejected the API key.'));
  page('superadmin/settings');
  fireEvent.click(await screen.findByRole('button', { name: 'Configurer' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/Endpoint/), { target: { value: 'https://openrouter.ai/api/v1' } });
  fireEvent.change(within(dialog).getByLabelText(/Nom du modèle/), { target: { value: 'openai/gpt-5' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tester' }));
  expect(await within(dialog).findByText('The AI endpoint rejected the API key.')).toBeTruthy();
});
