import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InteractiveBlocks } from './InteractiveBlocks';
import type { PublicLearningBlock } from './types';

const items = [
  { id: 'one', title: 'Vérifier', body: 'Contenu du premier sujet.' },
  { id: 'two', title: 'Protéger', body: 'Contenu du deuxième sujet.' },
  { id: 'three', title: 'Récupérer', body: 'Contenu du troisième sujet.' },
];
const block = (kind: PublicLearningBlock['kind']): PublicLearningBlock => ({
  id: 'exploration', kind, title: 'Parcours à explorer', body: 'Introduction rendue par le lecteur.', items,
  cards: [{ front: '# Première question', back: '# Première explication\n\nUn conseil utile.' },
    { front: '# Deuxième question', back: '# Deuxième explication\n\nUn autre conseil.' }],
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('exposes only one face per card and keeps the same focused flip control', () => {
  render(<InteractiveBlocks block={block('flashcards')} lang="fr" />);
  expect(screen.queryByText('Introduction rendue par le lecteur.')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Première question' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Première explication' })).toBeNull();
  const button = screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' });
  const answer = document.getElementById(button.getAttribute('aria-controls')!)!;
  expect(answer.getAttribute('aria-hidden')).toBe('true');
  button.focus(); fireEvent.click(button);
  expect(screen.queryByRole('heading', { name: 'Première question' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Première explication' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Deuxième question' })).toBeTruthy();
  expect(answer.getAttribute('aria-hidden')).toBe('false');
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getAllByRole('heading')).toHaveLength(2);
});

