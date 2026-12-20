import { ApiError } from './api';
import type { User } from './types';
export async function platformRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
 let response:Response;
 try { response=await fetch('/api/native'+path,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json','X-Sensi-Request':'1',...options.headers}}); }
 catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw error;throw new ApiError(0,'network');}
 if(!response.ok){const body=await response.json().catch(()=>null);throw new ApiError(response.status,typeof body?.detail==='string'?body.detail:'request_failed');}
 return response.status===204?undefined as T:response.json();
}
export const post=<T,>(path:string,body:unknown={})=>platformRequest<T>(path,{method:'POST',body:JSON.stringify(body)});
export interface CourseSummary {
 id:number;title:string;description:string;category:string;level:number;kind?:'course'|'simulation'|'exam';
 exam?:ExamSummary|null;
 modules:{id:number;title:string;type:string;completion_pct:number}[];
 completion_pct:number;assigned:boolean;is_mandatory:boolean;deadline:string|null;overdue:boolean;status:'todo'|'in_progress'|'completed';
}
export interface HistoryData {
 attempts:{id:number;module_id:number|null;module_title:string;course_id:number;course_title:string;course_kind?:'course'|'simulation'|'exam';is_exam?:boolean;score:number;raw_score?:number;max_score?:number;passed:boolean;attempted_at:string}[];
 certificates:{course_id:number;title:string;completed_at:string;url:string}[];
}
export interface ProfileData {
 user:User & {team_id:number|null;team_name:string|null;is_active:boolean;last_login:string|null;email_notification_frequency:'all'|'urgent_only'|'none'};
 stats:{assigned_count:number;completed_count:number;average_score:number|null;certificates_count:number};
 simulation_badges?:{course_id:number;title:string;category:string;completion_pct:number;earned:boolean;earned_at:string|null}[];
}
/** Exam state in the course lists (final exam of a course, or a thematic exam). */
export interface ExamSummary {
 enabled:boolean;passed:boolean;passed_at:string|null;best_score:number|null;attempts_used:number;attempts_allowed:number;in_progress:boolean;
 question_count:number;first_score:number|null;first_passed:boolean|null;locked?:boolean;sources?:{id:number;title:string;done:boolean}[];
}
export type ExamAnswer = number | number[] | boolean;
export interface ExamQuestion {id:number;type:'mcq_single'|'mcq_multiple'|'true_false';text:string;choices?:string[]}
export interface ExamCorrection extends ExamQuestion {answer:ExamAnswer|null;expected:ExamAnswer;correct:boolean;explanation:string}
export interface ExamTopic {course_id:number|null;module_id:number|null;course_title:string;module_title:string;missed:number}
export interface ExamResult {id:number;score:number;passed:boolean;threshold:number;topics:ExamTopic[];submitted_at:string;corrections:ExamCorrection[]|null}
export interface ExamState {
 course:{id:number;kind:'course'|'exam';title:string;category:string;level:number};
 settings:{question_count:number;time_limit_minutes:number|null;pass_score:number;max_attempts:number;corrections:'after_pass'|'always'|'never'};
 locked:boolean;sources:{id:number;title:string;done:boolean}[];attempts_used:number;attempts_allowed:number;passed:boolean;best_score:number|null;
 history:{id:number;score:number;passed:boolean;submitted_at:string}[];
 current:{id:number;answers:Record<string,ExamAnswer>;deadline_at:string|null;remaining_seconds:number|null;questions:ExamQuestion[]}|null;
 last:ExamResult|null;
}
export interface NotificationItem {id:number;title:string;body:string;link:string;read_at:string|null;created_at:string;event_key?:string}
export const platform={
 courses:(lang:string,signal?:AbortSignal)=>platformRequest<{courses:CourseSummary[]}>('/courses?lang='+encodeURIComponent(lang),{signal}),
 history:(lang:string,signal?:AbortSignal)=>platformRequest<HistoryData>('/history?lang='+encodeURIComponent(lang),{signal}),
 profile:(signal?:AbortSignal)=>platformRequest<ProfileData>('/profile',{signal}),

 exam:(courseId:number,lang:string,signal?:AbortSignal)=>platformRequest<ExamState>('/courses/'+courseId+'/exam?lang='+encodeURIComponent(lang),{signal}),
 startExam:(courseId:number,lang:string)=>post<ExamState>('/courses/'+courseId+'/exam/start?lang='+encodeURIComponent(lang)),
 saveExam:(courseId:number,attemptId:number,answers:Record<string,ExamAnswer|null>)=>platformRequest<{answers:Record<string,ExamAnswer>}>('/courses/'+courseId+'/exam/attempts/'+attemptId,{method:'PATCH',body:JSON.stringify({answers})}),
 submitExam:(courseId:number,attemptId:number,answers:Record<string,ExamAnswer|null>,lang:string)=>post<ExamState>('/courses/'+courseId+'/exam/attempts/'+attemptId+'/submit?lang='+encodeURIComponent(lang),{answers}),
 notifications:(signal?:AbortSignal)=>platformRequest<{notifications:NotificationItem[];unread_count:number}>('/notifications',{signal}),
};

