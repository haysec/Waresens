import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Sidebar } from './Sidebar';
import type { User } from './types';

const person = (role: string): User => ({ id: 1, name: 'Test', email: 't@example.invalid', role, organization_id: 1, lang: 'fr', appearance: 'light' });
const brand = { company_name: 'ACME', logo_url: null, logo_url_dark: null };
const sidebar = (role: string, route: string, moduleId: number | null = null) => render(<Sidebar lang="fr" user={person(role)} route={route} moduleId={moduleId}
  brand={brand} brandLogo={false} unreadCount={0} roleLabel={role} onClose={() => {}} onHelp={() => {}} />);
afterEach(() => { cleanup(); sessionStorage.clear(); window.location.hash = ''; });

it('shows an admin only the administration links on an administration page', () => {
  sidebar('admin', 'admin/users');
  expect(screen.getByRole('button', { name: 'Piloter' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: 'Utilisateurs' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Mes formations' })).toBeNull();
});

it('shows an admin only the learning links on a learning page or in an open course', () => {
  sidebar('admin', 'courses');
  expect(screen.getByRole('button', { name: 'Apprendre' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: 'Mes formations' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Utilisateurs' })).toBeNull();
  cleanup();
  sidebar('admin', 'module/4', 4);
  expect(screen.getByRole('button', { name: 'Apprendre' }).getAttribute('aria-pressed')).toBe('true');
});

it('switches view and comes back to the last page of the other view', () => {
  const { unmount } = sidebar('admin', 'admin/teams');
  fireEvent.click(screen.getByRole('button', { name: 'Apprendre' }));
  expect(window.location.hash).toBe('#/courses');
  unmount();
  sidebar('admin', 'history');
  fireEvent.click(screen.getByRole('button', { name: 'Piloter' }));
  expect(window.location.hash).toBe('#/admin/teams');
});

it('keeps a single sidebar without a switch for the other roles', () => {
  sidebar('manager', 'manager/dashboard');
  expect(screen.queryByRole('button', { name: 'Piloter' })).toBeNull();
  expect(screen.getByText('Mon équipe')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Mes formations' })).toBeTruthy();
});
