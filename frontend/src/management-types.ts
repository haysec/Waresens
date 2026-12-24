import type { User } from './types';

// French is the canonical/source language everywhere below (Course.title, Module.title, block
// fields, question fields): every OTHER language lives in the `translations` table instead of a
// sibling `_xx` field — see api/learning_schema.py's and models/translation.py's module docstrings.
// `TranslationStatus`/`TranslationEntry` describe that data when the editor loads/edits it.
export type TranslationStatus = 'missing'|'generated'|'reviewed'|'outdated';
export interface TranslationEntry { scope:'course'|'module'|'block'|'question'; scope_id:number; block_id:string; field:string; canonical:string; value:string|null; status:TranslationStatus; updated_at?:string|null; }
export interface TranslationDashboard { lang:string; counts:Record<TranslationStatus,number>; entries:TranslationEntry[]; }

export interface ManagedUser extends User { team_id: number|null; is_active:boolean; created_at?:string; last_login?:string|null; }
export interface Organization { id:number; name:string; slug:string; is_active:boolean; created_at?:string; users_count?:number; courses_count?:number; max_users:number|null; max_courses:number|null; simulations_enabled?:boolean; }
export interface Team { id:number; name:string; level:number; manager_ids:number[]; members_count?:number; courses_count?:number; }
export interface CourseException { id:number; course_id:number; team_id:number|null; user_id:number|null; mode:'include'|'exclude'; course_title?:string; course_level?:number|null; team_name?:string|null; user_name?:string|null; created_at?:string; }
export interface Course { id:number; title:string; description:string; category:string; level:number; status:string; kind?:'course'|'simulation'|'exam'; requires_conversion?:boolean; modules_count?:number; exam_pool_count?:number; assignments_count?:number; modules?:ManagedModule[]; assignments?:Assignment[]; }
export interface ManagedModule { id:number; course_id:number; title:string; content_type:string; content?:Record<string,unknown>; article_fr?:string|null; article_en?:string|null; content_url_fr?:string|null; content_url_en?:string|null; order_index?:number; }
export interface Assignment { id:number; course_id:number; team_id:number; is_mandatory:boolean; deadline:string|null; course_title?:string; team_name?:string; }
export interface Question { id:number; module_id:number|null; exam_course_id?:number|null; exam_module_id?:number|null; question_text:string; question_type:string; choices:string[]; correct_answer:string; level:number; category:string; score:number; explanation_text:string; explanation_video_url_fr?:string; explanation_video_url_en?:string; explanation_course_ref?:string; }
export interface GlobalSettings { company_name:string; logo_url:string|null; logo_url_dark:string|null; default_lang:string; min_pass_score:number; session_duration:number; }
export interface LogEntry { id:number; user_id:number|null; organization_id?:number|null; user_name?:string; action:string; target_type?:string; target_id?:number; details?:string; created_at:string; }
export interface GlobalDashboard { organizations_count:number; active_organizations_count:number; users_count:number; courses_count:number; published_courses_count:number; version?:string|null; }
export interface OutboxMessage { id:number; recipient:string; subject:string; body:string; status:string; type?:string; organization:string|null; created_at?:string; }
export interface TeamMetrics { id?:number; name?:string; team_name?:string; level?:number; courses_count?:number; overdue_count?:number; completion_rate?:number; completion_pct?:number; average_score?:number|null; members_count?:number; }
export interface WeakModule { id?:number; module_id?:number; title?:string; module_title?:string; average_score?:number|null; attempts_count?:number; }
export interface DashboardData { users_count?:number; teams_count?:number; courses_count?:number; published_count?:number; members_count?:number; completion_rate:number; average_score:number|null; overdue_count:number; certified_count?:number; teams:TeamMetrics[]; weak_modules:WeakModule[]; score_trend?:{period?:string; month?:string; average_score:number|null; attempts?:number}[]; selected_team_id?:number|null; simulations?:SimulationInsight[]; exams?:ExamInsight[]; effective_level?:number|null; my_courses?:MyCourse[]; }
export interface SimulationInsight { course_id:number; title:string; assigned_count:number; learners_count:number; first_try_pass_rate:number|null; pass_rate:number|null; average_score:number|null; critical_rate:number|null;
  top_mistakes:{ action_id:string; label:string; step:string; verdict:'risky'|'bad'; critical:boolean; count:number; rate:number }[]; }
export interface ExamInsight { course_id:number; kind:'course'|'exam'; title:string; assigned_count:number; learners_count:number; first_try_pass_rate:number|null; pass_rate:number|null; average_score:number|null; blocked_count:number; }
export interface MyCourse { id:number; title:string; level:number; completion_pct:number; deadline:string|null; overdue:boolean; status:string; is_mandatory:boolean; }
export interface AssignableCourse { id:number; title:string; level:number; personal:boolean; deadline:string|null; is_mandatory:boolean; }
export interface TeamMember { id:number; name:string; email:string; team_id:number|null; team_name:string; team_level?:number; completion_pct:number; average_score:number|null; status:string; assigned_count:number; completed_count:number; last_activity:string|null; courses?:{id?:number; course_id?:number; title?:string; completion_pct?:number; deadline?:string; kind?:'course'|'simulation'|'exam'; exam?:import('./platform-api').ExamSummary|null}[]; }
export interface BlockItem { id:string; title:string; body:string; }
export interface BlockCard { id:string; front:string; back:string; }
export interface Decision { id:string; label:string; is_correct:boolean; consequence_body:string; next_step_id?:string|null; }
export interface Step { id:string; situation_body:string; decisions:Decision[]; debrief_body:string; }
export type BlockKind = 'text'|'video'|'pdf'|'mcq_single'|'mcq_multiple'|'true_false'|'scenario'|'flashcards'|'accordion'|'tabs'|'carousel';
export interface LearningBlock { id:string; kind:BlockKind; title:string; body?:string; url?:string; transcript?:string; choices?:string[]; correct_answer?:number|number[]|boolean; explanation?:string; cards?:BlockCard[]; items?:BlockItem[]; steps?:Step[]; }
export interface ModuleDraft { title:string; content_type:string; content?:Record<string,unknown>; article_fr?:string; article_en?:string; content_url_fr?:string; content_url_en?:string; }
export interface ImportedCourse { title:string; description?:string; category?:string; level?:number; kind?:'course'|'simulation'|'exam'; modules:ModuleDraft[]; }
export interface ImportReport { valid:Record<string,unknown>[]; errors:{row:number; message:string}[]; created:number; }


