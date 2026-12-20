import { useEffect, useState } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import { platformRequest, post } from './platform-api';
import type { Lang } from './types';
import { t } from './i18n';
export function LearningAssistant({lang,moduleId}:{lang:Lang;moduleId:number}){
 const[enabled,setEnabled]=useState(false),[open,setOpen]=useState(false),[question,setQuestion]=useState(''),[answer,setAnswer]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{const c=new AbortController();platformRequest<{enabled:boolean}>('/ai/status',{signal:c.signal}).then(s=>setEnabled(s.enabled)).catch(()=>{});return()=>c.abort();},[]);
 useEffect(()=>{setAnswer('');setQuestion('');setError('');},[moduleId,lang]);
 async function send(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{const result=await post<{answer:string}>('/assistant',{question,module_id:moduleId,lang});setAnswer(result.answer);}catch{setError(t(lang, 'assistant.theLocalModelIsUnavailableTry'));}finally{setBusy(false);}}
 if(!enabled)return null;
 return <aside className="learning-assistant"><button className="assistant-toggle button button-secondary" onClick={()=>setOpen(!open)} aria-expanded={open}><MessageCircle size={18}/>{t(lang, 'assistant.aQuestionAboutThisCourse')}{open&&<X size={17}/>}</button>{open&&<div className="assistant-panel"><h2>{t(lang, 'assistant.yourLearningAssistant')}</h2><p className="muted">{t(lang, 'assistant.theAssistantUsesThisModuleAs')}</p><form onSubmit={send}><label className="sr-only" htmlFor="tutor-question">{t(lang, 'assistant.yourQuestion')}</label><textarea id="tutor-question" value={question} onChange={e=>setQuestion(e.target.value)} minLength={3} maxLength={2000} required rows={3}/><button className="button button-primary" disabled={busy}>{busy?t(lang, 'assistant.thinking'):t(lang, 'assistant.askQuestion')}<Send size={15}/></button></form>{error&&<p role="alert">{error}</p>}{answer&&<div className="assistant-answer" aria-live="polite">{answer}<p className="muted">{t(lang, 'assistant.sourceTheOpenModuleAnswerGenerated')}</p></div>}</div>}</aside>;
}

