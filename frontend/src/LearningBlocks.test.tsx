import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { Lesson } from './Lesson';
import type { ModuleDetail, PublicLearningBlock } from './types';

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, api: { ...actual.api, module: vi.fn(), save: vi.fn(), submit: vi.fn() } };
});

function lesson(...blocks: PublicLearningBlock[]): ModuleDetail {
  return {
    id: 9, course_id: 1, course_title: 'Cours', title: 'Cours test', description: '',
    category: 'phishing', type: 'learning_blocks', version: 'v1', threshold: 70,
    progress: { position: 0, completion_pct: 0, revision: 0, answers: {}, last_result: null },
    content: { schema_version: 1, blocks },
  };
}
const textBlock: PublicLearningBlock = { id: 'intro', kind: 'text', title: 'Leçon', body: 'Un conseil.', ack_id: 'ack:intro' };

beforeEach(() => {
  vi.resetAllMocks();
  // Synchronous frames keep effects deterministic; nested requests (GSAP's ticker asks for the next
  // frame from inside a frame) are deferred so they cannot recurse forever.
  let inFrame = false;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    if (inFrame) return window.setTimeout(() => callback(0), 16);
    inFrame = true;
    try { callback(0); } finally { inFrame = false; }
    return 1;
  });
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(api.save).mockImplementation(async (_id, data) => ({
    progress: { ...data, revision: data.revision + 1, completion_pct: 90, last_result: null },
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function mount(value: ModuleDetail) {
  vi.mocked(api.module).mockResolvedValue(value);
  render(<Lesson id={9} lang="fr" online={true} onSessionExpired={vi.fn()} />);
  await screen.findByRole('heading', { name: 'Leçon' });
}

it('auto-confirms informational content and hides assessment scores', async () => {
  const value = lesson(textBlock);
  const result = { score: 100, raw_score: 0, max_score: 0, passed: true, threshold: 70, feedback: [], attempt_id: 1 };
  vi.mocked(api.submit).mockResolvedValue({ progress: {
    ...value.progress, answers: { 'ack:intro': true }, completion_pct: 100, revision: 2, last_result: result,
  }, result });
  await mount(value);
  expect(screen.queryByRole('button', { name: /Je confirme avoir consulté/ })).toBeNull();
  expect((screen.getByRole('button', { name: /Valider le module/ }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /Valider le module/ }));
  await screen.findByRole('heading', { name: 'Parcours terminé.' });
  expect(screen.queryByText('Votre score')).toBeNull();
  expect(api.submit).toHaveBeenCalledWith(9, expect.objectContaining({ answers: { 'ack:intro': true } }), 'fr');
});

it('persists the complete set of multiple choices', async () => {
  await mount(lesson({ id: 'pick', kind: 'mcq_multiple', title: 'Leçon', body: 'Sélectionnez.',
    question: { id: 'pick', type: 'mcq_multiple', text: 'Sélectionnez.', choices: ['Alpha', 'Beta', 'Gamma'] } }));
  fireEvent.click(screen.getByRole('button', { name: 'A Alpha' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'A Alpha' }).getAttribute('aria-pressed')).toBe('true'));
  fireEvent.click(screen.getByRole('button', { name: 'C Gamma' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'C Gamma' }).getAttribute('aria-pressed')).toBe('true'));
  expect(api.save).toHaveBeenLastCalledWith(9, expect.objectContaining({ revision: 1, answers: { pick: [0, 2] } }), 'fr');
});

it('accepts false as an answered true/false question', async () => {
  await mount(lesson({ id: 'bool', kind: 'true_false', title: 'Leçon', body: 'Vraiment ?',
    question: { id: 'bool', type: 'true_false', text: 'Vraiment ?' } }));
  fireEvent.click(screen.getByRole('button', { name: 'Faux' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Faux' }).getAttribute('aria-pressed')).toBe('true'));
  expect(api.save).toHaveBeenCalledWith(9, expect.objectContaining({ answers: { bool: false } }), 'fr');
  expect((screen.getByRole('button', { name: /Valider le module/ }) as HTMLButtonElement).disabled).toBe(false);
});

it('shows a local video and transcript without auto-completing on ended', async () => {
  await mount(lesson({ ...textBlock, kind: 'video', url: '/media/native/reflexes-fr.mp4', transcript: 'Transcription accessible.' }));
  const video = document.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('/media/native/reflexes-fr.mp4');
  expect(screen.getByText('Transcription accessible.')).toBeTruthy();
  expect(document.querySelector('iframe')).toBeNull();
  fireEvent.ended(video);
  expect(api.save).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
});


it('keeps interaction exploration local while every block stays visible together', async () => {
  const panels = [{ id: 'first', title: 'Premier sujet', body: 'Première explication.' }, { id: 'second', title: 'Second sujet', body: 'Seconde explication.' }];
  await mount(lesson({ ...textBlock, kind: 'tabs', items: panels }, { ...textBlock, id: 'next', title: 'Étape suivante', ack_id: 'ack:next' }));
  expect(screen.getByRole('heading', { name: 'Étape suivante' })).toBeTruthy();
  const first = screen.getByRole('tab', { name: /Premier sujet/ });
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: /Second sujet/ }).getAttribute('aria-selected')).toBe('true');
  expect(api.save).not.toHaveBeenCalled();
  expect(api.submit).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Je confirme avoir consulté/ })).toBeNull();
  expect((screen.getByRole('button', { name: /Valider le module/ }) as HTMLButtonElement).disabled).toBe(false);
});

