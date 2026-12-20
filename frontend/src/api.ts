import type { Answer, Answers, ModuleDetail, ModuleSummary, Progress, Result, SimulationState, User } from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/native' + path, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Sensi-Request': '1',
        ...options.headers,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'network');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, typeof body?.detail === 'string' ? body.detail : 'request_failed');
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export interface ProgressUpdate {
  version: string;
  revision: number;
  position: number;
  answers: Answers;
}

export const api = {
  me: (signal?: AbortSignal) => request<{ user: User }>('/me', { signal }),
  login: (email: string, password: string) => request<{ user: User }>('/login', {
    method: 'POST', body: JSON.stringify({ email, password }),
  }),
  logout: () => request<void>('/logout', { method: 'POST' }),
  modules: (lang: string, signal?: AbortSignal) => request<{ modules: ModuleSummary[]; user: User }>(
    '/modules?lang=' + encodeURIComponent(lang), { signal },
  ),
  module: (id: number, lang: string, signal?: AbortSignal) => request<ModuleDetail>(
    '/modules/' + id + '?lang=' + encodeURIComponent(lang), { signal },
  ),
  save: (id: number, data: ProgressUpdate, lang: string) => request<{ progress: Progress }>(
    '/modules/' + id + '/progress?lang=' + encodeURIComponent(lang), { method: 'PATCH', body: JSON.stringify(data) },
  ),
  submit: (id: number, data: ProgressUpdate & { idempotency_key: string }, lang: string) =>
    request<{ progress: Progress; result: Result }>(
      '/modules/' + id + '/submit?lang=' + encodeURIComponent(lang), { method: 'POST', body: JSON.stringify(data) },
    ),
  simulationAct: (id: number, data: { version: string; revision: number; node_id: string; action_id: string }, lang: string) =>
    request<{ progress: Progress; simulation: SimulationState }>(
      '/modules/' + id + '/simulation/act?lang=' + encodeURIComponent(lang), { method: 'POST', body: JSON.stringify(data) },
    ),
  simulationRestart: (id: number, data: { version: string; revision: number }, lang: string) =>
    request<{ progress: Progress; simulation: SimulationState }>(
      '/modules/' + id + '/simulation/restart?lang=' + encodeURIComponent(lang), { method: 'POST', body: JSON.stringify(data) },
    ),
  check: (id: number, data: { version: string; question_id: string; answer: unknown }, lang: string) =>
    request<{ correct: boolean; explanation: string; expected: Answer }>(
      '/modules/' + id + '/check?lang=' + encodeURIComponent(lang), { method: 'POST', body: JSON.stringify(data) },
    ),
};




