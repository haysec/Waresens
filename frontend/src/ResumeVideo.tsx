import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { mediaApi, type VideoContext } from './media-api';
import type { Lang, PublicLearningBlock } from './types';
import { t } from './i18n';

export function ResumeVideo({ block, lang, context, onError }: {
  block: Pick<PublicLearningBlock, 'id' | 'title' | 'url'>; lang: Lang;
  context?: VideoContext; onError: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const initialized = useRef(!context), mounted = useRef(true), writing = useRef(false), locked = useRef(false);
  const pending = useRef<number | null>(null), saved = useRef(0), lastRequest = useRef(0);
  const [loading, setLoading] = useState(!!context), [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);

  function restore() {
    const element = video.current;
    if (element && initialized.current && element.readyState >= 1 && Number.isFinite(element.duration)) {
      element.currentTime = Math.min(saved.current, Math.max(0, element.duration));
    }
  }
  async function persist(seconds: number, keepalive = false) {
    if (!context || !initialized.current || locked.current || !Number.isFinite(seconds)) return;
    const value = Math.round(Math.min(86400, Math.max(0, seconds)) * 10) / 10;
    if (value === saved.current && !writing.current) return;
    pending.current = value;
    if (writing.current) return;
    writing.current = true;
    try {
      while (pending.current !== null) {
        const next = pending.current; pending.current = null;
        const response = await mediaApi.save(context, block.id, next, keepalive || !mounted.current);
        saved.current = response.seconds;
        if (mounted.current) setError(null);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) context.onSessionExpired?.();
      if (err instanceof ApiError && err.status === 409) locked.current = true;
      pending.current = null;
      if (mounted.current) setError(err);
    } finally { writing.current = false; }
  }
  function capture(force = false) {
    if (!video.current || !initialized.current) return;
    const now = Date.now();
    if (force || now - lastRequest.current >= 5000) {
      lastRequest.current = now;
      void persist(video.current.currentTime);
    }
  }

  useEffect(() => {
    mounted.current = true;
    if (!context) return;
    const controller = new AbortController();
    initialized.current = false; setLoading(true); setError(null);
    mediaApi.read(context, controller.signal).then(response => {
      if (controller.signal.aborted) return;
      if (response.version !== context.version) throw new ApiError(409, 'Content changed');
      saved.current = response.bookmarks.find(item => item.block_id === block.id)?.seconds ?? 0;
      initialized.current = true; restore();
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) context.onSessionExpired?.();
      if (err instanceof ApiError && err.status === 409) locked.current = true;
      setError(err);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [context?.moduleId, context?.version, context?.lang, block.id, retry]);

  useEffect(() => {
    const element = video.current;
    const leaving = () => { if (element) void persist(element.currentTime, true); };
    const hidden = () => { if (document.visibilityState === 'hidden') leaving(); };
    window.addEventListener('pagehide', leaving);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      mounted.current = false; leaving();
      window.removeEventListener('pagehide', leaving);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  return <>
    <video ref={video} controls={!loading} playsInline preload="metadata" onError={onError}
      onLoadedMetadata={restore} onTimeUpdate={() => capture()} onPause={() => capture(true)} onEnded={() => capture(true)}
      aria-label={block.title} src={block.url} style={{ width: '100%', maxHeight: 480, background: '#080d12', borderRadius: 10 }}>
      {t(lang, 'video.yourBrowserCannotPlayThisVideo')}
    </video>
    {loading && <p className="question-hint" role="status">{t(lang, 'video.loadingYourVideoBookmark')}</p>}
    {error != null && <div className="notice" role="status">
      <p>{t(lang, 'video.yourVideoBookmarkCouldNotBe')}</p>
      <button type="button" className="button button-secondary" onClick={() => {
        if (locked.current) window.location.reload();
        else if (!initialized.current) setRetry(value => value + 1);
        else capture(true);
      }}>{locked.current ? (t(lang, 'video.reloadModule')) : (t(lang, 'video.retry'))}</button>
    </div>}
  </>;
}
