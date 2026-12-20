import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toaster, toast } from './components/ui';

// Reduced motion: the exit animation is skipped so dismissal is synchronous.
beforeEach(() => { vi.useFakeTimers(); window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; });
afterEach(() => { act(() => toast.clear()); cleanup(); vi.useRealTimers(); });

it('shows each tone with the right role, and splits legacy messages into title + detail', () => {
  render(<Toaster />);
  act(() => { toast.success('Affectation enregistrée', 'Le cours a été attribué avec succès.'); toast.error('Échec'); toast.fromMessage('Équipe enregistrée. Les cours de son niveau sont attribués.'); });
  const success = screen.getByText('Affectation enregistrée').closest('.ui-toast')!;
  expect(success.className).toContain('is-success');
  expect(success.getAttribute('role')).toBe('status');
  expect(screen.getByText('Le cours a été attribué avec succès.')).toBeTruthy();
  expect(screen.getByText('Échec').closest('.ui-toast')!.getAttribute('role')).toBe('alert');
  expect(screen.getByText('Équipe enregistrée')).toBeTruthy();
  expect(screen.getByText('Les cours de son niveau sont attribués.')).toBeTruthy();
});

it('closes on demand and on its own after a few seconds, and ignores an immediate duplicate', () => {
  render(<Toaster dismissLabel="Fermer" />);
  act(() => { toast.info('Bonjour'); toast.info('Bonjour'); toast.success('Enregistré'); });
  expect(screen.getAllByText('Bonjour')).toHaveLength(1);
  fireEvent.click(screen.getAllByRole('button', { name: 'Fermer' })[0]);
  expect(screen.queryByText('Bonjour')).toBeNull();
  act(() => { vi.advanceTimersByTime(5000); });
  expect(screen.queryByText('Enregistré')).toBeNull();
});
