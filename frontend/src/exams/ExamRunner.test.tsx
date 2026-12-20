import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExamResultView, ExamRunner } from './ExamRunner';

afterEach(cleanup);
const questions = [
  { id: 1, type: 'mcq_single' as const, text: 'Que vérifier en premier ?', choices: ['L’expéditeur', 'La couleur'] },
  { id: 2, type: 'true_false' as const, text: 'Un lien raccourci est sûr.' },
];

it('answers one question per screen, then confirms before submitting', () => {
  const onAnswer = vi.fn(), onSubmit = vi.fn();
  const { rerender } = render(<ExamRunner questions={questions} answers={{}} lang="fr" busy={false} onAnswer={onAnswer} onSubmit={onSubmit} />);
  expect(screen.getByText('Question 1 sur 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /L’expéditeur/ }));
  expect(onAnswer).toHaveBeenCalledWith(1, 0);
  rerender(<ExamRunner questions={questions} answers={{ '1': 0 }} lang="fr" busy={false} onAnswer={onAnswer} onSubmit={onSubmit} />);
  fireEvent.click(screen.getByRole('button', { name: /Suivante/ }));
  fireEvent.click(screen.getByRole('button', { name: /Faux/ }));
  expect(onAnswer).toHaveBeenCalledWith(2, false);
  fireEvent.click(screen.getByRole('button', { name: /Remettre l’examen/ }));
  expect(screen.getByText(/1 question est sans réponse/)).toBeTruthy();  // the rerender did not include the second answer
  fireEvent.click(screen.getByRole('button', { name: /^Remettre$/ }));
  expect(onSubmit).toHaveBeenCalled();
});

it('shows topics to review without the answers, and corrections when allowed', () => {
  const topics = [{ course_id: 1, module_id: 2, course_title: 'Phishing', module_title: 'Les signaux', missed: 2 }];
  const { rerender } = render(<ExamResultView score={40} passed={false} threshold={70} topics={topics} corrections={null} lang="fr" />);
  expect(screen.getByText('Les signaux')).toBeTruthy();
  expect(screen.getByText(/corrections détaillées seront visibles/)).toBeTruthy();
  rerender(<ExamResultView score={100} passed threshold={70} topics={[]} lang="fr" corrections={[{ ...questions[0], answer: 0, expected: 0, correct: true, explanation: 'L’adresse trahit la fraude.' }]} />);
  expect(screen.getByText('Examen réussi')).toBeTruthy();
  expect(screen.getByText('L’adresse trahit la fraude.')).toBeTruthy();
});
