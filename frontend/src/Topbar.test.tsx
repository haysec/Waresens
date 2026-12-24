import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Topbar, topbarCrumbs } from './Topbar';
import type { User } from './types';

const admin: User = { id: 1, name: 'Yassine NG', email: 'yassine@example.invalid', role: 'admin', organization_id: 1, lang: 'fr', appearance: 'light' };
const idle = { appearance: false, language: false, logout: false, offline: false };
afterEach(cleanup);

function renderTopbar(route: string, user = admin, roleLabel = 'Administration', onLogout = vi.fn()) {
  render(<Topbar lang="fr" user={user} route={route} roleLabel={roleLabel} unreadCount={3} appearance="light" onAppearance={vi.fn()}
    onLanguage={vi.fn()} onLogout={onLogout} onOpenMenu={vi.fn()} menuOpen={false} busy={idle} />);
  return onLogout;
}

it('links every breadcrumb level but the current page, which is marked for assistive tech', () => {
  renderTopbar('courses');
  const trail = screen.getByRole('navigation', { name: 'Fil d’Ariane' });
  expect(within(trail).getByRole('link', { name: 'Apprendre' }).getAttribute('href')).toBe('#/courses');
  const current = within(trail).getByText('Mes formations').closest('[aria-current]');
  expect(current?.getAttribute('aria-current')).toBe('page');
  expect(within(trail).queryByRole('link', { name: 'Mes formations' })).toBeNull();
});

it('builds the same trail for SuperAdmin, with detail pages one level deeper', () => {
  expect(topbarCrumbs('superadmin/organizations', 'superadmin', 'Super-administration', 'fr'))
    .toEqual([{ label: 'Super-administration', href: '#/superadmin/dashboard' }, { label: 'Organisations' }]);
  expect(topbarCrumbs('superadmin/courses/4', 'superadmin', 'Super-administration', 'fr'))
    .toEqual([{ label: 'Super-administration', href: '#/superadmin/dashboard' }, { label: 'Studio de cours', href: '#/superadmin/courses' }, { label: 'Éditeur de cours' }]);
  expect(topbarCrumbs('modules/7', 'user', 'Espace apprenant', 'fr').map(c => c.label)).toEqual(['Espace apprenant', 'Mes formations', 'Module']);
});

it("starts an admin's trail from their current view", () => {
  expect(topbarCrumbs('admin/users', 'admin', 'Administration', 'fr').map(c => c.label)).toEqual(['Administration', 'Utilisateurs']);
  expect(topbarCrumbs('courses', 'admin', 'Administration', 'fr')).toEqual([{ label: 'Apprendre', href: '#/courses' }, { label: 'Mes formations' }]);
  expect(topbarCrumbs('modules/7', 'admin', 'Administration', 'fr').map(c => c.label)).toEqual(['Apprendre', 'Mes formations', 'Module']);
});

it('opens the account menu with profile, preferences and sign out', () => {
  const onLogout = renderTopbar('admin/dashboard');
  fireEvent.click(screen.getByRole('button', { name: 'Menu du compte de Yassine NG' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(screen.getByText('yassine@example.invalid')).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Préférences' }));
  expect(location.hash).toBe('#/profile/preferences');
  fireEvent.click(screen.getByRole('button', { name: 'Menu du compte de Yassine NG' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Déconnexion' }));
  expect(onLogout).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Notifications (3 non lues)' }).getAttribute('href')).toBe('#/notifications');
});
