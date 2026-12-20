import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCheck, CheckCircle2, CircleDashed, Globe, Languages, LoaderCircle, RefreshCw, RotateCcw, Save, SearchX, Sparkles, XCircle } from 'lucide-react';
import type { Lang } from '../types';
import type { ManagedModule, TranslationDashboard, TranslationEntry, TranslationStatus } from '../management-types';
import { managementApi, waitForJob } from '../management-api';
import { useStaggerReveal } from '../animations';
import { Badge, Button, Card, CardHeader, CheckCard, EmptyState, Field, FilterBar, KpiCard, LoadingState, Modal, Pagination, ProgressBar, SearchInput, Segmented, Select, StatusBadge, TextArea, toast, type Tone } from '../components/ui';
import { parseServerDate } from '../components/shared/audit';
import { moduleNumber } from './CourseOutline';
import { t } from '../i18n';
import { useStudio } from './context';
import { COURSE_LANGUAGES } from '../languages';

/** Target languages of course translations: every course language except the French source. */
export const TRANSLATION_LANGUAGES = COURSE_LANGUAGES.filter(language => language.code !== 'fr');
const STATUSES: TranslationStatus[] = ['missing', 'generated', 'reviewed', 'outdated'];
const STATUS_TONES: Record<TranslationStatus, Tone> = { missing: 'slate', generated: 'primary', reviewed: 'success', outdated: 'warning' };
export function statusLabel(status: string, lang: Lang) {
  return t(lang, `studio.translationStatus.${status as TranslationStatus}`);
}
const pluralLabel = (status: string, lang: Lang) => t(lang, `studio.translationStatusPlural.${status as TranslationStatus}`);
type Scope = { scope: string; scope_id: number; block_id?: string };
/** Entries come course first, then each module followed by its blocks and questions: the last module
 *  entry seen is the owner of the block/question entries that follow it. */
function withGroups(entries: TranslationEntry[]) {
  let current = 'course';
  return entries.map(entry => { if (entry.scope === 'module') current = 'module:' + entry.scope_id; else if (entry.scope === 'course') current = 'course'; return { entry, group: current }; });
}
type BatchProgress = { total: number; done: string[]; failed: Record<string, string>; running: string[]; langs: string[] };
const languageName = (code: string) => TRANSLATION_LANGUAGES.find(l => l.code === code)?.label || code.toUpperCase();

function BatchProgressPanel({ batch, lang }: { batch: BatchProgress; lang: Lang }) {
  const codes = batch.langs.length ? batch.langs : [...batch.done, ...batch.running, ...Object.keys(batch.failed)];
  const total = batch.total || codes.length, finished = batch.done.length + Object.keys(batch.failed).length;
  return <div className="ce-batch" role="status" aria-live="polite">
    <div className="ce-batch-head"><strong>{t(lang, 'studio.translatingEveryLanguage')}</strong>
      <span className="ui-muted">{total ? `${finished}/${total}` : t(lang, 'studio.starting')}</span></div>
    <ProgressBar size="md" tone="primary" value={total ? (finished / total) * 100 : 0} label={t(lang, 'studio.translationProgress')} />
    <div className="ui-chips">{codes.map(code => batch.done.includes(code) ? <Badge key={code} tone="success" icon={CheckCircle2}>{languageName(code)}</Badge>
      : batch.failed[code] ? <Badge key={code} tone="danger" icon={XCircle} title={batch.failed[code]}>{languageName(code)}</Badge>
      : batch.running.includes(code) ? <Badge key={code} tone="primary" icon={LoaderCircle} className="ce-batch-running">{languageName(code)}</Badge>
      : <Badge key={code} tone="neutral">{languageName(code)}</Badge>)}</div>
  </div>;
}

