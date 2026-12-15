import { ValidationError } from './registration-support';
import { COUNT, DEMO, DELIVERY_MS, SAVE_MS, STEP_MS, TOTAL_MS, type Attempt } from './quiz-support';
import { evaluate } from './quiz-evaluation';

export function findAttempt(db: D1Database, participant: string, id?: string) {
    const filter = id ? 'AND id = ?' : 'ORDER BY attempt_no DESC LIMIT 1';
    return db.prepare(`SELECT * FROM quiz_attempts WHERE exam = ? AND participant = ? ${filter}`)
        .bind(DEMO, participant, ...(id ? [id] : [])).first<Attempt>();
}

// The checkpoint includes a private provisional score. If a browser vanishes, finalize
// that snapshot in one indexed update, without a per-student timer or another key lookup.
export async function expireQuizAttempts(db: D1Database) {
    await db.prepare(`UPDATE quiz_attempts SET submitted_at = deadline
        WHERE exam = ? AND submitted_at IS NULL AND deadline < ?`).bind(DEMO, Date.now() - DELIVERY_MS).run();
}

export async function closeExpired(db: D1Database, row: Attempt): Promise<Attempt> {
    if (row.submitted_at !== null || Date.now() <= row.deadline + DELIVERY_MS) return row;
    const result = await db.prepare(`UPDATE quiz_attempts SET submitted_at = deadline
        WHERE id = ? AND submitted_at IS NULL RETURNING *`).bind(row.id).first<Attempt>();
    return result ?? (await db.prepare('SELECT * FROM quiz_attempts WHERE id = ?').bind(row.id).first<Attempt>())!;
}

export async function startAttempt(db: D1Database, participant: string, id: string, language: Attempt['language']) {
    const now = Date.now();
    // Repeated clicks reuse an active attempt. An idempotent retry after submission
    // returns the original result. The unique indexes serialize concurrent starts.
    const row = await db.prepare(`INSERT INTO quiz_attempts
        (id, exam, participant, attempt_no, language, started_at, deadline, next_at, answers)
        SELECT ?, ?, ?, COALESCE(MAX(attempt_no), 0) + 1, ?, ?, ?, ?, ?
        FROM quiz_attempts WHERE exam = ? AND participant = ?
        ON CONFLICT DO NOTHING RETURNING *`)
        .bind(id, DEMO, participant, language, now, now + TOTAL_MS, now + STEP_MS,
            JSON.stringify(Array(COUNT).fill(0)), DEMO, participant).first<Attempt>();
    if (row) return row;
    const existing = await findAttempt(db, participant, id) ?? await findAttempt(db, participant);
    if (!existing || (existing.id !== id && existing.submitted_at !== null)) {
        throw new ValidationError('Please reopen the demo quiz.');
    }
    return closeExpired(db, existing);
}

export async function saveAttempt(db: D1Database, participant: string, attempt: Attempt,
    data: Record<string, unknown>, submit: boolean, received: number) {
    if (attempt.submitted_at !== null) return attempt;
    if (received > attempt.deadline + DELIVERY_MS) return closeExpired(db, attempt);
    if (!submit) {
        if (attempt.saved_at !== null) return attempt;
        if (received < attempt.started_at + SAVE_MS || received >= attempt.deadline) {
            throw new ValidationError('The checkpoint is outside the save window.');
        }
    }
    const { score, answered, selections } = await evaluate(db, attempt.language, data.answers);
    const values = [selections, score, answered, received];
    let assignment = 'submitted_at = MIN(?, deadline)';
    if (!submit) {
        const { position, next_at } = data;
        if (typeof position !== 'number' || !Number.isInteger(position) || position < 0 || position > COUNT ||
            typeof next_at !== 'number' || !Number.isSafeInteger(next_at) || next_at < attempt.started_at ||
            next_at > received + STEP_MS + DELIVERY_MS) throw new ValidationError('Invalid quiz progress.');
        assignment = 'saved_at = ?, position = ?, next_at = ?';
        values.push(position, next_at);
    }
    const updated = await db.prepare(`UPDATE quiz_attempts SET answers = ?, score = ?, answered = ?, ${assignment}
        WHERE id = ? AND participant = ? AND submitted_at IS NULL ${submit ? '' : 'AND saved_at IS NULL'} RETURNING *`)
        .bind(...values, attempt.id, participant).first<Attempt>();
    // A simultaneous submit wins over a stale checkpoint. Never regrade a closed attempt.
    return updated ?? (await findAttempt(db, participant, attempt.id))!;
}
