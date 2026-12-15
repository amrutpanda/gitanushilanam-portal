import { ValidationError } from './registration-support';
import { SAMPLE, DELIVERY_MS, REVIEW_MS, TOTAL_MS, type Attempt, summary } from './quiz-support';
import { evaluate, selections } from './quiz-evaluation';

export function findAttempt(db: D1Database, participant: string) {
    return db.prepare('SELECT * FROM quiz_attempts WHERE exam = ? AND participant = ?')
        .bind(SAMPLE, participant).first<Attempt>();
}

export async function expireQuizAttempts(db: D1Database) {
    await db.prepare('DELETE FROM quiz_attempts WHERE exam = ? AND deadline < ?')
        .bind(SAMPLE, Date.now() - DELIVERY_MS).run();
}

// Only the first transition to review can shorten the deadline. Retrying, reloading
// or returning to a question must never award additional time.
export async function beginReview(db: D1Database, participant: string, id: string, at: unknown, received: number) {
    if (typeof at !== 'number' || !Number.isSafeInteger(at)) throw new ValidationError('Invalid review start.');
    const row = await db.prepare(`UPDATE quiz_attempts SET deadline = MIN(deadline, ?)
        WHERE exam = ? AND participant = ? AND id = ? AND started_at <= ?
        AND deadline = started_at + ? AND deadline > ? RETURNING *`)
        .bind(Math.min(at, received) + REVIEW_MS, SAMPLE, participant, id, at, TOTAL_MS, received).first<Attempt>()
        ?? await findAttempt(db, participant);
    return row?.id === id && row.deadline > received ? summary(row) : null;
}

export async function status(db: D1Database, participant: string) {
    const row = await findAttempt(db, participant);
    if (row && Date.now() <= row.deadline + DELIVERY_MS) return summary(row);
    if (row) await db.prepare('DELETE FROM quiz_attempts WHERE id = ? AND participant = ?').bind(row.id, participant).run();
    const count = await db.prepare('SELECT attempt_no FROM quiz_attempt_counts WHERE exam = ? AND participant = ?')
        .bind(SAMPLE, participant).first<number>('attempt_no');
    return count ? { finished: true, attempt_no: count } : null;
}

export async function startAttempt(db: D1Database, participant: string, id: string, language: Attempt['language'], previous: unknown) {
    if (typeof previous !== 'number' || !Number.isSafeInteger(previous) || previous < 0) {
        throw new ValidationError('Please reopen the Sample Quiz.');
    }
    const now = Date.now();
    // Compare the last observed count to guard against a delayed retry after submission.
    const row = await db.prepare(`INSERT INTO quiz_attempts
        (id, exam, participant, attempt_no, language, started_at, deadline)
        SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE COALESCE((SELECT attempt_no FROM quiz_attempt_counts WHERE exam = ? AND participant = ?),0) = ?
        ON CONFLICT DO NOTHING RETURNING *`)
        .bind(id, SAMPLE, participant, previous + 1, language, now, now + TOTAL_MS, SAMPLE, participant, previous).first<Attempt>();
    if (row) return row;
    const active = await findAttempt(db, participant);
    if (active && now < active.deadline) return active;
    return null;
}

export async function submitAttempt(db: D1Database, participant: string, attempt: Attempt,
    answers: unknown, received: number) {
    // Score only in memory. Exactly one submission can consume the active session.
    const result = received <= attempt.deadline + DELIVERY_MS
        ? await evaluate(db, attempt.language, selections(answers)) : null;
    const removed = await db.prepare('DELETE FROM quiz_attempts WHERE id = ? AND participant = ?')
        .bind(attempt.id, participant).run();
    if (!result || removed.meta.changes !== 1) return null;
    return { attempt: { attempt_no: attempt.attempt_no, language: attempt.language, finished: true, ...result } };
}