function LanguagesDialog({ lang, onClose, onStart }: { lang: Lang; onClose: () => void; onStart: (langs: string[]) => void }) {
  const [selected, setSelected] = useState(TRANSLATION_LANGUAGES.map(l => l.code));
  const all = selected.length === TRANSLATION_LANGUAGES.length;
  return <Modal title={t(lang, 'studio.translateIntoEveryLanguage')}
    subtitle={t(lang, 'studio.oneTranslationPerLanguageChainedIn')}
    icon={<Languages size={20} />} onClose={onClose}
    footer={<><Button onClick={onClose}>{t(lang, 'studio.cancel')}</Button>
      <Button variant="primary" icon={Sparkles} disabled={!selected.length} onClick={() => onStart(selected)}>{t(lang, 'studio.translateInto', { count: selected.length })}</Button></>}>
    <div className="ui-form">
      <div className="ce-batch-select"><span className="ui-label">{t(lang, 'studio.targetLanguages')}</span>
        <Button size="sm" variant="ghost" onClick={() => setSelected(all ? [] : TRANSLATION_LANGUAGES.map(l => l.code))}>{all ? t(lang, 'studio.clearAll') : t(lang, 'studio.selectAll')}</Button></div>
      <div className="ui-cols-2">{TRANSLATION_LANGUAGES.map(l => <CheckCard key={l.code} checked={selected.includes(l.code)} description={l.code.toUpperCase()}
        onChange={on => setSelected(list => on ? [...list, l.code] : list.filter(code => code !== l.code))}>{l.label}</CheckCard>)}</div>
      <p className="ui-hint">{t(lang, 'studio.costGrowsWithTheNumberOf')}</p>
    </div>
  </Modal>;
}
const entryKey = (entry: TranslationEntry) => entry.scope + ':' + entry.scope_id + ':' + entry.block_id + ':' + entry.field;

