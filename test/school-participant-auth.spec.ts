import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { schoolLoginId } from '../src/school-participant-auth';
import roster from '../migrations-school-students/0001_school_students.sql?raw';
import corrections from '../migrations-school-students/0002_school_admin.sql?raw';
import loginSchema from '../migrations-school-students/0003_school_login.sql?raw';

const db = env.SCHOOL_STUDENTS_DB, origin = 'https://gitanushilanam.net';
const base = 'https://example.org/api/participant-submissions';
const key = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
const email = 'shared@example.org', id = '9876543210987656', other = '9876543210987655';
// Python importer test vectors for bytes(range(32)). Both IDs round to the same JavaScript Number.
const digest = '7b6484e57edeceb1d1bf5f6fd8e526c8ecc0bcb605268dd3448b0ba6652a437a';
const otherDigest = '225bf967616f521ca941582c1efacd8f09acf4f171acb5e0e6b2fdad39684fd7';

function api(path: string, body?: object, token?: string, secret: string | null = key, from = origin) {
    return worker.fetch(new Request(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: from, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    }), { ...env, SCHOOL_LOGIN_KEY_HEX: secret ?? undefined, TURNSTILE_SECRET_KEY: 'test', RESEND_API_KEY: 'test' });
}
function login(phone: unknown = '+91 ' + id, address = email, verification = 'valid', secret: string | null = key) {
    return api('/login', { email: address, phone, turnstile_token: verification }, undefined, secret);
}
async function session(phone?: string) {
    const response = await login(phone, '  SHARED@EXAMPLE.ORG  ');
    expect(response.status).toBe(200);
    const result = await response.json<{session_token: string; expires_at: number}>();
    expect(result.session_token).toMatch(/^school\.[a-f0-9]{64}$/u);
    expect(result.expires_at - Math.floor(Date.now() / 1000)).toBeGreaterThan(28790);
    return result.session_token;
}

beforeAll(async () => {
    // No ordinary registration tables exist here. Any cross-database access fails.
    for (const schema of [roster, corrections, loginSchema]) {
        for (const statement of schema.replace(/--.*$/gmu, '').split(';')) {
            if (statement.trim()) await db.prepare(statement).run();
        }
    }
    await db.prepare("INSERT INTO schools VALUES (10001, 'Example School', 'State', 'District', 'City')").run();
    await db.prepare('INSERT INTO school_imports (school_id,roster_hash,row_count) VALUES (10001,?,3)').bind('a'.repeat(64)).run();
});
beforeEach(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (!String(input).endsWith('/turnstile/v0/siteverify')) throw new Error('Unexpected call');
        const { response } = JSON.parse(String(init?.body));
        return Response.json({ success: response !== 'bad', hostname: 'gitanushilanam.net',
            action: response === 'wrong' ? 'mentor_login' : 'participant_submission_login' });
    });
    for (const table of ['school_student_sessions', 'school_login_failures', 'school_student_corrections', 'school_students']) {
        await db.prepare('DELETE FROM ' + table).run();
    }
    const insert = db.prepare(`INSERT INTO school_students (school_id, student_no, registration_no, name, email,
        participant_group, source_row, roster_hash, login_digest, review_reason)
        VALUES (10001, ?, ?, ?, ?, 'junior', ?, ?, ?, ?)`);
    await db.batch([digest, otherDigest, null].map((mac, i) => insert.bind(i+1, '100010000' + (i+1),
        'Student ' + (i+1), email, i+7, 'a'.repeat(64), mac, mac ? null : 'hidden_source_row')));
});
afterEach(() => { vi.restoreAllMocks(); });

