import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NotificationsPage } from './NotificationsPage';
import { platform, post } from './platform-api';
import { Toaster, toast } from './components/ui';

vi.mock('./platform-api', () => ({ platform: { notifications: vi.fn() }, post: vi.fn() }));
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19);
beforeEach(() => { vi.mocked(post).mockResolvedValue({ ok: true }); });
afterEach(() => { act(() => toast.clear()); cleanup(); vi.clearAllMocks(); });

it('shows compact typed rows, marks the visit as read on the server and filters by type', async () => {
  vi.mocked(platform.notifications).mockResolvedValue({ unread_count: 2, notifications: [
    { id: 1, event_key: 'member-course:4:2099-10-13', title: 'Nouvelle formation', body: 'Ingénierie sociale — 2099-10-13', link: '/learn/#/courses/3', read_at: null, created_at: iso(0) },
    { id: 2, event_key: 'reminder:3:2026-W40', title: 'Rappel de formation', body: 'Phishing & e-mails', link: '/learn/#/courses/1', read_at: null, created_at: iso(1) },
    { id: 3, event_key: 'certificate:1:abc', title: 'Votre attestation est disponible', body: 'Mots de passe', link: '/learn/#/history', read_at: iso(3), created_at: iso(10) },
  ] });
  const onRead = vi.fn();
  render(<><NotificationsPage lang="fr" onSessionExpired={vi.fn()} onRead={onRead} /><Toaster /></>);
  expect(await screen.findByText('Ingénierie sociale')).toBeTruthy();
  expect(screen.getByText('À terminer avant le 13 oct. 2099')).toBeTruthy();
  expect(screen.getByText('2 non lues')).toBeTruthy();
  await waitFor(() => expect(post).toHaveBeenCalledWith('/notifications/read-all'));
  expect(onRead).toHaveBeenCalled();
  const first = screen.getByText('Nouvelle formation').closest('li')!;
  expect(first.className).toContain('is-unread');
  expect(within(first).getByRole('link', { name: /Consulter/ }).getAttribute('href')).toBe('#/courses/3');
  expect(screen.getByText('Votre attestation est disponible').closest('li')!.className).not.toContain('is-unread');
  fireEvent.click(screen.getByRole('button', { name: /^Rappels/ }));
  expect(screen.queryByText('Ingénierie sociale')).toBeNull();
  expect(screen.getByText('Phishing & e-mails')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Actions pour Rappel de formation' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Marquer comme lue' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/notifications/2/read'));
  expect(screen.getByText('Rappel de formation').closest('li')!.className).not.toContain('is-unread');
  expect(screen.getByText('1 non lue')).toBeTruthy();
});

it('shows a calm empty state when there is nothing', async () => {
  vi.mocked(platform.notifications).mockResolvedValue({ unread_count: 0, notifications: [] });
  render(<NotificationsPage lang="fr" onSessionExpired={vi.fn()} />);
  expect(await screen.findByText('Vous êtes à jour')).toBeTruthy();
  expect(screen.getByText('Aucune nouvelle notification pour le moment.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