/** Course translation workspace: target language, generation, status KPIs, filters and compact cards. */
export function TranslationWorkspace({ courseId, modules, lang, onError }: { courseId: number; modules: ManagedModule[]; lang: Lang; onError: (e: unknown) => void }) {
  const { role } = useStudio();
  const [targetLang, setTargetLang] = useState<string>(TRANSLATION_LANGUAGES[0].code);
  const [dashboard, setDashboard] = useState<TranslationDashboard | null>(null);
  const [loading, setLoading] = useState(false), [working, setWorking] = useState<null | 'generate' | 'validate' | 'regenerate'>(null);
  const [status, setStatus] = useState<'all' | TranslationStatus>('all'), [group, setGroup] = useState('all'), [search, setSearch] = useState('');
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10);
  const [aiConnection, setAiConnection] = useState(false), [choosing, setChoosing] = useState(false), [batch, setBatch] = useState<BatchProgress | null>(null);
  const batchKey = 'waresens-translation-batch-' + courseId;
  useEffect(() => {
    managementApi.get<{ integration: { configured: boolean } }>('/integration')
      .then(r => setAiConnection(r.integration.configured)).catch(() => {});
    let pending: string | null = null;
    try { pending = localStorage.getItem(batchKey); } catch { /* storage unavailable */ }
    if (pending) void followBatch(pending, []);
  }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One job translating the whole course into several languages; its id survives a reload. */
  async function followBatch(id: string, langs: string[]) {
    setBatch({ total: langs.length, done: [], failed: {}, running: [], langs });
    try {
      const result = await waitForJob<{ done: string[]; failed: Record<string, string> }>(id, undefined, { first: 5000, interval: 8000,
        onProgress: value => setBatch(current => ({ ...(value as BatchProgress), langs: current?.langs.length ? current.langs : [] })) });
      const failed = Object.keys(result.failed);
      toast.success(t(lang, 'studio.languageSTranslated', { length: result.done.length }),
        failed.length ? t(lang, 'studio.failed') + failed.map(code => code.toUpperCase()).join(', ') : undefined);
      if (failed.length) toast.warning(t(lang, 'studio.someLanguagesFailed'), Object.entries(result.failed).map(([code, msg]) => code.toUpperCase() + ' — ' + msg).join(' · '));
      await load();
    } catch (e) { onError(e); }
    finally { setBatch(null); try { localStorage.removeItem(batchKey); } catch { /* storage unavailable */ } }
  }
  async function startBatch(langs: string[]) {
    setChoosing(false);
    try {
      const { job } = await managementApi.post<{ job: { id: string } }>('/integration/translations/generate-all', { scope_id: courseId, langs });
      try { localStorage.setItem(batchKey, job.id); } catch { /* storage unavailable */ }
      await followBatch(job.id, langs);
    } catch (e) { onError(e); }
  }
  useEffect(() => { setPage(1); }, [status, group, search, targetLang]);
  const target = TRANSLATION_LANGUAGES.find(l => l.code === targetLang)?.label || targetLang;

  async function load(nextLang = targetLang) {
    setLoading(true);
    try { setDashboard(await managementApi.get<TranslationDashboard>('/studio/courses/' + courseId + '/translations?lang=' + nextLang)); }
    catch (e) { onError(e); } finally { setLoading(false); }
  }
  useEffect(() => { void load(targetLang); }, [courseId, targetLang]); // eslint-disable-line react-hooks/exhaustive-deps

  // The AI connection when configured (background job polled by the browser), otherwise the local model. The API
  // only translates missing or outdated fields; resolves to false when everything was already up to date.
  async function generateScope(scope: Scope): Promise<boolean> {
    const payload = { ...scope, lang: targetLang };
    const { integration } = await managementApi.get<{ integration: { configured: boolean } }>('/integration');
    if (integration.configured) {
      const { job } = await managementApi.post<{ job: { id: string } | null }>('/integration/translations/generate', payload);
      if (!job) return false;
      await waitForJob(job.id);
      return true;
    }
    // The server's own local model only serves the catalogue: an organisation translates with its connection.
    if (role !== 'superadmin') throw new Error(t(lang, 'studio.configureAiConnectionToTranslate'));
    const result = await managementApi.post<{ up_to_date?: boolean }>('/superadmin/ai/translations/generate', payload);
    return !result?.up_to_date;
  }
  async function run(kind: 'generate' | 'validate' | 'regenerate', work: () => Promise<string | null>) {
    setWorking(kind);
    try { const done = await work(); await load(); if (done) toast.success(done); }
    catch (e) { onError(e); } finally { setWorking(null); }
  }
  const narrowScope = (entry: TranslationEntry, owner: string): Scope => entry.scope === 'block' ? { scope: 'block', scope_id: entry.scope_id, block_id: entry.block_id }
    : entry.scope === 'module' ? { scope: 'module', scope_id: entry.scope_id }
    : owner.startsWith('module:') ? { scope: 'module', scope_id: Number(owner.slice(7)) } : { scope: 'course', scope_id: courseId };

  const grouped = useMemo(() => withGroups(dashboard?.entries || []), [dashboard]);
  const query = search.trim().toLowerCase();
  const visible = grouped.filter(({ entry, group: owner }) => (status === 'all' || entry.status === status) && (group === 'all' || owner === group)
    && (!query || (entry.field + ' ' + entry.scope + ' ' + entry.canonical + ' ' + (entry.value || '')).toLowerCase().includes(query)));
  const inScope = grouped.filter(({ group: owner }) => group === 'all' || owner === group);
  const generated = inScope.filter(({ entry }) => entry.status === 'generated'), outdated = inScope.filter(({ entry }) => entry.status === 'outdated');
  const counts = dashboard?.counts;
  const pages = Math.max(1, Math.ceil(visible.length / pageSize)), current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * pageSize, current * pageSize);
  const cards = useStaggerReveal<HTMLDivElement>([current, pageSize, visible.length, status, group, targetLang]);

  async function save(entry: TranslationEntry, value: string) {
    await managementApi.patch('/studio/translations', { scope: entry.scope, scope_id: entry.scope_id, block_id: entry.block_id, field: entry.field, lang: targetLang, value });
    await load();
    toast.success(t(lang, 'studio.translationReviewed'), entry.field);
  }
  const validateAll = () => run('validate', async () => {
    for (const { entry } of generated) await managementApi.patch('/studio/translations', { scope: entry.scope, scope_id: entry.scope_id, block_id: entry.block_id, field: entry.field, lang: targetLang, value: entry.value || '' });
    return t(lang, 'studio.translationSReviewed', { length: generated.length });
  });
  const regenerateOutdated = () => run('regenerate', async () => {
    // One call for the whole course: the API only retranslates outdated (and missing) fields.
    return await generateScope({ scope: 'course', scope_id: courseId }) ? t(lang, 'studio.outdatedTranslationsRegenerated') : t(lang, 'studio.alreadyUpToDate');
  });
  const regenerateOne = (entry: TranslationEntry, owner: string) => run('regenerate', async () => {
    return await generateScope(narrowScope(entry, owner)) ? t(lang, 'studio.translationRegenerated') : t(lang, 'studio.alreadyUpToDate');
  });

  const groupOptions = [{ value: 'all', label: t(lang, 'studio.wholeCourse') }, { value: 'course', label: t(lang, 'studio.courseDetails') },
    ...modules.map((module, index) => ({ value: 'module:' + module.id, label: t(lang, 'studio.module2') + moduleNumber(index) + ' · ' + module.title }))];

  return <div className="ce-translations">
    <Card padding="md">
      <CardHeader icon={Globe} title={t(lang, 'studio.translations')} description={t(lang, 'studio.manageTheLanguageVersionsOfThis')}
        actions={<div className="ce-translation-actions">
          <Field label={t(lang, 'studio.targetLanguage')} className="ce-inline-field"><Select size="sm" value={targetLang} onChange={e => setTargetLang(e.target.value)} options={TRANSLATION_LANGUAGES.map(l => ({ value: l.code, label: l.label }))} /></Field>
          <Button icon={Languages} disabled={!!working || !!batch || !aiConnection} title={aiConnection ? undefined : t(lang, 'studio.configureAiConnectionToTranslate')}
            onClick={() => setChoosing(true)}>{t(lang, 'studio.allLanguages')}</Button>
          <Button variant="primary" icon={Sparkles} loading={working === 'generate'} disabled={!!working || !!batch} onClick={() => void run('generate', async () => await generateScope({ scope: 'course', scope_id: courseId }) ? t(lang, 'studio.translationsGenerated') : t(lang, 'studio.alreadyUpToDate'))}>
            {working === 'generate' ? t(lang, 'studio.generating') : t(lang, 'studio.generateTranslations')}</Button>
        </div>} />
      {batch && <BatchProgressPanel batch={batch} lang={lang} />}
      {working === 'generate' && <p className="ui-hint">{t(lang, 'studio.generationCanTakeAMinuteOr')}</p>}
    </Card>

    <div className="ui-kpi-grid ce-translation-kpis">
      {STATUSES.map(key => <KpiCard key={key} title={pluralLabel(key, lang)} value={counts ? counts[key] || 0 : null} loading={!counts}
        tone={STATUS_TONES[key]} icon={key === 'missing' ? CircleDashed : key === 'generated' ? Sparkles : key === 'reviewed' ? CheckCircle2 : AlertTriangle} />)}
    </div>

    <TranslationToolbar lang={lang} status={status} onStatus={setStatus} counts={counts} search={search} onSearch={setSearch} group={group} onGroup={setGroup} groupOptions={groupOptions}
      count={visible.length} canValidate={generated.length > 0 && !working} canRegenerate={outdated.length > 0 && !working} working={working}
      onValidateAll={() => void validateAll()} onRegenerateOutdated={() => void regenerateOutdated()} />

    {loading && !dashboard ? <LoadingState label={t(lang, 'studio.loading')} />
      : visible.length ? <><div className="ce-translation-list" ref={cards}>{shown.map(({ entry, group: owner }) =>
        <TranslationCard key={entryKey(entry) + ':' + targetLang} entry={entry} lang={lang} target={target} busy={!!working}
          onSave={value => save(entry, value).catch(onError)} onRegenerate={() => void regenerateOne(entry, owner)} />)}</div>
        {visible.length > 10 && <Card padding="none" className="ce-translation-pages"><Pagination page={current} pageSize={pageSize} total={visible.length} onPage={setPage} sizes={[10, 25, 50]}
          onPageSize={size => { setPageSize(size); setPage(1); }}
          labels={{ range: (from, to, total) => t(lang, 'studio.ofFields', { from, to, total }),
            previous: t(lang, 'studio.previousPage'), next: t(lang, 'studio.nextPage'),
            perPage: t(lang, 'studio.fieldsPerPage'), page: n => `Page ${n}` }} /></Card>}</>
      : <Card padding="none"><EmptyState compact icon={dashboard?.entries.length ? SearchX : CheckCheck}
          title={dashboard?.entries.length ? t(lang, 'studio.noFields') : t(lang, 'studio.nothingToTranslate')}
          description={dashboard?.entries.length ? t(lang, 'studio.noFieldMatchesTheseFilters') : t(lang, 'studio.addContentToTheCourseTo')}
          action={dashboard?.entries.length ? <Button icon={RotateCcw} onClick={() => { setStatus('all'); setGroup('all'); setSearch(''); }}>{t(lang, 'studio.resetFilters')}</Button> : undefined} /></Card>}
    {choosing && <LanguagesDialog lang={lang} onClose={() => setChoosing(false)} onStart={langs => void startBatch(langs)} />}
  </div>;
}

