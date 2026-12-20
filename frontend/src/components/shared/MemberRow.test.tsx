import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemberRow } from './MemberRow';

afterEach(cleanup);

it('reads a collaborator left to right and opens the detail', () => {
  const toggle = vi.fn();
  const member = { id: 3, name: 'Camille Martin', email: 'camille@example.test', team_id: 1, team_name: 'Equipe A', team_level: 1, completion_pct: 16,
    average_score: 50, status: 'late', assigned_count: 15, completed_count: 1, last_activity: null };
  const { rerender } = render(<ul><MemberRow member={member} lang="fr" open={false} onToggle={toggle}><p>Détail</p></MemberRow></ul>);
  expect(screen.getByText('1/15 cours')).toBeTruthy();
  expect(screen.getByText('En retard')).toBeTruthy();
  expect(screen.queryByText('Détail')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Camille Martin/ }));
  expect(toggle).toHaveBeenCalled();
  rerender(<ul><MemberRow member={member} lang="fr" open onToggle={toggle}><p>Détail</p></MemberRow></ul>);
  expect(screen.getByText('Détail')).toBeTruthy();
});
