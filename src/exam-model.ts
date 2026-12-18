export type Answer = number | number[];
export type Language = 'en' | 'hi';
export type Kind = 'MCQ-S' | 'TF' | 'MCQ-M' | 'Match' | 'Arrange';
export interface Meta {
    id: number; source_id: string; type: Kind; difficulty: string; lesson: string;
    case_study: number; parent_id: string | null;
}
export interface Question {
    marks?: number;
    text: string; options?: string[]; multiple?: boolean;
    kind?: 'sequence' | 'match'; tiles?: string[]; terms?: string[];
}
export interface Content { en: Question; hi: Question }
export interface Assigned {
    id: number; type: Kind; size: number;
    // Displayed position -> stable, one-based option/tile ID. Never sent to clients.
    order: number[];
}
export interface Assignment { version: 1; questions: Assigned[] }
export interface Exam {
    id: string; competition: 'bhagavad_gita_quiz' | 'treasure_hunt'; title: string;
    opens_at: number; closes_at: number; duration_ms: number; step_ms: number;
    delivery_ms: number; enabled: number; results_published: number;
}
export interface Attempt {
    maximum?: number;
    id: string; exam: string; participant: string; category: string; language: Language;
    bank_version: string; attempt_no: number; session_hash: string; session_version: number;
    revision: number; started_at: number; deadline: number; step_ms: number; delivery_ms: number;
    assignment: ArrayBuffer | number[]; responses: ArrayBuffer | number[];
    position: number; next_at: number; saved_at: number | null;
    status: 'active' | 'submitted' | 'incomplete'; submitted_at: number | null;
    receipt: string | null; score: number | null; answered: number | null;
}
export const types: Kind[] = ['MCQ-S','TF','MCQ-M','Match','Arrange'];
export const quotas = [8,4,4,2,2];
export const SAVE_MS = 300_000;
export function isTiles(q: Assigned): boolean { return q.type === 'Match' || q.type === 'Arrange'; }