export function TranslationToolbar({ lang, status, onStatus, counts, search, onSearch, group, onGroup, groupOptions, count, canValidate, canRegenerate, working, onValidateAll, onRegenerateOutdated }: {
  lang: Lang; status: 'all' | TranslationStatus; onStatus: (status: 'all' | TranslationStatus) => void; counts?: Record<TranslationStatus, number>;
  search: string; onSearch: (value: string) => void; group: string; onGroup: (value: string) => void; groupOptions: { value: string; label: string }[];
  count: number; canValidate: boolean; canRegenerate: boolean; working: string | null; onValidateAll: () => void; onRegenerateOutdated: () => void;
}) {
  const total = counts ? STATUSES.reduce((sum, key) => sum + (counts[key] || 0), 0) : null;
  return <FilterBar count={t(lang, 'studio.fieldCount', { count })}
    actions={<>
      <Button size="sm" icon={CheckCheck} loading={working === 'validate'} disabled={!canValidate} onClick={onValidateAll}>{t(lang, 'studio.reviewAll')}</Button>
      <Button size="sm" icon={RefreshCw} loading={working === 'regenerate'} disabled={!canRegenerate} onClick={onRegenerateOutdated}>{t(lang, 'studio.regenerateOutdated')}</Button>
    </>}>
    <Segmented label={t(lang, 'studio.filterByStatus')} value={status} onChange={onStatus} options={[
      { value: 'all', label: t(lang, 'studio.all') + (total != null ? ' · ' + total : '') },
      ...STATUSES.map(key => ({ value: key, label: pluralLabel(key, lang) + (counts ? ' · ' + (counts[key] || 0) : '') })),
    ]} />
    <Select size="sm" aria-label={t(lang, 'studio.filterByCoursePart')} value={group} onChange={e => onGroup(e.target.value)} options={groupOptions} />
    <SearchInput value={search} onChange={onSearch} label={t(lang, 'studio.searchAField')} placeholder={t(lang, 'studio.searchAField2')} />
  </FilterBar>;
}

