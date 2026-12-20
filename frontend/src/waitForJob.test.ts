import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { waitForJob } from './management-api';

const NOW = { first: 0, interval: 0 };
const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const job = (fields: Record<string, unknown>) => reply({ job: { id: 'j1', kind: 'course_draft', ...fields } });

describe('waitForJob', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('polls until the job succeeds and returns its result', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(job({ status: 'running' })).mockResolvedValueOnce(job({ status: 'succeeded', result: { course: { title: 'T' } } }));
    await expect(waitForJob('j1', undefined, NOW)).resolves.toEqual({ course: { title: 'T' } });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('surfaces the server-side failure reason', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(job({ status: 'failed', error: 'OpenRouter rejected the configured API key.', error_status: 424 }));
    await expect(waitForJob('j1', undefined, NOW)).rejects.toEqual(new ApiError(424, 'OpenRouter rejected the configured API key.'));
  });

  it('retries a proxy error page instead of giving up', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(reply('<html>Bad gateway</html>', 502)).mockResolvedValueOnce(job({ status: 'succeeded', result: 1 }));
    await expect(waitForJob('j1', undefined, NOW)).resolves.toBe(1);
  });

  it('does not retry an unknown job', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(reply({ detail: 'Record not found' }, 404));
    await expect(waitForJob('j1', undefined, NOW)).rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
