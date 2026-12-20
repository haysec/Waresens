import { AlertCircle, Check, LoaderCircle, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from './api';
import { t } from './i18n';
import type { Lang } from './types';
import logoLight from './assets/waresens-logo-light.png';
import logoDark from './assets/waresens-logo-dark.png';

export function Logo() {
  return <a className="brand" href="#/" aria-label="Waresens">
    <img className="brand-mark brand-mark-light" src={logoLight} alt="" />
    <img className="brand-mark brand-mark-dark" src={logoDark} alt="" />
  </a>;
}

export function Spinner({ label, small = false }: { label: string; small?: boolean }) {
  return <span className={small ? 'spinner-inline' : 'loading-state'} role="status">
    <LoaderCircle size={small ? 16 : 26} className="spin" /><span>{label}</span>
  </span>;
}

// Single implementation lives in the UI library; re-exported here for existing imports.
export { ProgressBar } from './components/ui/ProgressBar';

/** `lesson` picks the module-player wording ("ce module", revision conflicts); elsewhere the wording is neutral. */
export function errorMessage(error: unknown, lang: Lang, lesson = false) {
  if (!(error instanceof ApiError)) return t(lang, 'error');
  if (error.status === 0) return t(lang, 'networkError');
  if (error.status === 401) return t(lang, 'sessionExpired');
  if (error.status === 403) return t(lang, lesson ? 'forbidden' : 'forbiddenAction');
  if (error.status === 404) return t(lang, lesson ? 'notFound' : 'notFoundItem');
  if (error.status === 409) return t(lang, lesson ? 'conflict' : 'actionConflict');
  if (error.status === 422) return t(lang, 'invalidAnswer');
  if (error.status === 424) return t(lang, 'providerError');
  if (error.status >= 500) return t(lang, 'serverError');
  return t(lang, 'error');
}

/** `detail` also shows the server's own message (validation detail), when it is more than a generic code. */
export function ErrorNotice({ error, lang, children, detail = false, lesson = false }: { error: unknown; lang: Lang; children?: ReactNode; detail?: boolean; lesson?: boolean }) {
  const message = detail && error instanceof Error && error.message && !['network', 'request_failed'].includes(error.message) ? error.message : null;
  return <div className="notice notice-error" role="alert">
    <AlertCircle size={19} /><div><p>{errorMessage(error, lang, lesson)}</p>{message && <p className="notice-detail">{message}</p>}{children}</div>
  </div>;
}

export function OfflineNotice({ lang }: { lang: Lang }) {
  return <div className="notice notice-offline" role="status"><WifiOff size={18} /><p>{t(lang, 'offline')}</p></div>;
}

export function SavedStatus({ saving, lang }: { saving: boolean; lang: Lang }) {
  return <span className="saved-status" role="status" aria-live="polite">
    {saving ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}
    {t(lang, saving ? 'saving' : 'saved')}
  </span>;
}
