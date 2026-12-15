import { ValidationError } from './registration-support';

export const SAMPLE = 'demo-v2';
export const COUNT = 15;
export const STEP_MS = 60_000;
export const REVIEW_MS = 5 * 60_000;
export const TOTAL_MS = COUNT * STEP_MS + REVIEW_MS;
// Allow an automatic submission already in transit to reach the Worker.
export const DELIVERY_MS = 5_000;

export interface Attempt {
    id: string;
    attempt_no: number;
    language: 'en' | 'hi';
    started_at: number;
    deadline: number;
}

export function readLanguage(value: unknown): Attempt['language'] {
    if (value !== 'en' && value !== 'hi') throw new ValidationError('Select English or Hindi.');
    return value;
}

export function summary(row: Attempt) {
    return { id: row.id, attempt_no: row.attempt_no, language: row.language, deadline: row.deadline, finished: false };
}
