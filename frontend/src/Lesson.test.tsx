import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';
import { Lesson, submissionAnswers } from './Lesson';
import type { ModuleDetail, Progress, Result } from './types';

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, api: { ...actual.api, module: vi.fn(), save: vi.fn(), submit: vi.fn(), check: vi.fn() } };
});

function fixture(): ModuleDetail {
  return {
    id: 12, course_id: 2, course_title: 'Cybersécurité', title: 'Le phishing',
    description: 'Repérez les signaux.', category: 'phishing', type: 'interactive_slides',
    version: 'v1', threshold: 70,
    progress: { position: 0, completion_pct: 20, revision: 0, answers: {}, last_result: null },
    content: { slides: [{
      id: 'slide:0', title: 'Vérifier un message', body: 'Prenez le temps de vérifier.',
      question: { id: 'slide:0', text: 'Que faites-vous ?', choices: ['Cliquer', 'Vérifier'] },
    }] },
  };
}

function mount(data = fixture()) {
  vi.mocked(api.module).mockResolvedValue(data);
  render(<Lesson id={12} lang="fr" online={true} onSessionExpired={vi.fn()} />);
  return screen.findByRole('heading', { name: 'Vérifier un message' });
}

describe('server-authoritative learning flow', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Synchronous frames keep scroll/focus effects deterministic; nested requests (GSAP's ticker asks for
    // the next frame from inside a frame) are deferred so they cannot recurse forever.
    let inFrame = false;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      if (inFrame) return window.setTimeout(() => callback(0), 16);
      inFrame = true;
      try { callback(0); } finally { inFrame = false; }
      return 1;
    });
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('waits for the server before displaying a selected answer or new progress', async () => {
    let resolveSave!: (value: { progress: Progress }) => void;
    vi.mocked(api.save).mockReturnValue(new Promise(resolve => { resolveSave = resolve; }));
    await mount();
    const answer = screen.getByRole('button', { name: /B Vérifier/ });
    fireEvent.click(answer);
    expect(answer.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('20');
    await act(async () => resolveSave({ progress: {
      position: 0, completion_pct: 90, revision: 1, answers: { 'slide:0': 1 }, last_result: null,
    } }));
    expect(answer.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('90');
    expect(api.save).toHaveBeenCalledWith(12, expect.objectContaining({ revision: 0, answers: { 'slide:0': 1 } }), 'fr');
  });

  it('keeps the confirmed state and shows an error when saving fails', async () => {
    vi.mocked(api.save).mockRejectedValue(new ApiError(0, 'network'));
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /B Vérifier/ }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /B Vérifier/ }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('20');
    expect((screen.getByRole('button', { name: /Valider le module/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reuses the submission key after a lost response and only completes on server confirmation', async () => {
    const data = fixture();
    data.progress = { ...data.progress, completion_pct: 90, answers: { 'slide:0': 1 }, revision: 1 };
    const result: Result = {
      score: 100, raw_score: 1, max_score: 1, passed: true, threshold: 70, attempt_id: 7,
      feedback: [{ id: 'slide:0', correct: true, expected: 1, explanation: 'Vérifiez par un canal connu.' }],
    };
    vi.mocked(api.submit)
      .mockRejectedValueOnce(new ApiError(0, 'network'))
      .mockResolvedValueOnce({ progress: { ...data.progress, completion_pct: 100, revision: 2, last_result: result }, result });
    await mount(data);
    fireEvent.click(screen.getByRole('button', { name: /Valider le module/ }));
    await screen.findByRole('alert');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('90');
    await waitFor(() => expect((screen.getByRole('button', { name: /Valider le module/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /Valider le module/ }));
    await screen.findByRole('heading', { name: 'De bons réflexes, bien ancrés.' });
    const calls = vi.mocked(api.submit).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toEqual(calls[1][1]);
    expect(calls[0][1].idempotency_key).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });

  it('blocks further writes after a revision conflict until the module is reloaded', async () => {
    vi.mocked(api.save).mockRejectedValue(new ApiError(409, 'revision mismatch'));
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /B Vérifier/ }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /B Vérifier/ }).matches(':disabled')).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Recharger le module' }));
    await screen.findByRole('heading', { name: 'Vérifier un message' });
    expect((screen.getByRole('button', { name: /B Vérifier/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('only checks a single-choice answer after explicit validation, and shows correct/incorrect feedback', async () => {
    vi.mocked(api.save).mockResolvedValue({ progress: { ...fixture().progress, answers: { 'slide:0': 1 }, revision: 1 } });
    vi.mocked(api.check).mockResolvedValue({ correct: true, explanation: 'Bien vu, vérifiez toujours.', expected: 1 });
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /B Vérifier/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /B Vérifier/ }).getAttribute('aria-pressed')).toBe('true'));
    expect(api.check).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Vérifier ma réponse' }));
    await waitFor(() => expect(api.check).toHaveBeenCalledWith(12, { version: 'v1', question_id: 'slide:0', answer: 1 }, 'fr'));
    expect(await screen.findByText('Bien vu, vérifiez toujours.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: /B Vérifier/ }).className).toContain('correct'));
  });

  it('requires an explicit check for multiple-choice answers instead of checking on every toggle', async () => {
    const data: ModuleDetail = {
      id: 12, course_id: 2, course_title: 'Cybersécurité', title: 'Le phishing',
      description: 'Repérez les signaux.', category: 'phishing', type: 'learning_blocks', version: 'v1', threshold: 70,
      progress: { position: 0, completion_pct: 20, revision: 0, answers: {}, last_result: null },
      content: { schema_version: 1, blocks: [{
        id: 'quiz:0', kind: 'mcq_multiple', title: 'Bons réflexes', body: '',
        question: { id: 'quiz:0', type: 'mcq_multiple', text: 'Que faites-vous ?', choices: ['Cliquer', 'Vérifier', 'Signaler'] },
      }] },
    };
    vi.mocked(api.save).mockResolvedValue({ progress: { ...data.progress, answers: { 'quiz:0': [1] }, revision: 1 } });
    vi.mocked(api.check).mockResolvedValue({ correct: false, explanation: '', expected: [] });
    vi.mocked(api.module).mockResolvedValue(data);
    render(<Lesson id={12} lang="fr" online={true} onSessionExpired={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Bons réflexes' });
    fireEvent.click(screen.getByRole('button', { name: /B Vérifier/ }));
    const checkButton = await screen.findByRole('button', { name: 'Vérifier mes réponses' }) as HTMLButtonElement;
    expect(api.check).not.toHaveBeenCalled();
    // The button only becomes active once the answer is registered; under load that can lag the toggle.
    await waitFor(() => expect(checkButton.disabled).toBe(false), { timeout: 3000 });
    fireEvent.click(checkButton);
    // The answer is saved with a debounce first; allow for it on a loaded machine.
    await waitFor(() => expect(api.check).toHaveBeenCalledWith(12, { version: 'v1', question_id: 'quiz:0', answer: [1] }, 'fr'), { timeout: 3000 });
  });

  it('includes unselected phishing fields as safe when submitting', () => {
    const data: ModuleDetail = {
      ...fixture(), type: 'phishing_sim',
      content: {
        from: { id: 'from', text: 'support@example.invalid', interactive: true },
        subject: { id: 'subject', text: 'Information', interactive: true },
        segments: [{ id: 'body:0', text: 'Cliquer ici', interactive: true, is_break: false }],
      },
      progress: { ...fixture().progress, answers: { from: true } },
    };
    expect(submissionAnswers(data)).toEqual({ from: true, subject: false, 'body:0': false });
  });
});

