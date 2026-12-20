import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import { managementApi } from '../management-api';

/** Loads data with any API function (management or learner). A 401 calls `onSessionExpired`; the
 * request reruns when `key` changes or on `reload()`. */
export function useLoader<T>(load: (signal: AbortSignal) => Promise<T>, key: string, onSessionExpired: () => void) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<unknown>(null), [loading, setLoading] = useState(true), [tick, setTick] = useState(0);
  const expired = useRef(onSessionExpired); expired.current = onSessionExpired;
  const loader = useRef(load); loader.current = load;
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(null);
    loader.current(controller.signal).then(setData).catch(e => {
      if (e?.name === 'AbortError') return;
      if (e instanceof ApiError && e.status === 401) expired.current(); else setError(e);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [key, tick]);
  return { data, error, loading, reload: () => setTick(n => n + 1), setData };
}

/** GET `path` from the management API; a null path loads nothing (data stays null). */
export function useResource<T>(path: string | null, onSessionExpired: () => void) {
  return useLoader<T>(signal => path ? managementApi.get<T>(path, signal) : Promise.resolve(null as T), path ?? '', onSessionExpired);
}

/** Runs one mutation at a time with busy/error/message state. `run` resolves to true on success. */
export function useAction(onSessionExpired: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null), [message, setMessage] = useState('');
  async function run(fn: () => Promise<void>) {
    if (busy) return false;
    setBusy(true); setError(null); setMessage('');
    try { await fn(); return true; }
    catch (e) { if (e instanceof ApiError && e.status === 401) onSessionExpired(); else setError(e); return false; }
    finally { setBusy(false); }
  }
  return { busy, error, message, setError, setMessage, run };
}