export function TranslationCard({ entry, lang, target, busy, onSave, onRegenerate }: {
  entry: TranslationEntry; lang: Lang; target: string; busy: boolean; onSave: (value: string) => Promise<void>; onRegenerate: () => void;
}) {
  const [value, setValue] = useState(entry.value ?? ''), [saving, setSaving] = useState(false);
  useEffect(() => { setValue(entry.value ?? ''); }, [entry.value]);
  const dirty = value !== (entry.value ?? '');
  const key = entry.scope + (entry.block_id ? '·' + entry.block_id.slice(0, 12) : '') + '.' + entry.field;
  const rows = Math.min(8, Math.max(2, Math.ceil(entry.canonical.length / 90)));
  return <article className={'ce-translation-card is-' + entry.status} data-reveal>
    <header className="ce-translation-head"><code className="ce-translation-key" title={entry.scope + ':' + entry.scope_id + ':' + entry.block_id + ':' + entry.field}>{key}</code>
      <span className="ce-translation-meta">{entry.updated_at && <span className="ui-muted">{parseServerDate(entry.updated_at).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
        <StatusBadge tone={STATUS_TONES[entry.status]}>{statusLabel(entry.status, lang)}</StatusBadge></span></header>
    {entry.status === 'outdated' && <div className="ce-outdated" role="status"><AlertTriangle size={16} aria-hidden="true" /><div><strong>{t(lang, 'studio.outdatedTranslation')}</strong><span>{t(lang, 'studio.theSourceContentHasChanged')}</span></div>
      <Button size="sm" icon={RefreshCw} disabled={busy} onClick={onRegenerate}>{t(lang, 'studio.regenerate')}</Button></div>}
    <div className="ce-translation-body">
      <div className="ce-translation-source"><span className="ui-label">{t(lang, 'studio.sourceFrench')}</span><p>{entry.canonical}</p></div>
      <Field label={t(lang, 'studio.translation') + target}><TextArea rows={rows} value={value} onChange={e => setValue(e.target.value)} placeholder={t(lang, 'studio.typeTheTranslation')} /></Field>
    </div>
    <footer className="ce-translation-foot"><Button size="sm" variant={dirty ? 'primary' : 'secondary'} icon={Save} loading={saving} disabled={busy || !dirty || !value.trim()}
      onClick={() => { setSaving(true); void onSave(value).finally(() => setSaving(false)); }}>{t(lang, 'studio.save')}</Button></footer>
  </article>;
}