it('flips using Enter and Space without repeating on a held key', () => {
  render(<InteractiveBlocks block={block('flashcards')} lang="fr" />);
  const button = screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' });
  expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(false);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(button, { key: 'Enter', repeat: true });
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(fireEvent.keyDown(button, { key: ' ' })).toBe(false);
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

it('renders the complete long answer safely without an accessible duplicate', () => {
  const long = 'Une réponse pédagogique complète. '.repeat(220);
  const value = { ...block('flashcards'), cards: [{ front: '# Question', back: '# Réponse\n\n' + long + '\n\n<script>unsafe()</script>' }] };
  const { container } = render(<InteractiveBlocks block={value} lang="fr" />);
  fireEvent.click(screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' }));
  const heading = screen.getByRole('heading', { name: 'Réponse' });
  const face = heading.closest('[aria-hidden]')!;
  expect(face.getAttribute('aria-hidden')).toBe('false');
  expect(face.textContent).toContain(long.trim());
  expect(face.textContent).toContain('<script>unsafe()</script>');
  expect(container.querySelector('script')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Question' })).toBeNull();
});

it('resets explored faces when identity, language or content changes', () => {
  const value = block('flashcards');
  const view = render(<InteractiveBlocks block={value} lang="fr" />);
  fireEvent.click(screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' }));
  view.rerender(<InteractiveBlocks block={{ ...value, id: 'another' }} lang="fr" />);
  expect(screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' }));
  view.rerender(<InteractiveBlocks block={{ ...value, id: 'another' }} lang="en" />);
  expect(screen.getByRole('button', { name: 'Reveal the answer on card 1' }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Reveal the answer on card 1' }));
  view.rerender(<InteractiveBlocks block={{ ...value, id: 'another', cards: [{ front: 'New question', back: 'New answer' }] }} lang="en" />);
  expect(screen.getByRole('button', { name: 'Reveal the answer on card 1' }).getAttribute('aria-expanded')).toBe('false');
});

it('opens exactly one accordion panel at a time, with correct control relationships', () => {
  render(<InteractiveBlocks block={block('accordion')} lang="fr" />);
  const first = screen.getByRole('button', { name: 'Vérifier' });
  const second = screen.getByRole('button', { name: 'Protéger' });
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.click(first);
  const panel = document.getElementById(first.getAttribute('aria-controls')!)!;
  expect(panel.getAttribute('aria-labelledby')).toBe(first.id);
  expect(within(panel).getByText(items[0].body)).toBeTruthy();
  expect(first.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(second);
  expect(first.getAttribute('aria-expanded')).toBe('false');
  expect(second.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(second);
  expect(second.getAttribute('aria-expanded')).toBe('false');
});

it('uses roving focus and Arrow/Home/End keys to select exactly one tab panel', () => {
  const parentKey = vi.fn();
  const panelFor = (tab: HTMLElement) => document.getElementById(tab.getAttribute('aria-controls')!)!;
  render(<div onKeyDown={parentKey}><InteractiveBlocks block={block('tabs')} lang="fr" /></div>);
  const tabs = screen.getAllByRole('tab');
  expect(tabs.map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
  expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
  tabs[0].focus(); fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
  expect(document.activeElement).toBe(tabs[1]);
  expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  expect(panelFor(tabs[1]).textContent).toContain(items[1].body);
  expect(panelFor(tabs[1]).hidden).toBe(false);
  expect(parentKey).not.toHaveBeenCalled();
  fireEvent.keyDown(tabs[1], { key: 'End' });
  expect(document.activeElement).toBe(tabs[2]);
  fireEvent.keyDown(tabs[2], { key: 'Home' });
  expect(document.activeElement).toBe(tabs[0]);
  fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(tabs[2]);
  expect(tabs.map(tab => tab.tabIndex)).toEqual([-1, -1, 0]);
  expect(panelFor(tabs[2]).hidden).toBe(false);
});

it('moves a carousel only on request, exposes pagination and hides outgoing text from accessibility', () => {
  vi.useFakeTimers();
  render(<InteractiveBlocks block={block('carousel')} lang="fr" />);
  expect(screen.getByRole('heading', { name: items[0].title })).toBeTruthy();
  vi.advanceTimersByTime(60000);
  expect(screen.getByRole('heading', { name: items[0].title })).toBeTruthy();
  const previous = screen.getByRole('button', { name: 'Élément précédent' });
  const next = screen.getByRole('button', { name: 'Élément suivant' });
  expect((previous as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(next);
  expect(screen.queryByRole('heading', { name: items[0].title })).toBeNull();
  expect(screen.getByRole('heading', { name: items[1].title })).toBeTruthy();
  const activeSlide = screen.getByRole('group', { name: 'Élément 2 sur 3' });
  expect(activeSlide.className).toContain('ib-slide-forward');
  act(() => { vi.advanceTimersByTime(400); }); // let the transition lock clear before navigating again
  fireEvent.keyDown(next, { key: 'End' });
  expect(screen.getByRole('heading', { name: items[2].title })).toBeTruthy();
  expect((next as HTMLButtonElement).disabled).toBe(true);
  act(() => { vi.advanceTimersByTime(400); });
  fireEvent.click(screen.getByRole('button', { name: 'Afficher l’élément 1' }));
  expect(screen.getByRole('heading', { name: items[0].title })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Élément 1 sur 3' }).className).toContain('ib-slide-backward');
  expect(screen.getByRole('button', { name: 'Afficher l’élément 1' }).getAttribute('aria-current')).toBe('true');
});

it('accepts horizontal swipe without intercepting vertical movement', () => {
  const { container } = render(<InteractiveBlocks block={block('carousel')} lang="en" />);
  const stage = container.querySelector('.ib-carousel-stage')!;
  function pointer(type: string, x: number, y: number) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 3, isPrimary: true, button: 0, clientX: x, clientY: y });
    fireEvent(stage, event);
    expect(event.defaultPrevented).toBe(false);
  }
  pointer('pointerdown', 200, 100); pointer('pointerup', 190, 240);
  expect(screen.getByRole('heading', { name: items[0].title })).toBeTruthy();
  pointer('pointerdown', 220, 100); pointer('pointerup', 90, 115);
  expect(screen.getByRole('heading', { name: items[1].title })).toBeTruthy();
});

it('resets carousel position when the language changes and never calls a network API', () => {
  const request = vi.fn(); vi.stubGlobal('fetch', request);
  const value = block('carousel');
  const view = render(<InteractiveBlocks block={value} lang="fr" />);
  fireEvent.click(screen.getByRole('button', { name: 'Élément suivant' }));
  view.rerender(<InteractiveBlocks block={value} lang="en" />);
  expect(screen.getByRole('heading', { name: items[0].title })).toBeTruthy();
  view.rerender(<InteractiveBlocks block={block('flashcards')} lang="fr" />);
  fireEvent.click(screen.getByRole('button', { name: 'Révéler la réponse de la carte 1' }));
  view.rerender(<InteractiveBlocks block={block('accordion')} lang="fr" />);
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier' }));
  view.rerender(<InteractiveBlocks block={block('tabs')} lang="fr" />);
  fireEvent.click(screen.getByRole('tab', { name: 'Protéger' }));
  expect(request).not.toHaveBeenCalled();
});
