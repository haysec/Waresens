import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Award, FileQuestion, Lock, Bell, BookOpen, Check, CheckCheck, Clock3, Download, Fingerprint, GraduationCap, Layers3, Mail, Play, Search, ShieldCheck, UsersRound } from 'lucide-react';
import { ApiError } from './api';
import { categoryLabel, t } from './i18n';
import { dateLocale } from './languages';
import { ErrorNotice, ProgressBar, Spinner } from './ui';
import { platform, platformRequest, post, type CourseSummary, type HistoryData, type NotificationItem, type ProfileData } from './platform-api';
import type { Lang, User } from './types';
import { LearnerHome } from './LearnerHome';
import { toast } from './components/ui';
import { useLoader } from './hooks/useManagement';
import { CourseHeroHeader } from './components/shared';
import { useContentLang } from './contentLanguage';
function dateLabel(value:string|null,lang:Lang){return value?new Date(value.includes('T')?value:value+'T12:00:00').toLocaleDateString(dateLocale(lang)):'—';}
// Shared loader (same 401 contract as the management pages).
const useLoad=<T,>(loader:(signal:AbortSignal)=>Promise<T>,key:string,expired:()=>void)=>useLoader<T>(loader,key,expired);
function PageStatus({state,lang,children}:{state:{loading:boolean;error:unknown;reload:()=>void};lang:Lang;children:ReactNode}){
 return state.loading?<Spinner label={t(lang, 'learner.loading')}/>:state.error?<ErrorNotice lang={lang} error={state.error}><button className="button button-secondary" onClick={state.reload}>{t(lang,'retry')}</button></ErrorNotice>:children;
}
export function CourseLibrary({lang,user,onSessionExpired,id}:{lang:Lang;user:User;onSessionExpired:()=>void;id?:number}){
 const contentLang=useContentLang();
 const state=useLoad(s=>platform.courses(contentLang,s),lang+':'+contentLang,onSessionExpired);
 // Simulations have their own section; the course page still opens one reached by a direct link.
 const all=state.data?.courses??[],courses=all.filter(c=>(c.kind??'course')==='course'),selected=all.find(c=>c.id===id);
 if(id)return <PageStatus state={state} lang={lang}>{selected?<CourseOutline course={selected} lang={lang}/>:<div className="empty-state"><BookOpen/><h1>{t(lang, 'learner.courseUnavailable')}</h1><a className="button button-secondary" href="#/courses">{t(lang, 'learner.backToCourses')}</a></div>}</PageStatus>;
 return <LearnerHome lang={lang} user={user} courses={courses} loading={state.loading} error={state.error} reload={state.reload}/>;
}
function CourseOutline({course,lang}:{course:CourseSummary;lang:Lang}){
 const resume=course.modules.find(m=>m.completion_pct<100)??course.modules[0],exam=course.exam;
 return <div className="course-outline"><CourseHeroHeader lang={lang} backHref="#/courses" backLabel={t(lang, 'learner.backToCourses')} courseTitle={course.title} description={course.description} category={course.category} categoryLabel={categoryLabel(course.category,lang)} level={course.level} moduleCount={course.modules.length}/>
 <div className="course-progress-panel"><div><span>{t(lang, 'learner.yourProgress')}</span><strong>{Math.round(course.completion_pct)}%</strong></div><ProgressBar value={course.completion_pct} label={course.title}/>{course.assigned&&<p className="muted">{course.is_mandatory?t(lang, 'learner.requiredTraining'):t(lang, 'learner.recommendedTraining')}{course.deadline?' · '+dateLabel(course.deadline,lang):''}</p>}</div>
 <div className="portal-actions">{exam&&!exam.locked&&!exam.passed?<a className="button button-primary" href={'#/courses/'+course.id+'/exam'}><FileQuestion size={16}/>{t(lang, 'exams.takeFinalExam')}</a>:resume&&<a className="button button-primary" href={'#/modules/'+resume.id}><Play size={16}/>{course.completion_pct>=100?t(lang, 'learner.reviewModules'):course.completion_pct>0?t(lang,'resume'):t(lang,'start')}</a>}{course.completion_pct>=100&&<a className="button button-secondary" href={'/api/native/courses/'+course.id+'/certificate?lang='+lang} target="_blank" rel="noreferrer"><Award size={17}/>{t(lang, 'learner.downloadMyCertificate')}</a>}</div>
 <section className="outline-list"><h2>{t(lang, 'learner.courseOutline')}</h2>{course.modules.map((m,i)=><a className="outline-row" key={m.id} href={'#/modules/'+m.id}><span className={'outline-number '+(m.completion_pct>=100?'done':'')}>{m.completion_pct>=100?<Check size={20}/>:String(i+1).padStart(2,'0')}</span><div><strong>{m.title}</strong><span>{t(lang, 'learner.independentModule')} · {Math.round(m.completion_pct)}%</span></div><ArrowUpRight size={19}/></a>)}
  {exam&&<a className="outline-row" href={'#/courses/'+course.id+'/exam'}><span className={'outline-number '+(exam.passed?'done':'')}>{exam.passed?<Check size={20}/>:exam.locked?<Lock size={18}/>:<FileQuestion size={18}/>}</span>
   <div><strong>{t(lang, 'exams.finalExam')}</strong><span>{exam.passed?t(lang, 'exams.passedWith',{score:Math.round(exam.best_score??0)}):exam.locked?t(lang, 'exams.lockedModules'):t(lang, 'exams.questionsAndAttempts',{count:exam.question_count,left:Math.max(0,exam.attempts_allowed-exam.attempts_used)})}</span></div><ArrowUpRight size={19}/></a>}</section></div>;
}
// "Mes résultats" lives in ResultsPage.tsx; kept under its historical name for the router.
export { ResultsPage as HistoryPage } from './ResultsPage';
// "Mon profil" lives in ProfilePage.tsx; re-exported for the router.
export { ProfilePage } from './ProfilePage';
// "Mes notifications" lives in NotificationsPage.tsx; re-exported for the router.
export { NotificationsPage } from './NotificationsPage';
export function ResetPassword({lang,onBack,token}:{lang:Lang;onBack:()=>void;token?:string}){
 const[busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState<unknown>(null);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError(null);try{await post(token?'/password-reset/confirm':'/password-reset/request',token?{token,password:f.get('password')}:{email:f.get('email')});setDone(true);}catch(e){setError(e);}finally{setBusy(false);}}
 return <section className="auth-card reset-card"><div className="auth-reset-icon"><ShieldCheck size={24} strokeWidth={1.8}/></div><h1>{token?t(lang, 'learner.newPassword'):t(lang, 'learner.forgotYourPassword')}</h1><p className="auth-subtitle">{token?t(lang, 'learner.chooseAUniquePasswordWithAt'):t(lang, 'learner.enterYourAccountEmailAddress')}</p>{done?<div className="notice notice-success" role="status">{token?t(lang, 'learner.yourPasswordHasBeenChangedYou'):t(lang, 'learner.ifAnActiveAccountMatchesDelivery')}</div>:<form className="auth-form" onSubmit={submit}><label className="auth-field">{token?t(lang, 'learner.password'):'Email'}<input name={token?'password':'email'} type={token?'password':'email'} required minLength={token?12:3} maxLength={token?72:255} autoComplete={token?'new-password':'email'}/></label>{error!=null&&<ErrorNotice error={error} lang={lang}/>}<button className="auth-submit" disabled={busy}>{busy?t(lang, 'learner.pleaseWait'):t(lang, 'learner.submit')}</button></form>}<button className="auth-secondary" onClick={onBack}><ArrowLeft size={15}/>{t(lang, 'learner.backToSignIn')}</button></section>;
}

