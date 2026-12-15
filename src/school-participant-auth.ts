import { type Env, jsonResponse } from './registration-support';
import { submissionHash } from './submission-support';
import { schoolDisplayNameSql } from './school-display-name';

export interface SchoolParticipant {
    registration_type: 'school';
    registration_no: string;
    school_id: number;
    school_name: string;
    name: string;
    email: string;
    participant_group: string;
}

// submissions.js sends "+<selected code> <typed value>". Respect the boundary
// so an extra digit in the typed value cannot be silently discarded.
export function schoolLoginId(value: string): string | null {
    const digits = value.replace(/^\+[0-9]{1,6}\s+/u, '').replace(/\s/gu, '');
    return /^[0-9]{16}$/u.test(digits) ? digits : null;
}

// Keep the ID as text throughout. Matches login_digest in scripts/school_students.py.
async function loginDigest(keyHex: string, id: string): Promise<string> {
    const keyBytes = Uint8Array.from(keyHex.match(/../gu)!, byte => parseInt(byte, 16));
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('school-login-v1:' + id));
    return Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function schoolLogin(request: Request, env: Env, email: string, id: string, sessionSeconds: number): Promise<Response> {
    const db = env.SCHOOL_STUDENTS_DB, key = env.SCHOOL_LOGIN_KEY_HEX;
    if (!key || !/^[0-9a-f]{64}$/iu.test(key)) {
        return jsonResponse(request, { success: false, message: 'School login is temporarily unavailable.' }, 503);
    }
    const digest = await loginDigest(key, id);
    const now = Math.floor(Date.now() / 1000);
    // Many students can share a school IP and email. Count only failed credential
    // checks, and key the smaller allowance to the specific email and ID pair.
    const ipKey = await submissionHash('ip:' + (request.headers.get('CF-Connecting-IP') || 'local'));
    const pairKey = await submissionHash('pair:' + email + ':' + digest);
    const limited = await db.prepare(`SELECT 1 FROM school_login_failures WHERE expires_at > ?
        AND ((attempt_key = ? AND attempts >= 50) OR (attempt_key = ? AND attempts >= 15)) LIMIT 1`)
        .bind(now, ipKey, pairKey).first();
    if (limited) return jsonResponse(request, { success: false, message: 'Too many login attempts. Please try again in 15 minutes.' }, 429);

    const token = 'school.' + (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
    const expiresAt = now + sessionSeconds;
    const [, session] = await db.batch([
        db.prepare('DELETE FROM school_student_sessions WHERE expires_at <= ?').bind(now),
        db.prepare(`INSERT INTO school_student_sessions (session_hash, registration_no, email, login_digest, expires_at)
            SELECT ?, registration_no, email, login_digest, ? FROM school_students
            WHERE login_digest = ? AND email = ? COLLATE NOCASE AND review_reason IS NULL`)
            .bind(await submissionHash(token), expiresAt, digest, email),
    ]);
    if (session.meta.changes === 1) {
        return jsonResponse(request, { success: true, session_token: token, expires_at: expiresAt });
    }
    const failure = db.prepare(`INSERT INTO school_login_failures (attempt_key, attempts, expires_at)
        VALUES (?, 1, ?) ON CONFLICT(attempt_key) DO UPDATE SET attempts = attempts + 1`);
    await db.batch([
        db.prepare('DELETE FROM school_login_failures WHERE expires_at <= ?').bind(now),
        failure.bind(ipKey, now + 900), failure.bind(pairKey, now + 900),
    ]);
    return jsonResponse(request, { success: false, message: 'No registration matches these login details.' }, 401);
}

export function schoolParticipant(db: D1Database, hash: string, now: number): Promise<SchoolParticipant | null> {
    // Recheck the issued credentials and use the latest Super Admin corrections.
    return db.prepare(`SELECT 'school' AS registration_type, r.registration_no, r.school_id, ${schoolDisplayNameSql} AS school_name,
            r.name, r.email, r.participant_group
        FROM school_student_sessions a
        JOIN school_students t ON t.registration_no = a.registration_no AND t.login_digest = a.login_digest AND t.email = a.email
        JOIN school_roster r ON r.registration_no = t.registration_no
        JOIN schools s ON s.school_id = r.school_id
        WHERE a.session_hash = ? AND a.expires_at > ? AND t.review_reason IS NULL`)
        .bind(hash, now).first<SchoolParticipant>();
}
