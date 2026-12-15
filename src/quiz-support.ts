import { ValidationError } from './registration-support';

export const DEMO = 'demo-v1';
export const COUNT = 15;
export const STEP_MS = 60_000;
export const TOTAL_MS = COUNT * STEP_MS + 5 * 60_000;
export const SAVE_MS = 10 * 60_000;
// Allow an automatic submission already in transit to reach the Worker.
export const DELIVERY_MS = 5_000;

export interface Attempt {
    id: string;
    attempt_no: number;
    language: 'en' | 'hi';
    started_at: number;
    deadline: number;
    next_at: number;
    position: number;
    answers: string;
    saved_at: number | null;
    submitted_at: number | null;
    score: number;
    answered: number;
}

export function readLanguage(value: unknown): Attempt['language'] {
    if (value !== 'en' && value !== 'hi') throw new ValidationError('Select English or Hindi.');
    return value;
}

export function summary(row: Attempt) {
    const base = { id: row.id, attempt_no: row.attempt_no, language: row.language, deadline: row.deadline };
    if (row.submitted_at === null) return { ...base, finished: false };
    return { ...base, finished: true, score: row.score, total: COUNT,
        incorrect: row.answered - row.score, unanswered: COUNT - row.answered };
}
