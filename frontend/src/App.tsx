import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CircleHelp, KeyRound, Lightbulb, LockKeyhole, Mail, MailCheck, ShieldCheck, Target, TrendingUp, X } from 'lucide-react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { prefersReducedMotion } from './animations';
import './auth.css';
import { api, ApiError } from './api';
import { Management } from './Management';
import { SLOGAN_LINES } from './brand';
import { TipsPage } from './capsules/TipsPage';
import { CourseLibrary, HistoryPage, ProfilePage, NotificationsPage, ResetPassword } from './LearnerPages';
import { platform, platformRequest } from './platform-api';
import { LearningAssistant } from './LearningAssistant';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { LanguageSwitcher as LanguageSwitch, ThemeToggle as AppearanceSwitch } from './components/shared';
import { ShieldIllustration } from './components/shared/ShieldIllustration';
import { Toaster } from './components/ui';
import './portal.css';

import { Lesson } from './Lesson';
import { SimulationPage } from './simulations/SimulationPlayer';
import { SimulationsPage } from './simulations/SimulationsPage';
import { ExamPage } from './exams/ExamPage';
import { ExamsPage } from './exams/ExamsPage';
import { setUiLanguage, t, tOr } from './i18n';
import { toUiLang } from './languages';
import { ContentLanguageContext } from './contentLanguage';
import { ErrorNotice, Logo, OfflineNotice, Spinner } from './ui';
import type { Appearance, Lang, User } from './types';

function initialLang(): Lang {
  try { return toUiLang(localStorage.getItem('sensi-learning-lang')); }
  catch { return 'fr'; }
}

function initialAppearance(): Appearance {
  try { return localStorage.getItem('sensi-learning-appearance') === 'dark' ? 'dark' : 'light'; }
  catch { return 'light'; }
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return online;
}

// Shared components; the old names stay exported for existing imports.
export { LanguageSwitcher as LanguageSwitch, ThemeToggle as AppearanceSwitch } from './components/shared';

/** Official provider marks for the sign-in buttons. */
function MicrosoftMark() {
  return <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><rect x="1" y="1" width="9" height="9" fill="#F25022" /><rect x="11" y="1" width="9" height="9" fill="#7FBA00" /><rect x="1" y="11" width="9" height="9" fill="#00A4EF" /><rect x="11" y="11" width="9" height="9" fill="#FFB900" /></svg>;
}
function GoogleMark() {
  return <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>;
}

