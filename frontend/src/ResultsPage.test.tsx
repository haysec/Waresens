import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ResultsPage } from './ResultsPage';
import { platform } from './platform-api';

vi.mock('./platform-api', () => ({ platform: { history: vi.fn(), courses: vi.fn() } }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19);

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false; } });
  vi.mocked(platform.courses).mockResolvedValue({ courses: [
    { id: 1, title: 'Phishing & e-mails', description: '', category: 'phishing', level: 1, modules: [], completion_pct: 100, assigned: true, is_mandatory: true, deadline: null, overdue: false, status: 'completed' },
    { id: 2, title: 'Mots de passe', description: '', category: 'passwords', level: 1, modules: [], completion_pct: 0, assigned: true, is_mandatory: false, deadline: null, overdue: false, status: 'todo' },
  ] });
});

it('shows KPIs, certificates and a readable attempt history with details on demand', async () => {
  vi.mocked(platform.history).mockResolvedValue({
    certificates: [{ course_id: 1, title: 'Phishing & e-mails', completed_at: iso(2), url: '/api/native/courses/1/certificate?lang=fr' }],
    attempts: [
      { id: 2, module_id: 11, module_title: 'Quiz final', course_id: 1, course_title: 'Phishing & e-mails', score: 92, raw_score: 11, max_score: 12, passed: true, attempted_at: iso(2) },
      { id: 1, module_id: 11, module_title: 'Quiz final', course_id: 1, course_title: 'Phishing & e-mails', score: 40, raw_score: 5, max_score: 12, passed: false, attempted_at: iso(5) },
    ],
  });
  render(<ResultsPage lang="fr" onSessionExpired={vi.fn()} />);
  const certificate = await screen.findByRole('article', { name: 'Phishing & e-mails' });
  expect(within(certificate).getByRole('link', { name: /Voir le certificat/ }).getAttribute('href')).toBe('/api/native/courses/1/certificate?lang=fr');
  expect(within(certificate).getByText('92%')).toBeTruthy();
  const table = () => within(screen.getByRole('table', { name: 'Historique des tentatives' }));
  expect(table().getByText('Réussi')).toBeTruthy();
  expect(table().getByText('À revoir')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Résultat'), { target: { value: 'passed' } });
  expect(table().queryByText('À revoir')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Voir le détail : Quiz final' }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByText('11 / 12')).toBeTruthy();
  expect(within(drawer).getByText('2 sur 2 sur ce module')).toBeTruthy();
  expect(within(drawer).getByRole('link', { name: /Revoir le module/ }).getAttribute('href')).toBe('#/modules/11');
});

it('explains empty certificates and history with a way forward', async () => {
  vi.mocked(platform.history).mockResolvedValue({ certificates: [], attempts: [] });
  render(<ResultsPage lang="fr" onSessionExpired={vi.fn()} />);
  expect(await screen.findByText('Aucun certificat pour le moment')).toBeTruthy();
  expect(screen.getByText('Aucune tentative pour le moment')).toBeTruthy();
  expect(screen.getByRole('link', { name: /Explorer mes formations/ }).getAttribute('href')).toBe('#/courses');
});
