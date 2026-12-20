import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LearnerHome } from './LearnerHome';
import type { CourseSummary } from './platform-api';
import type { User } from './types';

afterEach(cleanup);
const user: User = { id: 4, name: 'Yassine NG', email: 'y@example.invalid', role: 'user', organization_id: 1, lang: 'fr', appearance: 'light' };
const course = (id: number, title: string, completion: number, extra: Partial<CourseSummary> = {}): CourseSummary => ({
  id, title, description: 'Description ' + title, category: 'phishing', level: 1, completion_pct: completion, assigned: true, is_mandatory: false,
  deadline: null, overdue: false, status: completion >= 100 ? 'completed' : completion > 0 ? 'in_progress' : 'todo',
  modules: [{ id: id * 10 + 1, title: 'Intro', type: 'learning_blocks', completion_pct: completion > 0 ? 100 : 0 }, { id: id * 10 + 2, title: 'Pratique', type: 'learning_blocks', completion_pct: completion >= 100 ? 100 : 0 }],
  ...extra,
});
const courses = [
  course(1, 'Phishing & e-mails', 50, { is_mandatory: true, deadline: '2099-01-01' }),
  course(2, 'Mots de passe', 100, { category: 'passwords', level: 2 }),
  course(3, 'Ransomware', 0, { category: 'ransomware', level: 3 }),
];

it('shows a learner home with states, real levels and a resume link to the next module', () => {
  render(<LearnerHome lang="fr" user={user} courses={courses} loading={false} error={null} reload={vi.fn()} />);
  expect(screen.getByText('Bonjour, Yassine')).toBeTruthy();
  const phishing = screen.getByRole('article', { name: 'Phishing & e-mails' });
  expect(within(phishing).getByText('En cours')).toBeTruthy();
  expect(within(phishing).getByText('Essentiel')).toBeTruthy();
  expect(within(phishing).getByText('Obligatoire')).toBeTruthy();
  expect(within(screen.getByRole('article', { name: 'Mots de passe' })).getByText('Terminé')).toBeTruthy();
  expect(within(screen.getByRole('article', { name: 'Ransomware' })).getByText('À découvrir')).toBeTruthy();
  expect(within(screen.getByRole('article', { name: 'Ransomware' })).getByText('Avancé')).toBeTruthy();
  expect(screen.queryByText(/Niveau 1/)).toBeNull();
  const resume = within(screen.getByRole('region', { name: 'Continuer votre parcours' })).getByRole('link', { name: /Reprendre/ });
  expect(resume.getAttribute('href')).toBe('#/modules/12');
  expect(screen.getByText('Module 2 sur 2 · Pratique')).toBeTruthy();
});

it('filters by state and explains an empty search', () => {
  render(<LearnerHome lang="fr" user={user} courses={courses} loading={false} error={null} reload={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^Terminés/ }));
  expect(screen.getByRole('article', { name: 'Mots de passe' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: 'Ransomware' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Rechercher un cours'), { target: { value: 'zzz' } });
  expect(screen.getByText('Aucun cours ne correspond')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: /Réinitialiser/ })[0]);
  expect(screen.getByRole('article', { name: 'Ransomware' })).toBeTruthy();
});