function Login({ lang, setLang, appearance, setAppearance, onLogin, online }: { lang: Lang; setLang: (lang: Lang) => void; appearance: Appearance; setAppearance: (appearance: Appearance) => void; onLogin: (user: User) => void; online: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [credentialsError, setCredentialsError] = useState(false);
  const [ssoRequired, setSsoRequired] = useState(false);
  // Single sign-on: buttons for the providers the platform configured; a refused SSO comes back with ?sso_error=.
  const [providers, setProviders] = useState<{ microsoft: boolean; google: boolean }>({ microsoft: false, google: false });
  const [ssoError] = useState(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('sso_error'));
  const emailRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/native/sso/providers', { credentials: 'same-origin', signal: controller.signal })
      .then(response => response.ok ? response.json() : null).then(found => { if (found) setProviders(found); }).catch(() => {});
    return () => controller.abort();
  }, []);
  function signInWith(provider: 'microsoft' | 'google') {
    const hint = emailRef.current?.value.trim();
    location.href = '/api/native/sso/' + provider + '/start' + (hint && hint.includes('@') ? '?login_hint=' + encodeURIComponent(hint) : '');
  }
  const authRef = useRef<HTMLDivElement | null>(null);
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    gsap.from('.auth-anim', { opacity: 0, y: 12, duration: 0.5, ease: 'power2.out', stagger: 0.05, clearProps: 'opacity,transform' });
  }, { scope: authRef });
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !online) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(null); setCredentialsError(false); setSsoRequired(false);
    try {
      const response = await api.login(String(form.get('email')).trim(), String(form.get('password')));
      onLogin(response.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setCredentialsError(true);
      else if (err instanceof ApiError && err.status === 403) setSsoRequired(true);
      else setError(err);
    } finally { setBusy(false); }
  }
  const [heroFirst, heroSecond] = SLOGAN_LINES;
  return <div className="auth" ref={authRef}>
    <header className="auth-header auth-anim"><div className="auth-header-spacer" /><div className="auth-utils"><AppearanceSwitch appearance={appearance} lang={lang} onChange={setAppearance} /><span className="auth-utils-divider" aria-hidden="true" /><LanguageSwitch lang={lang} onChange={setLang} /></div></header>
    <main id="main-content" className="auth-main">
      <section className="auth-story">
        <span className="auth-badge auth-anim"><ShieldCheck size={14} strokeWidth={2} />{t(lang, 'loginEyebrow')}</span>
        <h1 className="auth-anim"><span>{heroFirst}</span> <span className="auth-accent">{heroSecond}</span></h1>
        <p className="auth-lead auth-anim">{t(lang, 'loginDescription')}</p>
        <ul className="auth-benefits">
          {([['loginFeature1', Target], ['loginFeature2', TrendingUp], ['loginFeature3', Lightbulb]] as const).map(([key, Icon]) =>
            <li key={key} className="auth-anim"><span className="auth-benefit-icon"><Icon size={17} strokeWidth={1.9} /></span>{t(lang, key)}</li>)}
        </ul>
        <ShieldIllustration className="auth-visual auth-anim" chips={[
          { icon: MailCheck, label: t(lang, 'appPage.suspiciousEmailReported') },
          { icon: KeyRound, label: t(lang, 'appPage.twoFactorSignIn'), tone: 'cyan' },
        ]} />
      </section>
      <section className="auth-card auth-anim">
        <div className="auth-card-logo"><Logo /></div>
        <h2>{t(lang, 'loginTitle')}</h2>
        <p className="auth-subtitle">{t(lang, 'loginSubtitle')}</p>
        <form className="auth-form" onSubmit={submit}>
          <div className="auth-field">
            <label htmlFor="email">{t(lang, 'email')}</label>
            <div className="auth-input"><Mail size={17} strokeWidth={1.8} aria-hidden="true" /><input ref={emailRef} id="email" name="email" type="email" autoComplete="username" required placeholder="prenom@entreprise.fr" disabled={busy} /></div>
          </div>
          <div className="auth-field">
            <label htmlFor="password">{t(lang, 'password')}</label>
            <div className="auth-input"><LockKeyhole size={17} strokeWidth={1.8} aria-hidden="true" /><input id="password" name="password" type="password" autoComplete="current-password" required disabled={busy} /></div>
            {/* After the password field, so Tab goes straight from the email to the password. */}
            <a className="auth-link auth-forgot" href="#/reset-password">{t(lang, 'appPage.forgotYourPassword')}</a>
          </div>
          {credentialsError && <p className="auth-error" role="alert">{t(lang, 'invalidCredentials')}</p>}
          {ssoRequired && <p className="auth-error" role="alert">{t(lang, 'sso.required')}</p>}
          {ssoError && <p className="auth-error" role="alert">{tOr(lang, `sso.error.${ssoError}`, t(lang, 'sso.error.provider'))}</p>}
          {error != null && <ErrorNotice error={error} lang={lang} />}
          {!online && <OfflineNotice lang={lang} />}
          <button className="auth-submit" disabled={busy || !online} type="submit">
            {busy ? <Spinner small label={t(lang, 'loggingIn')} /> : <>{t(lang, 'login')}<ArrowRight size={17} strokeWidth={2} /></>}
          </button>
        </form>
        {(providers.microsoft || providers.google) && <div className="auth-sso">
          <span className="auth-divider"><span>{t(lang, 'sso.or')}</span></span>
          {providers.microsoft && <button type="button" className="auth-sso-button" disabled={!online} onClick={() => signInWith('microsoft')}>
            <MicrosoftMark />{t(lang, 'sso.microsoft')}</button>}
          {providers.google && <button type="button" className="auth-sso-button" disabled={!online} onClick={() => signInWith('google')}>
            <GoogleMark />{t(lang, 'sso.google')}</button>}
        </div>}
        <p className="auth-reassure"><LockKeyhole size={14} strokeWidth={1.8} />{t(lang, 'existingAccount')}</p>
      </section>
    </main>
    <footer className="auth-footer auth-anim"><ShieldCheck size={14} strokeWidth={1.8} />{t(lang, 'secureSpace')}</footer>
  </div>;
}

