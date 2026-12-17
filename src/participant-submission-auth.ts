import { type Env, readRequiredText, readPhoneNumber, ValidationError, jsonResponse, verifyTurnstile } from './registration-support';
import { readSubmissionJson, submissionHash, participantColumns, type SubmissionParticipant } from './submission-support';
import { schoolLoginId, schoolLogin, schoolParticipant, type SchoolParticipant } from './school-participant-auth';

const SESSION_SECONDS = 8 * 60 * 60;
function bearer(request: Request): string | null { return request.headers.get('Authorization')?.match(/^Bearer ((?:school\.)?[a-f0-9]{64})$/u)?.[1] || null; }
export async function submissionParticipant(request: Request, env: Env): Promise<SubmissionParticipant | SchoolParticipant | null> {
    const token = bearer(request); if (!token) return null;
    const hash = await submissionHash(token), now = Math.floor(Date.now() / 1000);
    if (token.startsWith('school.')) return schoolParticipant(env.SCHOOL_STUDENTS_DB, hash, now);
    return env.gitanushilanam_db.prepare(`SELECT ${participantColumns}
        FROM participant_submission_sessions s JOIN registrations r ON r.id = s.registration_id
        WHERE s.session_hash = ? AND s.expires_at > ? AND r.email = s.email COLLATE NOCASE AND r.phone = s.phone`)
        .bind(hash, now).first<SubmissionParticipant>();
}
async function loginFailures(request: Request, db: D1Database, identity: string) {
    // A classroom can share one IP. Keep failures separate from previous all-attempt counters.
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const keys = await Promise.all([submissionHash(`failed:ip:${ip}`), submissionHash(`failed:identity:${identity}`)]);
    const limited = await db.prepare(`SELECT 1 FROM participant_submission_attempts WHERE expires_at > ?
        AND ((attempt_key = ? AND attempts >= 50) OR (attempt_key = ? AND attempts >= 15)) LIMIT 1`)
        .bind(Math.floor(Date.now() / 1000), ...keys).first();
    async function record() {
        const now = Math.floor(Date.now() / 1000);
        const failure = db.prepare(`INSERT INTO participant_submission_attempts (attempt_key, attempts, expires_at)
            VALUES (?, 1, ?) ON CONFLICT(attempt_key) DO UPDATE SET attempts = attempts + 1`);
        await db.batch([
            db.prepare('DELETE FROM participant_submission_attempts WHERE expires_at <= ?').bind(now),
            ...keys.map(key => failure.bind(key, now + 900))
        ]);
    }
    return { limited, record };
}
export async function participantSubmissionLogin(request: Request, env: Env): Promise<Response> {
    const data = await readSubmissionJson(request);
    const email = readRequiredText(data.email, 'Registered email', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new ValidationError('Enter a valid email address.');
    const id = schoolLoginId(readRequiredText(data.phone, 'Registered phone', 50));
    const phone = id ? null : readPhoneNumber(data.phone, 'Registered phone');
    const failures = phone ? await loginFailures(request, env.gitanushilanam_db, `${email}:${phone}`) : null;
    if (failures?.limited) return jsonResponse(request, { success: false, message: 'Too many login attempts. Please try again in 15 minutes.' }, 429);
    if (!await verifyTurnstile(readRequiredText(data.turnstile_token, 'Security verification', 2048), request, env.TURNSTILE_SECRET_KEY, 'participant_submission_login')) {
        await failures?.record();
        return jsonResponse(request, { success: false, message: 'Please complete security verification again.' }, 403);
    }
    if (id) return schoolLogin(request, env, email, id, SESSION_SECONDS);
    const participant = await env.gitanushilanam_db.prepare('SELECT id, email, phone FROM registrations WHERE email = ? COLLATE NOCASE AND phone = ?')
        .bind(email, phone).first<{ id: number; email: string; phone: string }>();
    if (!participant) {
        await failures?.record();
        return jsonResponse(request, { success: false, message: 'No registration matches this email and phone number.' }, 401);
    }
    const token = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', ''), now = Math.floor(Date.now() / 1000);
    await env.gitanushilanam_db.batch([
        env.gitanushilanam_db.prepare('DELETE FROM participant_submission_sessions WHERE expires_at <= ?').bind(now),
        env.gitanushilanam_db.prepare('INSERT INTO participant_submission_sessions (session_hash, registration_id, email, phone, expires_at) VALUES (?, ?, ?, ?, ?)')
            .bind(await submissionHash(token), participant.id, participant.email, participant.phone, now + SESSION_SECONDS)
    ]);
    return jsonResponse(request, { success: true, session_token: token, expires_at: now + SESSION_SECONDS });
}
export async function participantSubmissionLogout(request: Request, env: Env): Promise<Response> {
    const token = bearer(request);
    if (token) {
        const remove = token.startsWith('school.')
            ? env.SCHOOL_STUDENTS_DB.prepare('DELETE FROM school_student_sessions WHERE session_hash = ?')
            : env.gitanushilanam_db.prepare('DELETE FROM participant_submission_sessions WHERE session_hash = ?');
        await remove.bind(await submissionHash(token)).run();
    }
    return jsonResponse(request, { success: true });
}