describe('School participant login', () => {
    it('accepts the existing form with any selected code, spaces or a bare ID', async () => {
        for (const phone of [id, '+1 ' + id, '+91 ' + id, '+971 ' + id, '+1242 ' + id, '+123456 9876 5432 1098 7656']) {
            const token = await session(phone);
            const overview = await api('', undefined, token);
            expect(overview.status).toBe(200);
            expect(overview.headers.get('Cache-Control')).toBe('no-store');
            const body = await overview.text();
            expect(body).not.toContain(id);
            expect(body).not.toContain(digest);
            expect(JSON.parse(body)).toMatchObject({
                participant: { name: 'Student 1', email, phone: 'Example School', participant_group: 'junior' },
                competitions: [{ key: 'bhagavad_gita_quiz', accepts_links: false, submission: null }],
            });
        }
    });
    it('never truncates longer input, coerces numbers or treats ordinary phone and internal registration numbers as IDs', async () => {
        for (const phone of ['+91 9876543210', '+91 1000100001', '+91 ' + id + '0', '+1 9' + id,
            id.slice(1), 'abc' + id, '+91 9876-5432-1098-7654']) expect(schoolLoginId(phone)).toBeNull();
        expect((await login(Number(id))).status).toBe(400);
        expect((await login('+91 ' + id + '0')).status).toBe(400);
    });
    it('shows the Kalukheda campus on the participant dashboard without changing the registration number', async () => {
        await db.prepare("UPDATE schools SET name='JNV Ratlam I', place='Kalukheda' WHERE school_id=10001").run();
        const overview = await api('', undefined, await session());
        expect(await overview.json()).toMatchObject({
            participant: { id: '1000100001', phone: 'JNV Ratlam I - Kalukheda' },
        });
    });
    it('distinguishes students with the same email and rejects attempts to submit video links', async () => {
        const one = await session(), two = await session('+44 ' + other);
        const result = await (await api('', undefined, two)).json<any>();
        expect(result.participant).toMatchObject({ name: 'Student 2', id: '1000100002' });
        for (const route of ['/animated_bg_video', '/shloka_recitation']) expect((await api(route, {}, one)).status).toBe(403);
        await api('/logout', {}, one);
        expect((await api('', undefined, one)).status).toBe(401);
        expect((await api('', undefined, two)).status).toBe(200);
    });
    it('denies wrong email, incorrect ID, held students and missing or malformed key', async () => {
        expect((await login(id, 'wrong@example.org')).status).toBe(401);
        expect((await login('0'.repeat(16))).status).toBe(401);
        expect((await login(id, email, 'valid', null)).status).toBe(503);
        expect((await login(id, email, 'valid', 'invalid')).status).toBe(503);
        await db.prepare("UPDATE school_students SET review_reason='held',login_digest=NULL WHERE student_no=1").run();
        expect((await login()).status).toBe(401);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM school_student_sessions').first('n')).toBe(0);
    });
    it('requires an allowed origin and correct Turnstile action', async () => {
        expect((await api('/login', {email, phone: id, turnstile_token: 'valid'}, undefined, key, 'https://other.example')).status).toBe(403);
        for (const value of ['bad', 'wrong']) expect((await login(id, email, value)).status).toBe(403);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM school_student_sessions').first('n')).toBe(0);
    });
    it('honours profile corrections, revokes sessions on hold and expires them', async () => {
        const token = await session();
        expect(await db.prepare('SELECT session_hash FROM school_student_sessions').first('session_hash')).not.toBe(token);
        await db.prepare(`INSERT INTO school_student_corrections (registration_no, revision, admin_id, name, participant_group)
            VALUES ('1000100001',1,7,'Corrected','senior')`).run();
        const view = await (await api('', undefined, token)).json<any>();
        expect(view.participant).toMatchObject({ name: 'Corrected', participant_group: 'senior' });
        await db.prepare("UPDATE school_students SET login_digest=NULL, review_reason='held' WHERE student_no=1").run();
        expect((await api('', undefined, token)).status).toBe(401);
        const next = await session(other);
        await db.prepare('UPDATE school_student_sessions SET expires_at=0').run();
        expect((await api('', undefined, next)).status).toBe(401);
    });
    it('invalidates earlier sessions if the registered email or issued ID changes', async () => {
        const one = await session(), two = await session(other);
        await db.prepare("UPDATE school_students SET email='new@example.org' WHERE student_no=1").run();
        await db.prepare("UPDATE school_students SET login_digest=? WHERE student_no=2").bind('b'.repeat(64)).run();
        expect((await api('', undefined, one)).status).toBe(401);
        expect((await api('', undefined, two)).status).toBe(401);
        expect((await login(id, 'new@example.org')).status).toBe(200);
        expect((await login(other)).status).toBe(401);
    });
    it('limits failed attempts across country codes without counting classroom successes', async () => {
        for (let i=0; i<51; i++) expect((await login()).status).toBe(200);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM school_login_failures').first('n')).toBe(0);
        for (let i=0; i<15; i++) expect((await login('+1 ' + id, 'wrong@example.org')).status).toBe(401);
        expect((await login('+44 ' + id, 'wrong@example.org')).status).toBe(429);
        expect((await login()).status).toBe(200);
        await db.prepare('UPDATE school_login_failures SET attempts=50').run();
        expect((await login(other)).status).toBe(429);
        await db.prepare('UPDATE school_login_failures SET expires_at=0').run();
        expect((await login(other)).status).toBe(200);
    });
});