function HelpDialog({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="help-dialog" onCancel={onClose}>
    <button className="icon-button dialog-close" onClick={onClose} aria-label={t(lang, 'close')}><X size={20} /></button>
    <div className="icon-tile"><CircleHelp size={25} /></div>
    <h2>{t(lang, 'helpTitle')}</h2>
    <p>{t(lang, 'helpBody')}</p><p>{t(lang, 'helpResult')}</p>
    <div className="help-keyboard">{t(lang, 'helpKeyboard')}</div>
    <button className="button button-primary" onClick={onClose}>{t(lang, 'close')}</button>
  </dialog>;
}

function useHashRoute() {
 const read=()=>location.hash.replace(/^#\/?/,'');
 const[route,setRoute]=useState(read);
 useEffect(()=>{const update=()=>{setRoute(read());window.scrollTo(0,0);};window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);},[]);
 return route;
}
export function App(){
 const[lang,setRenderedLang]=useState<Lang>(initialLang),[user,setUser]=useState<User|null>(null),[checking,setChecking]=useState(true),[sessionError,setSessionError]=useState<unknown>(null),[retrySession,setRetrySession]=useState(0),[logoutBusy,setLogoutBusy]=useState(false),[help,setHelp]=useState(false),[menu,setMenu]=useState(false);
 const[languageBusy,setLanguageBusy]=useState(false);const languageBusyRef=useRef(false);
 const[appearance,updateAppearance]=useState<Appearance>(initialAppearance);
 const[appearanceBusy,setAppearanceBusy]=useState(false);const appearanceBusyRef=useRef(false);
 const online=useOnline(),rawRoute=useHashRoute();
 const[brand,setBrand]=useState<{company_name:string;logo_url:string|null;logo_url_dark:string|null;simulations_enabled?:boolean}|null>(null);
 useEffect(()=>{if(!user)return;const c=new AbortController();platformRequest<{company_name:string;logo_url:string|null;logo_url_dark:string|null;simulations_enabled?:boolean}>('/brand',{signal:c.signal}).then(setBrand).catch(()=>{});return()=>c.abort();},[user?.id,rawRoute]);
 const[unreadCount,setUnreadCount]=useState(0);
 useEffect(()=>{if(!user)return;const c=new AbortController();platform.notifications(c.signal).then(r=>setUnreadCount(r.unread_count)).catch(()=>{});return()=>c.abort();},[user?.id,rawRoute]);
 const brandLogo=brand&&(appearance==='dark'?brand.logo_url_dark||brand.logo_url:brand.logo_url);
 const defaultRoute=user?.role==='superadmin'?'superadmin/dashboard':user?.role==='admin'?'admin/dashboard':user?.role==='manager'?'manager/dashboard':'courses';
 const route=rawRoute||defaultRoute;
 const moduleMatch=route.match(/^modules\/(\d+)$/),courseMatch=route.match(/^courses\/(\d+)$/),simulationMatch=route.match(/^simulations\/(\d+)$/),examMatch=route.match(/^exams\/(\d+)$/)??route.match(/^courses\/(\d+)\/exam$/);
 const moduleId=moduleMatch?Number(moduleMatch[1]):null;
 const reset=route.startsWith('reset-password'),token=reset?new URLSearchParams(route.split('?')[1]??'').get('token')??undefined:undefined;
 // The interface switches language only once that language's translation files are loaded.
 function updateLang(next:string){void setUiLanguage(next).then(setRenderedLang);}
 function applyLanguage(next:Lang){updateLang(next);try{localStorage.setItem('sensi-learning-lang',next);}catch{}}
 async function setLang(next:Lang){
  if(next===lang||languageBusyRef.current)return;
  if(!user){applyLanguage(next);return;}
  languageBusyRef.current=true;setLanguageBusy(true);setSessionError(null);
  try{
   const {user:updated}=await platformRequest<{user:User}>('/profile',{method:'PATCH',body:JSON.stringify({ui_lang:next})});
   setUser(previous=>previous?.id===updated.id?updated:previous);applyLanguage(toUiLang(updated.ui_lang??updated.lang));
  }catch(error){setSessionError(error);}
  finally{languageBusyRef.current=false;setLanguageBusy(false);}
 }
 function applyAppearance(next:Appearance){updateAppearance(next);try{localStorage.setItem('sensi-learning-appearance',next);}catch{}}
 async function setAppearance(next:Appearance){
  if(next===appearance||appearanceBusyRef.current)return;
  if(!user){applyAppearance(next);return;}
  appearanceBusyRef.current=true;setAppearanceBusy(true);setSessionError(null);
  try{
   const {user:updated}=await platformRequest<{user:User}>('/profile',{method:'PATCH',body:JSON.stringify({appearance:next})});
   setUser(previous=>previous?.id===updated.id?updated:previous);applyAppearance(updated.appearance);
  }catch(error){setSessionError(error);}
  finally{appearanceBusyRef.current=false;setAppearanceBusy(false);}
 }
 useEffect(()=>{document.title='Waresens — '+t(lang,'training');},[lang]);
 useEffect(()=>{document.documentElement.dataset.appearance=appearance;},[appearance]);
 useEffect(()=>{const controller=new AbortController();setChecking(true);setSessionError(null);
 api.me(controller.signal).then(({user:found})=>{setUser(found);updateLang(found.ui_lang??found.lang);updateAppearance(found.appearance==='dark'?'dark':'light');}).catch(error=>{if(error?.name==='AbortError')return;if(error instanceof ApiError&&error.status===401)setUser(null);else setSessionError(error);}).finally(()=>{if(!controller.signal.aborted)setChecking(false);});return()=>controller.abort();},[retrySession]);
 useEffect(()=>{setMenu(false);},[route]);
 const onSessionExpired=()=>{setUser(null);setSessionError(null);};
 async function logout(){if(logoutBusy)return;setLogoutBusy(true);try{await api.logout();setUser(null);setSessionError(null);location.hash='#/';}catch(error){setSessionError(error);}finally{setLogoutBusy(false);}}
 if(reset)return <div className="auth"><header className="auth-header"><Logo/><div className="auth-utils"><AppearanceSwitch appearance={appearance} lang={lang} onChange={setAppearance} disabled={appearanceBusy||languageBusy||logoutBusy||!online}/><span className="auth-utils-divider" aria-hidden="true"/><LanguageSwitch lang={lang} onChange={setLang} disabled={languageBusy||logoutBusy||!online}/></div></header><main id="main-content" className="auth-reset"><ResetPassword key={token??'request'} lang={lang} token={token} onBack={()=>{location.hash='#/';}}/></main></div>;
 if(checking)return <div className="session-screen"><Logo/><Spinner label={t(lang,'loadingSession')}/></div>;
 if(!user&&sessionError)return <div className="session-screen"><Logo/><ErrorNotice error={sessionError} lang={lang}><button className="button button-secondary" onClick={()=>setRetrySession(n=>n+1)}>{t(lang,'retry')}</button></ErrorNotice></div>;
 if(!user)return <><Login lang={lang} setLang={setLang} appearance={appearance} setAppearance={setAppearance} online={online} onLogin={found=>{setUser(found);updateLang(found.ui_lang??found.lang);updateAppearance(found.appearance==='dark'?'dark':'light');setSessionError(null);if(!rawRoute||rawRoute.startsWith('login')||rawRoute.startsWith('admin')&&found.role!=='admin'||rawRoute.startsWith('manager')&&!['admin','manager'].includes(found.role)||rawRoute.startsWith('superadmin')&&found.role!=='superadmin')location.hash='#/'+(found.role==='superadmin'?'superadmin/dashboard':found.role==='admin'?'admin/dashboard':found.role==='manager'?'manager/dashboard':'courses');}}/><Toaster dismissLabel={t(lang,'close')}/></>;
 const admin=user.role==='admin',manager=user.role==='manager'||admin,superadmin=user.role==='superadmin';
 const contentLang=user.course_lang||lang;
 const forbidden=route.startsWith('admin/')&&!admin||route.startsWith('manager/')&&!manager||route.startsWith('superadmin/')&&!superadmin;
 const roleLabel=superadmin?t(lang, 'appPage.superadmin'):admin?t(lang, 'appPage.administration'):manager?t(lang, 'appPage.managerWorkspace'):t(lang,'learnerSpace');
 return <div className={'app-shell portal-shell'+(menu?' menu-open':'')}><a className="skip-link" href="#main-content" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>{t(lang,'accessibility')}</a>
 {menu&&<button className="menu-scrim" aria-label={t(lang,'close')} onClick={()=>setMenu(false)}/>}
 <Sidebar lang={lang} user={user} route={route} moduleId={moduleId} brand={brand} brandLogo={brandLogo} unreadCount={unreadCount} roleLabel={roleLabel} onClose={()=>setMenu(false)} onHelp={()=>setHelp(true)}/>
 <Toaster dismissLabel={t(lang,'close')}/>
 <div className="main-shell"><Topbar lang={lang} user={user} route={route} roleLabel={roleLabel} unreadCount={unreadCount} appearance={appearance} onAppearance={setAppearance} onLanguage={setLang} onLogout={logout} onOpenMenu={()=>setMenu(true)} menuOpen={menu} busy={{appearance:appearanceBusy,language:languageBusy,logout:logoutBusy,offline:!online}}/>
 <ContentLanguageContext.Provider value={contentLang}><main id="main-content" className={'main-content'+(moduleId!==null||simulationMatch||examMatch?' lesson-main':'')} tabIndex={-1}>{!online&&<OfflineNotice lang={lang}/>} {sessionError!=null&&<ErrorNotice error={sessionError} lang={lang}/>}
 {forbidden?<div className="empty-state"><ShieldCheck size={32}/><h1>{t(lang, 'appPage.restrictedAccess')}</h1><a href="#/courses" className="button button-secondary">{t(lang,'training')}</a></div>:
 moduleId!==null?<><Lesson key={moduleId+':'+lang+':'+contentLang} id={moduleId} lang={lang} online={online} onSessionExpired={onSessionExpired}/><LearningAssistant lang={lang} moduleId={moduleId}/></>:
 route.startsWith('admin/')||route.startsWith('manager/')||route.startsWith('superadmin/')?<Management key={route} section={route} lang={lang} user={user} onSessionExpired={onSessionExpired}/>:
 simulationMatch?<SimulationPage key={simulationMatch[1]+':'+contentLang} id={Number(simulationMatch[1])} lang={lang} onSessionExpired={onSessionExpired}/>:
 examMatch?<ExamPage key={examMatch[1]+':'+contentLang} courseId={Number(examMatch[1])} lang={lang} onSessionExpired={onSessionExpired}/>:
 route==='exams'?<ExamsPage lang={lang} onSessionExpired={onSessionExpired}/>:
 route==='simulations'?<SimulationsPage lang={lang} onSessionExpired={onSessionExpired}/>:
 route==='history'?<HistoryPage lang={lang} onSessionExpired={onSessionExpired}/>:
 route==='tips'?<TipsPage lang={lang} onSessionExpired={onSessionExpired}/>:
 route==='profile'||route==='profile/preferences'?<ProfilePage key={route} focus={route==='profile/preferences'?'preferences':undefined} lang={lang} onSessionExpired={onSessionExpired} onUserUpdate={found=>{setUser(found);applyLanguage(found.lang);applyAppearance(found.appearance);}}/>:
 route==='notifications'?<NotificationsPage lang={lang} onSessionExpired={onSessionExpired} onRead={()=>setUnreadCount(0)}/>:
 route==='courses'||courseMatch?<CourseLibrary lang={lang} user={user} id={courseMatch?Number(courseMatch[1]):undefined} onSessionExpired={onSessionExpired}/>:
 <div className="empty-state"><h1>{t(lang, 'appPage.pageNotFound')}</h1><a href={'#/'+defaultRoute} className="button button-secondary">{t(lang, 'appPage.backHome')}</a></div>}
 </main></ContentLanguageContext.Provider></div>{help&&<HelpDialog lang={lang} onClose={()=>setHelp(false)}/>}</div>;
}
