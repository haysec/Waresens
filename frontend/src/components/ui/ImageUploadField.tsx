import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ImageIcon, Link2, Trash2, Upload } from 'lucide-react';
import { Button } from './Button';
import { Input } from './Form';
import { cx } from './cx';

/** Image setting (logo…): preview on the background it will be used on, upload/replace, remove, and an
 * optional URL entry. `onUpload` receives the chosen file and returns the stored URL. */
export function ImageUploadField({ label, hint, value, onChange, onUpload, background = 'light', disabled, labels }: {
  label: ReactNode; hint?: ReactNode; value: string | null; onChange: (url: string | null) => void; onUpload: (file: File) => Promise<string | null>;
  background?: 'light' | 'dark'; disabled?: boolean;
  labels: { upload: string; replace: string; remove: string; useUrl: string; url: string; empty: string; uploading: string; placeholder?: string };
}) {
  const [busy, setBusy] = useState(false), [urlMode, setUrlMode] = useState(false), inputId = useId();
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try { const url = await onUpload(file); if (url) onChange(url); } finally { setBusy(false); }
  }
  return <div className="ui-image-field">
    <div className="ui-image-field-head"><span className="ui-label">{label}</span>{hint && <small className="ui-hint">{hint}</small>}</div>
    <div className="ui-image-field-row">
      <div className={cx('ui-image-preview', 'ui-image-preview-' + background)}>
        {value ? <img src={value} alt="" /> : <span className="ui-image-placeholder"><ImageIcon size={18} aria-hidden="true" />{labels.empty}</span>}
      </div>
      <div className="ui-image-actions">
        <label className={cx('ui-button ui-button-secondary ui-button-sm', (disabled || busy) && 'is-disabled')} htmlFor={inputId}>
          <Upload size={15} aria-hidden="true" />{busy ? labels.uploading : value ? labels.replace : labels.upload}
        </label>
        <input id={inputId} type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={disabled || busy}
          onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        {value && <Button size="sm" variant="ghost" icon={Trash2} disabled={disabled || busy} onClick={() => onChange(null)}>{labels.remove}</Button>}
        <Button size="sm" variant="ghost" icon={Link2} aria-expanded={urlMode} disabled={disabled} onClick={() => setUrlMode(v => !v)}>{labels.useUrl}</Button>
      </div>
    </div>
    {urlMode && <Input size="sm" aria-label={labels.url} value={value || ''} placeholder={labels.placeholder ?? '/media/…'} onChange={e => onChange(e.target.value || null)} />}
  </div>;
}
