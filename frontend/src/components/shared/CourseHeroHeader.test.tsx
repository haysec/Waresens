import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CourseHeroHeader } from './CourseHeroHeader';

afterEach(cleanup);

it('shows the module title with its course context, badges and meta line', () => {
  render(<CourseHeroHeader lang="fr" backHref="#/" backLabel="Retour aux formations" courseTitle="Cybersécurité" moduleTitle="Le phishing"
    description="Repérez les signaux." category="phishing" categoryLabel="Phishing" typeLabel="Parcours interactif"
    level={1} moduleCount={10} moduleIndex={2} minutes={6} progress={60} />);
  expect(screen.getByRole('heading', { level: 1, name: 'Le phishing' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Retour aux formations' }).getAttribute('href')).toBe('#/');
  for (const text of ['Cybersécurité', 'Phishing', 'Parcours interactif', 'Essentiel', 'Module 3 sur 10', '~6 min', '60%']) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: 'Progression du cours' }).getAttribute('aria-valuenow')).toBe('60');
});

it('hides what it does not know', () => {
  render(<CourseHeroHeader lang="fr" backHref="#/courses" backLabel="Retour" courseTitle="Ingénierie sociale" moduleTitle="Signaux"
    category="social_engineering" categoryLabel="Ingénierie sociale" />);
  expect(screen.getAllByText('Ingénierie sociale')).toHaveLength(1);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/module/i)).toBeNull();
});
