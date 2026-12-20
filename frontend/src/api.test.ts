import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';

const update = { version: 'v1', revision: 4, position: 0, answers: { 'slide:0': 1 } };

describe('native API transport', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it('sends credentials, CSRF header and selected language with a progress update', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ progress: { revision: 5 } }), { status: 200 }));
    await api.save(12, update, 'en');
    expect(fetch).toHaveBeenCalledWith('/api/native/modules/12/progress?lang=en', expect.objectContaining({
      method: 'PATCH',
      credentials: 'same-origin',
      headers: expect.objectContaining({ 'X-Sensi-Request': '1', 'Content-Type': 'application/json' }),
      body: JSON.stringify(update),
    }));
  });

  it('never treats an HTTP conflict as a successful save', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ detail: 'revision mismatch' }), { status: 409 }));
    await expect(api.save(12, update, 'fr')).rejects.toMatchObject({ status: 409 });
  });

  it('keeps a network failure distinguishable from a saved result', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.submit(12, { ...update, idempotency_key: 'test-key' }, 'fr')).rejects.toEqual(new ApiError(0, 'network'));
  });

  it('does not turn an aborted read into a network error', async () => {
    const abort = new DOMException('Aborted', 'AbortError');
    vi.mocked(fetch).mockRejectedValue(abort);
    await expect(api.module(12, 'fr')).rejects.toBe(abort);
  });
});
