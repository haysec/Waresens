import type { UiLang } from './languages';

/** Interface language code (see languages.ts). */
export type Lang = UiLang;
export type Appearance = 'light' | 'dark';

export interface User {
  id: number;
  name: string;
  email: string;
  role: string;
  organization_id: number | null;
  lang: Lang;
  /** Interface language (same as lang). */
  ui_lang?: Lang;
  /** Course content language; null = same as the interface. */
  course_lang?: string | null;
  appearance: Appearance;
}

export type Answer = boolean | number | number[];
export type Answers = Record<string, Answer>;

export interface Feedback {
  id: string;
  correct: boolean;
  expected: Answer;
  explanation: string;
}

export interface Result {
  score: number;
  raw_score: number;
  max_score: number;
  passed: boolean;
  threshold: number;
  feedback: Feedback[];
  attempt_id: number;
}

export interface Progress {
  position: number;
  completion_pct: number;
  revision: number;
  answers: Answers;
  last_result: Result | null;
}

export interface ModuleSummary {
  id: number;
  course_id: number;
  course_title: string;
  title: string;
  description: string;
  category: string;
  type: 'phishing_sim' | 'interactive_slides' | 'learning_blocks' | 'article' | 'video' | 'pdf' | 'simulation';
  version: string;
  progress: Progress;
  estimated_minutes: number;
}

export interface Slide {
  id: string;
  title: string;
  body: string;
  question: null | { id: string; text: string; choices: string[] };
}

export interface MailField {
  id: string;
  text: string;
  interactive: boolean;
}

export interface MailSegment extends MailField {
  is_break: boolean;
}

export interface PhishingContent {
  from: MailField;
  subject: MailField;
  segments: MailSegment[];
}

export interface ModuleDetail extends Omit<ModuleSummary, 'estimated_minutes'> {
  /** Estimated duration of the module (optional: older fixtures and payloads may omit it). */
  estimated_minutes?: number;
  threshold: number;
  content: { slides: Slide[] } | PhishingContent | { schema_version: 1; blocks: PublicLearningBlock[] } | SimulationIntro;
  /** Simulations only: the learner's run (current step, decisions, debrief). */
  simulation?: SimulationState;
}

// Simulations (api/simulation.py). The server never sends points, verdicts or branches ahead of a decision.
export type SimulationEngine = 'chat_simulation' | 'phishing_email' | 'sms_simulation' | 'fake_login' | 'url_analysis'
  | 'incident_scenario' | 'branching_scenario' | 'workstation_simulation';
export interface SimActor { id: string; name: string; role: string; avatar_seed: number }
export interface SimEvent {
  id: string; type: 'message' | 'email' | 'sms' | 'notification' | 'login' | 'alert' | 'narration'; actor_id: string | null; delay_ms: number; body: string;
  subject?: string; from_address?: string; attachments?: { id: string; name: string }[]; links?: { id: string; label: string; url: string }[];
}
export interface SimAction { id: string; label: string; kind: 'choice' | 'hotspot'; target?: string }
export type SimNode = { id: string; kind: 'step'; title: string; events: SimEvent[]; actions: SimAction[] }
  | { id: string; kind: 'end'; outcome: 'success' | 'failure'; title: string; body: string };
export type SimVerdict = 'good' | 'risky' | 'bad';
export interface SimDecision {
  node_id: string; node_title: string; events: SimEvent[]; action_id: string; label: string; verdict: SimVerdict; critical: boolean;
  consequence: { body: string; events: SimEvent[] }; best_label?: string;
}
export interface SimResult { score: number; raw_score: number; max_score: number; passed: boolean; threshold: number; outcome: 'success' | 'failure'; critical: boolean }
export interface SimulationState {
  decisions: SimDecision[]; node: SimNode; finished: boolean; remaining: number;
  debrief?: { title: string; body: string; takeaways: string[] }; result?: SimResult;
}
export interface SimulationIntro { type: 'simulation'; engine: SimulationEngine; context: { title: string; body: string }; actors: SimActor[] }


export type LearningBlockKind = 'text' | 'video' | 'pdf' | 'mcq_single' | 'mcq_multiple' | 'true_false' | 'scenario' | 'flashcards' | 'accordion' | 'tabs' | 'carousel';

export interface PublicLearningBlock {
  id: string;
  kind: LearningBlockKind;
  title: string;
  body: string;
  url?: string;
  transcript?: string;
  cards?: { front: string; back: string }[];
  items?: { id: string; title: string; body: string }[];
  ack_id?: string;
  question?: {
    id: string;
    type: 'mcq_single' | 'mcq_multiple' | 'true_false' | 'scenario';
    text: string;
    choices?: string[];
  };
}

