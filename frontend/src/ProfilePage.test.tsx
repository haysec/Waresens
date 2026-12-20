import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProfilePage } from './ProfilePage';
import { platform, platformRequest, post } from './platform-api';
import { Toaster, toast } from './components/ui';

vi.mock('./platform-api', () => ({ platform: { profile: vi.fn(), courses: vi.fn() }, platformRequest: vi.fn(), post: vi.fn() }));
const user = { id: 3, name: 'Yassine NG', email: 'y@example.invalid', role: 'admin', organization_id: 1, lang: 'fr', appearance: 'light',
  team_id: 7, team_name: 'Offensive Security', is_active: true, last_login: null, email_notification_frequency: 'all' } as const;
beforeEach(() => {
  vi.mocked(platform.profile).mockResolvedValue({ user: { ...user }, stats: { assigned_count: 4, completed_count: 1, average_score: 72, certificates_count: 1 } } as never);
  vi.mocked(platform.courses).mockResolvedValue({ courses: [] });
});
afterEach(() => { act(() => toast.clear()); cleanup(); vi.clearAllMocks(); });
const renderPage = (onSessionExpired = vi.fn()) => render(<><ProfilePage lang="fr" onSessionExpired={onSessionExpired} onUserUpdate={vi.fn()} /><Toaster /></>);

it('presents the identity, unlocked and locked badges, and saves details with a toast', async () => {
  vi.mocked(platformRequest).mockResolvedValue({ user: { ...user, name: 'Yassine N.' } });
  renderPage();
  expect(await screen.findByRole('heading', { name: 'Yassine NG' }, { timeout: 3000 })).toBeTruthy();
  expect(screen.getAllByText('Offensive Security').length).toBeGreaterThan(0);
  expect(within(screen.getByRole('article', { name: 'Premier parcours' })).getByText('Débloqué')).toBeTruthy();
  const locked = screen.getByRole('article', { name: 'Des réflexes solides' });
  expect(within(locked).getByText('Verrouillé')).toBeTruthy();
  expect(within(locked).getByText('72% / 80%')).toBeTruthy();
  const save = screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Nom complet'), { target: { value: 'Yassine N.' } });
  fireEvent.click(screen.getByRole('radio', { name: /^Essentielles uniquement/ }));
  fireEvent.click(save);
  await waitFor(() => expect(platformRequest).toHaveBeenCalledWith('/profile', { method: 'PATCH', body: JSON.stringify({ name: 'Yassine N.', ui_lang: 'fr', course_lang: null, email_notification_frequency: 'urgent_only' }) }), { timeout: 3000 });
  expect(await screen.findByText('Profil mis à jour', {}, { timeout: 3000 })).toBeTruthy();
});

it('validates the new password live and signs out after changing it', async () => {
  vi.mocked(post).mockResolvedValue({ ok: true });
  const expired = vi.fn();
  renderPage(expired);
  await screen.findByRole('heading', { name: 'Yassine NG' }, { timeout: 3000 });
  const submit = screen.getByRole('button', { name: 'Modifier le mot de passe' }) as HTMLButtonElement;
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'old-password-123' } });
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'short' } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'Une-Phrase-Longue-42' } });
  fireEvent.change(screen.getByLabelText('Confirmation'), { target: { value: 'Une-Phrase-Longue-41' } });
  expect(screen.getByText('Les mots de passe ne correspondent pas.')).toBeTruthy();
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Confirmation'), { target: { value: 'Une-Phrase-Longue-42' } });
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/profile/password', { current_password: 'old-password-123', new_password: 'Une-Phrase-Longue-42' }), { timeout: 3000 }); // gitleaks:allow -- fake passwords typed in the password-change test
  expect(expired).toHaveBeenCalled();
  expect(await screen.findByText('Mot de passe modifié', {}, { timeout: 3000 })).toBeTruthy();
});
