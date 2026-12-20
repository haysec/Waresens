// i18n-ignore-file: not imported anywhere (legacy catalog page kept for reference).
import { useEffect, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, Check, CheckCheck, Clock3, Fingerprint, GraduationCap, Layers3, Mail, Search, ShieldCheck, Sparkles, UsersRound } from 'lucide-react';
import { api, ApiError } from './api';
import { categoryLabel, t } from './i18n';
import { ErrorNotice, ProgressBar, Spinner } from './ui';
import type { Lang, ModuleSummary, User } from './types';

type StatusFilter = 'all' | 'progress' | 'completed' | 'new';

function ThemeIcon({ category, size = 25 }: { category: string; size?: number }) {
  return category === 'phishing' ? <Mail size={size} /> :
    category === 'passwords' ? <Fingerprint size={size} /> :
      category.includes('social') ? <UsersRound size={size} /> : <ShieldCheck size={size} />;
}

function normalize(text: string) { return text.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

export function Catalog({ lang, user, onSessionExpired }: { lang: Lang; user: User; onSessionExpired: () => void }) {
  const [modules, setModules] = useState<ModuleSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    api.modules(lang, controller.signal).then(data => setModules(data.modules)).catch(err => {
      if (err?.name === 'AbortError') return;
      if (err instanceof ApiError && err.status === 401) onSessionExpired();
      else setError(err);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [lang, refresh]);

  const completed = modules.filter(m => m.progress.completion_pct >= 100).length;
  const percentage = modules.length ? Math.round(modules.reduce((total, m) => total + m.progress.completion_pct, 0) / modules.length) : 0;
  const resumeModule = modules.find(m => m.progress.completion_pct > 0 && m.progress.completion_pct < 100);
  const categories = [...new Set(modules.map(m => m.category))];
  const visible = useMemo(() => modules.filter(module => {
    const progress = module.progress.completion_pct;
    return (category === 'all' || module.category === category)
      && (status === 'all' || (status === 'completed' && progress >= 100)
        || (status === 'progress' && progress > 0 && progress < 100) || (status === 'new' && progress === 0))
      && normalize(module.title + ' ' + module.description + ' ' + module.course_title + ' ' + categoryLabel(module.category, lang)).includes(normalize(search.trim()));
  }), [modules, category, status, search, lang]);

  function reset() { setSearch(''); setCategory('all'); setStatus('all'); }

  return <div className="catalog">
    <div className="greeting"><span>{t(lang, 'hello')}, {user.name.trim().split(/\s+/)[0]}</span><span className="greeting-dash" /><span>{t(lang, 'catalogSmall')}</span></div>
    <section className="catalog-hero">
      <div className="hero-copy">
        <span className="eyebrow">{t(lang, 'catalogEyebrow')}</span>
        <h1>{t(lang, 'catalogTitle').split('\n').map((line, i) => <span key={line} className={i === 1 ? 'muted-heading' : undefined}>{line}</span>)}</h1>
        <p>{t(lang, 'catalogDescription')}</p>
        <div className="hero-caption"><span className="tiny-dot" /><span>{t(lang, 'progressNote')}</span><ArrowDownRight size={16} /></div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <div className="art-grid" /><div className="radar-circle radar-one" /><div className="radar-circle radar-two" />
        <div className="hero-shield"><ShieldCheck size={71} strokeWidth={1.2} /></div>
        <div className="floating-badge badge-mail"><Mail size={24} /><span>01</span></div>
        <div className="floating-badge badge-lock"><Fingerprint size={24} /><span>02</span></div>
        <div className="art-status"><span className="tiny-dot" />AWARENESS ACTIVE</div>
      </div>
    </section>

    <section className="overview-grid" aria-label={t(lang, 'progressOverview')}>
      <div className="overview-card"><span className="stat-icon blue"><Layers3 size={20} /></span><div><span className="stat-label">{t(lang, 'totalModules')}</span><strong>{loading ? '—' : modules.length.toString().padStart(2, '0')}</strong></div></div>
      <div className="overview-card"><span className="stat-icon green"><CheckCheck size={21} /></span><div><span className="stat-label">{t(lang, 'completedModules')}</span><strong>{loading ? '—' : completed.toString().padStart(2, '0')}<span className="stat-denominator"> / {loading ? '—' : modules.length}</span></strong></div></div>
      <div className="overview-card progress-overview"><div className="progress-overview-top"><span className="stat-label">{t(lang, 'progressOverview')}</span><strong>{loading ? '—' : percentage}<small>%</small></strong></div>
        <ProgressBar value={percentage} label={t(lang, 'progressOverview')} /><span className="stat-footnote">{t(lang, 'showingProgress', { count: completed, total: modules.length })}</span></div>
    </section>

    {resumeModule && !loading && <a className="resume-banner" href={'#/modules/' + resumeModule.id}>
      <span className="resume-icon"><Sparkles size={18} /></span><div><span>{t(lang, 'continueLearning')}</span><strong>{resumeModule.title}</strong></div>
      <span className="resume-action">{t(lang, 'resume')}<ArrowRight size={17} /></span>
    </a>}

    <section className="module-library" aria-label={t(lang, 'allModules')}>
      <div className="library-heading"><div><h2>{t(lang, 'training')}<span className="count-badge">{loading ? '—' : modules.length}</span></h2><p>{t(lang, 'catalogSmall')}</p></div>
        <label className="search-field"><Search size={17} /><span className="sr-only">{t(lang, 'search')}</span><input value={search} onChange={event => setSearch(event.target.value)} type="search" placeholder={t(lang, 'searchPlaceholder')} /></label>
      </div>
      <div className="filter-row">
        <div className="status-filters" role="group" aria-label={t(lang, 'progress')}>
          {([['all', 'allModules'], ['progress', 'inProgress'], ['completed', 'completed'], ['new', 'notStarted']] as const).map(([value, label]) =>
            <button key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>{t(lang, label)}</button>)}
        </div>
        <label className="theme-select"><span className="sr-only">{t(lang, 'allThemes')}</span>
          <select aria-label={t(lang, 'allThemes')} value={category} onChange={event => setCategory(event.target.value)}>
            <option value="all">{t(lang, 'allThemes')}</option>
            {categories.map(value => <option key={value} value={value}>{categoryLabel(value, lang)}</option>)}
          </select>
        </label>
      </div>

      {loading ? <Spinner label={t(lang, 'loadingModules')} /> : error ? <ErrorNotice error={error} lang={lang}>
        <button className="button button-secondary" onClick={() => setRefresh(n => n + 1)}>{t(lang, 'retry')}</button>
      </ErrorNotice> : visible.length ? <>
        <p className="result-count" aria-live="polite">{t(lang, 'modulesFound', { count: visible.length })}</p>
        <div className="module-grid">{visible.map((module, index) => <ModuleCard key={module.id} module={module} index={index} lang={lang} />)}</div>
      </> : <div className="empty-state"><span className="empty-icon">{modules.length ? <Search size={27} /> : <BookOpen size={27} />}</span>
        <h3>{t(lang, modules.length ? 'noResultsTitle' : 'noModulesTitle')}</h3><p>{t(lang, modules.length ? 'noResultsBody' : 'noModulesBody')}</p>
        {modules.length > 0 && <button className="button button-secondary" onClick={reset}>{t(lang, 'resetFilters')}</button>}
      </div>}
    </section>
    <footer className="catalog-footer"><ShieldCheck size={15} /><span>Waresens</span><span className="footer-separator">/</span><span>{t(lang, 'progressNote')}</span></footer>
  </div>;
}

function ModuleCard({ module, index, lang }: { module: ModuleSummary; index: number; lang: Lang }) {
  const progress = module.progress.completion_pct;
  const complete = progress >= 100;
  const theme = module.category === 'phishing' ? 'mail' : module.category === 'passwords' ? 'password' : 'social';
  return <article className={'module-card theme-' + theme}>
    <div className="module-card-art"><div className="card-art-pattern" /><span className="category-tag">{categoryLabel(module.category, lang)}</span>
      <div className="card-symbol"><ThemeIcon category={module.category} size={42} /></div>
      <span className="card-sequence">{String(index + 1).padStart(2, '0')} <span>/ SENSI</span></span>
      {complete && <span className="completed-stamp" title={t(lang, 'completed')}><Check size={17} /></span>}
    </div>
    <div className="module-card-body">
      <div className="module-meta"><span><Clock3 size={13} />{module.estimated_minutes} {t(lang, 'min')}</span><span className="meta-dot">·</span><span>{t(lang, module.type === 'phishing_sim' ? 'simulation' : 'interactive')}</span></div>
      <h3><a href={'#/modules/' + module.id}>{module.title}</a></h3>
      <p className="module-description">{module.description || module.course_title}</p>
      <div className="card-bottom">
        {progress > 0 ? <div className="card-progress"><div><span>{t(lang, complete ? 'completed' : 'inProgress')}</span><strong>{Math.round(progress)}%</strong></div><ProgressBar value={progress} label={module.title + ' — ' + t(lang, 'progress')} /></div> :
          <div className="not-started"><span className="small-outline-dot" />{t(lang, 'notStarted')}</div>}
        <a className={'card-action' + (complete ? ' complete' : '')} href={'#/modules/' + module.id}>
          <span>{t(lang, complete ? 'review' : progress > 0 ? 'resume' : 'start')}</span><ArrowUpRight size={17} />
        </a>
      </div>
    </div>
  </article>;
}
