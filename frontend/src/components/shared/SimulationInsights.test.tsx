import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SimulationInsights } from './SimulationInsights';

afterEach(cleanup);

it('shows first-try success and the most frequent mistakes of each simulation', () => {
  render(<SimulationInsights lang="fr" rows={[
    { course_id: 1, title: 'La clé USB du parking', assigned_count: 3, learners_count: 2, first_try_pass_rate: 50, pass_rate: 100, average_score: 60, critical_rate: 50,
      top_mistakes: [{ action_id: 'plug', label: 'La brancher sur votre poste', step: 'La découverte', verdict: 'bad', critical: true, count: 1, rate: 50 }] },
    { course_id: 2, title: 'MFA fatigue', assigned_count: 3, learners_count: 0, first_try_pass_rate: null, pass_rate: null, average_score: null, critical_rate: null, top_mistakes: [] },
  ]} />);
  expect(screen.getByText('50 % réussis au 1er essai')).toBeTruthy();
  expect(screen.getByText('La brancher sur votre poste')).toBeTruthy();
  expect(screen.getByText('Erreur critique')).toBeTruthy();
  expect(screen.getByText('Personne ne l’a encore terminée.')).toBeTruthy();
});
