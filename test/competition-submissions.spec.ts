import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { closesAt, submissionVideoLink, submissionCompetitions } from '../src/submission-support';

const migrations = import.meta.glob('../migrations/*.sql', { eager: true, query: '?raw', import: 'default' });
const db = env.gitanushilanam_db, origin = 'https://gitanushilanam.net';
const testEnv = { ...env, TURNSTILE_SECRET_KEY: 'test', RESEND_API_KEY: 'test' };
const shloka = 'shloka_recitation', reel = 'animated_bg_video';
const originalDeadlines = { [shloka]: submissionCompetitions[shloka].deadline, [reel]: submissionCompetitions[reel].deadline };
afterEach(() => {
    for (const competition of [shloka, reel] as const) submissionCompetitions[competition].deadline = originalDeadlines[competition];
});
const video1 = 'https://drive.google.com/file/d/firstVideo12345/view', video2 = 'https://drive.google.com/file/d/secondVideo12345/view';
const sharingLinks = [
    video1,
    'https://drive.google.com/open?id=firstVideo12345&usp=sharing&resourcekey=0-abc',
    'https://drive.google.com/file/u/0/d/firstVideo12345/preview',
    'https://www.youtube.com/watch?v=video123456&t=10',
    'https://m.youtube.com/shorts/video123456',
    'https://youtu.be/video123456?si=share-token',
    'https://www.instagram.com/reel/Reel123/?igsh=share-token',
    'https://www.instagram.com/p/Post123/',
    'https://www.facebook.com/reel/1234567890',
    'https://m.facebook.com/watch/?v=1234567890',
    'https://www.facebook.com/share/v/Share123/',
    'https://fb.watch/Video123/',
    'https://www.dropbox.com/scl/fi/file123/reel.mp4?rlkey=access-key&dl=0',
    'https://dl.dropboxusercontent.com/s/file123/reel.mp4',
    'https://db.tt/Share123',
    'https://onedrive.live.com/?id=FILE123&cid=OWNER123&authkey=access-key',
    'https://1drv.ms/v/s!Owner123/File123?e=Share123',
    'https://school-my.sharepoint.com/:v:/g/personal/participant_school_com/File123?e=Share123',
    'http://www.youtube.com/watch?v=video123456'
];
function api(path: string, method = 'GET', data?: unknown, token?: string, requestOrigin = origin) {
    return worker.fetch(new Request('https://example.com' + path, { method, headers: { Origin: requestOrigin,
        ...(data ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}) }), testEnv);
}
async function seed(id = 1, phone = '+919876543210', email = 'participant@example.com', events = [1, 1, 1, 1]) {
    await db.prepare(`INSERT INTO registrations (id,name,email,phone,whatsapp,age,country,state,city,participant_group,gender,
        bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt) VALUES (?,?,?,?,?,25,'India','Odisha','Puri','youth_adult','other',?,?,?,?)`)
        .bind(id, 'Participant '+id, email, phone, phone, ...events).run();
}
async function login(email = 'participant@example.com', phone = '+919876543210', token = 'valid') {
    return api('/api/participant-submissions/login', 'POST', { email, phone, turnstile_token: token });
}
async function session(email?: string, phone?: string) {
    const response = await login(email, phone); expect(response.status).toBe(200);
    return (await response.json<{ session_token: string }>()).session_token;
}
function change(token: string, competition = shloka, expected_revision = 0, link: string | null = video1, request_id = crypto.randomUUID(), extra = {}) {
    return api('/api/participant-submissions/'+competition,'POST',{ action: link === null ? 'remove' : 'save', link, expected_revision, request_id, ...extra },token);
}
async function admin(role = 'super_admin') {
    const token = 'a'.repeat(43), hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('base64url');
    await db.prepare("INSERT INTO admin_accesslist (id,email,name,role,active) VALUES (1,'admin@example.com','Admin',?,1)").bind(role).run();
    await db.prepare('INSERT INTO admin_sessions (admin_id,session_hash,expires_at) VALUES (1,?,?)').bind(hash,Math.floor(Date.now()/1000)+3600).run();
    return token;
}
beforeAll(async () => {
    for (const name of Object.keys(migrations).sort()) {
        const sql = String(migrations[name]).replace(/--.*$/gmu, '');
        for (const part of sql.split(/;(?!\s*END\b)/iu)) if (part.trim()) await db.prepare(part).run();
    }
});
beforeEach(async () => {
    vi.restoreAllMocks();
    for (const table of ['registrations','participant_submission_attempts','admin_sessions','admin_login_history','admin_audit_log','admin_accesslist']) await db.prepare(`DELETE FROM ${table}`).run();
    vi.spyOn(globalThis,'fetch').mockImplementation(async (input, init) => {
        if (!String(input).includes('turnstile/v0/siteverify')) throw new Error('Unexpected external call');
        const payload = JSON.parse(String(init?.body));
        return Response.json({ success: payload.response !== 'bad', hostname: 'gitanushilanam.net', action: payload.response === 'wrong-action' ? 'mentor_login' : 'participant_submission_login' });
    });
    await seed();
});

describe('Participant submission login', () => {
    it('matches registered email and international phone, returns all selected competitions and restores a session', async () => {
        const token = await session(' PARTICIPANT@EXAMPLE.COM ', '+91 98765 43210');
        const result = await (await api('/api/participant-submissions','GET',undefined,token)).json<any>();
        expect(result.competitions.map((c:any)=>c.key)).toEqual(['bhagavad_gita_quiz',shloka,reel,'treasure_hunt']);
        expect(result.competitions.filter((c:any)=>c.accepts_links).map((c:any)=>c.key)).toEqual([shloka,reel]);
        expect(await db.prepare('SELECT session_hash FROM participant_submission_sessions').first<string>('session_hash')).not.toBe(token);
        await seed(2,'+14155552671','us@example.com',[0,1,0,0]);
        const us = await session('us@example.com','+1 415 555 2671');
        const single = await (await api('/api/participant-submissions','GET',undefined,us)).json<any>();
        expect(single.competitions.map((c:any)=>c.key)).toEqual([shloka]);
    });
    it('rejects wrong credentials, failed Turnstile and wrong widget action', async () => {
        expect((await login('other@example.com')).status).toBe(401);
        expect((await login(undefined,undefined,'bad')).status).toBe(403);
        expect((await login(undefined,undefined,'wrong-action')).status).toBe(403);
        expect((await login(undefined,'9876543210')).status).toBe(400);
    });
    it('limits repeated failed security checks', async () => {
        for (let i=0;i<15;i++) expect((await login(undefined,undefined,'bad')).status).toBe(403);
        expect((await login()).status).toBe(429);
    });
    it('allows a classroom of regular participants to log in from one network without using up the failure limits', async () => {
        for (let i = 11; i <= 61; i++) {
            const email = `student${i}@example.org`, phone = `+9198765432${i}`;
            await seed(i, phone, email);
            const token = await session(email, phone);
            await api('/api/participant-submissions/logout', 'POST', undefined, token);
        }
        for (let i = 0; i < 16; i++) await session();
        expect(await db.prepare('SELECT COUNT(*) AS n FROM participant_submission_attempts').first('n')).toBe(0);
    });
    it('keeps failed credentials limited across successful logins and releases the network after 15 minutes', async () => {
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        for (let i = 0; i < 15; i++) expect((await login('wrong@example.org')).status).toBe(401);
        expect((await login('WRONG@example.org', '+91 98765 43210')).status).toBe(429);
        await session();
        for (let i = 0; i < 35; i++) expect((await login(`wrong${i}@example.org`)).status).toBe(401);
        expect((await login()).status).toBe(429);
        clock.mockReturnValue(now + 900_000);
        await session();
        expect((await login('wrong@example.org')).status).toBe(401);
    });
    it('expires sessions, logs out and invalidates access after contact details change', async () => {
        const token = await session();
        await api('/api/participant-submissions/logout','POST',undefined,token);
        expect((await api('/api/participant-submissions','GET',undefined,token)).status).toBe(401);
        const second = await session();
        await db.prepare('UPDATE participant_submission_sessions SET expires_at=0').run();
        expect((await change(second)).status).toBe(401);
        const third = await session();
        await db.prepare("UPDATE registrations SET phone='+919123456789' WHERE id=1").run();
        expect((await change(third)).status).toBe(401);
    });
    it('blocks foreign origins and unauthenticated changes', async () => {
        expect((await change('f'.repeat(64))).status).toBe(401);
        expect((await api('/api/participant-submissions/login','POST',{},undefined,'https://other.example')).status).toBe(403);
    });
    it('shows quiz-only institute registration without submission access', async () => {
        await db.prepare("UPDATE registrations SET registration_type='institute',institute_school_key='school',shloka_recitation=0,animated_bg_video=0,treasure_hunt=0 WHERE id=1").run();
        const token = await session();
        const result=await (await api('/api/participant-submissions','GET',undefined,token)).json<any>();
        expect(result.competitions).toHaveLength(1); expect(result.competitions[0].accepts_links).toBe(false);
        expect((await change(token)).status).toBe(403);
    });
});
describe('Saving and replacing competition links', () => {
    it.each(sharingLinks)('accepts and preserves a supported video sharing link: %s', link => {
        expect(submissionVideoLink('  ' + link + '  ')).toBe(link);
    });
    it.each([
        'https://vimeo.com/123456', 'https://example.com/reel.mp4', 'https://bit.ly/Video123',
        'https://youtube.com.evil.example/watch?v=123', 'https://notfacebook.com/reel/123',
        'https://evilsharepoint.com/:v:/123', 'https://drive.google.com.evil.example/file/d/123/view',
        'https://drive.google.com/drive/folders/firstVideo12345',
        'https://drive.google.com/drive/u/0/folders/firstVideo12345',
        'https://drive.google.com/drive/%66olders/firstVideo12345',
        'https://drive.google.com/drive/home', 'https://www.youtube.com/',
        'https://user@drive.google.com/file/d/firstVideo12345/view',
        'https://user:password@www.youtube.com/watch?v=123', 'https://youtube.com@evil.example/video',
        'https://www.youtube.com:8080/watch?v=123', 'javascript:alert(1)', 'data:text/html,video',
        'file:///video.mp4', 'ftp://www.dropbox.com/video.mp4', 'www.youtube.com/watch?v=123',
        'https://you\ntube.com/watch?v=123', 'https://youtube.com\\@evil.example/video',
        'https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com',
        'https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com'
    ])('rejects an unsupported or malformed video link: %s', link => {
        expect(() => submissionVideoLink(link)).toThrow();
    });
    it('supports long sharing tokens and rejects empty, non-text or oversized links', () => {
        const link = 'https://onedrive.live.com/?id=FILE123&authkey=' + 'a'.repeat(3000);
        expect(submissionVideoLink(link)).toBe(link);
        for (const invalid of ['', '  ', null, 123, 'https://youtu.be/' + 'a'.repeat(8192)]) {
            expect(() => submissionVideoLink(invalid)).toThrow();
        }
    });
    it.each([shloka, reel])('saves and replaces supported links for %s without contacting the video providers', async competition => {
        const token = await session();
        vi.mocked(globalThis.fetch).mockClear();
        for (const [revision, link] of sharingLinks.entries()) {
            const response = await change(token, competition, revision, link);
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ submission: { link, revision: revision + 1 } });
        }
        expect(globalThis.fetch).not.toHaveBeenCalled();
        const result = await (await api('/api/participant-submissions', 'GET', undefined, token)).json<any>();
        expect(result.competitions.find((c: any) => c.key === competition).submission.link).toBe(sharingLinks.at(-1));
        const reviewer = await admin('judge');
        const review = await (await api('/admin/api/submissions', 'GET', undefined, reviewer)).json<any>();
        expect(review.participants[0][competition === shloka ? 'shloka_link' : 'reel_link']).toBe(sharingLinks.at(-1));
    });
    it.each([shloka, reel])('keeps the saved %s video and history when an unsupported provider or Drive folder is submitted', async competition => {
        const token = await session();
        await change(token, competition, 0, sharingLinks[3]);
        for (const link of ['https://vimeo.com/12345', 'https://drive.google.com/drive/folders/firstVideo12345']) {
            expect((await change(token, competition, 1, link)).status).toBe(400);
        }
        expect(await db.prepare('SELECT link FROM competition_submissions WHERE competition=?').bind(competition).first<string>('link')).toBe(sharingLinks[3]);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submission_history').first<number>('n')).toBe(1);
    });
    it('allows a Shloka participant to replace a Drive file with a YouTube Short and keeps both in review history', async () => {
        const token = await session();
        const short = 'https://youtube.com/shorts/AbCde123_45?si=share-token';
        expect((await change(token, shloka, 0, video1)).status).toBe(200);
        expect((await change(token, shloka, 1, short)).status).toBe(200);
        const review = await api('/admin/api/submissions/1/shloka_recitation/history', 'GET', undefined, await admin('judge'));
        expect((await review.json<any>()).history[0]).toMatchObject({ link: short, previous_link: video1 });
    });
    it('keeps one link per competition with independent revisions', async () => {
        const token=await session();
        expect((await change(token)).status).toBe(200);
        expect((await change(token,reel,0,video2)).status).toBe(200);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submissions').first<number>('n')).toBe(2);
        const result=await (await change(token,shloka,1,video2)).json<any>();
        expect(result.submission).toMatchObject({link:video2,revision:2});
        expect(await db.prepare("SELECT previous_link,link FROM competition_submission_history WHERE competition=? AND revision=2").bind(shloka).first()).toEqual({previous_link:video1,link:video2});
    });
    it('retains the old link on validation failure and rejects unsupported links', async () => {
        const token=await session(); await change(token);
        expect((await change(token,shloka,1,'javascript:alert(1)')).status).toBe(400);
        expect(await db.prepare('SELECT link FROM competition_submissions').first<string>('link')).toBe(video1);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submission_history').first<number>('n')).toBe(1);
    });
    it('records withdrawal, preserves history and allows a later replacement', async () => {
        const token=await session();await change(token);
        expect(await (await change(token,shloka,1,null)).json()).toMatchObject({submission:{link:null,revision:2}});
        expect(await (await change(token,shloka,2,video2)).json()).toMatchObject({submission:{link:video2,revision:3}});
        expect(await db.prepare("SELECT action,previous_link FROM competition_submission_history WHERE revision=2").first()).toEqual({action:'remove',previous_link:video1});
    });
    it('rejects removal of a nonexistent submission', async () => {
        expect((await change(await session(),shloka,0,null)).status).toBe(409);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submissions').first<number>('n')).toBe(0);
    });
    it('deduplicates concurrent retries and does not duplicate history', async () => {
        const token=await session(), key=crypto.randomUUID();
        expect((await Promise.all([change(token,shloka,0,video1,key),change(token,shloka,0,video1,key)])).map(r=>r.status)).toEqual([200,200]);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submission_history').first<number>('n')).toBe(1);
        expect((await change(token,shloka,0,video2,key)).status).toBe(409);
    });
    it('allows only one concurrent new submission and rejects a stale tab', async () => {
        const token=await session();
        const results=await Promise.all([change(token),change(token,shloka,0,video2)]);
        expect(results.map(r=>r.status).sort()).toEqual([200,409]);
        expect((await change(token,shloka,0,video2)).status).toBe(409);
    });
    it('does not resurrect an old link when an earlier request is retried', async () => {
        const token=await session(), key=crypto.randomUUID();await change(token,shloka,0,video1,key);await change(token,shloka,1,video2);
        const result=await (await change(token,shloka,0,video1,key)).json<any>();
        expect(result.already_saved).toBe(true);expect(result.submission.link).toBe(video2);expect(result.applied_revision).toBe(1);
    });
    it('rolls back the current link if history cannot be written', async () => {
        const token=await session();await change(token);
        await db.prepare("CREATE TRIGGER fail_submission_history BEFORE INSERT ON competition_submission_history BEGIN SELECT RAISE(ABORT,'test failure'); END").run();
        try {
            expect((await change(token,shloka,1,video2)).status).toBe(503);
            expect(await db.prepare('SELECT link FROM competition_submissions').first<string>('link')).toBe(video1);
        } finally { await db.prepare('DROP TRIGGER fail_submission_history').run(); }
    });
    it('uses the logged-in identity and prevents cross-account access and retries', async () => {
        const token=await session(), key=crypto.randomUUID();await seed(2,'+919123456789','two@example.com');
        await change(token,shloka,0,video1,key,{registration_id:2});
        expect(await db.prepare('SELECT registration_id FROM competition_submissions').first<number>('registration_id')).toBe(1);
        const other=await session('two@example.com','+919123456789');
        expect((await change(other,shloka,0,video1,key)).status).toBe(409);
        const result=await (await api('/api/participant-submissions','GET',undefined,other)).json<any>();
        expect(result.competitions.every((c:any)=>!c.submission)).toBe(true);
    });
    it('does not share retry identifiers between concurrent accounts', async () => {
        await seed(2,'+919123456789','two@example.com');
        const first=await session(),second=await session('two@example.com','+919123456789'),key=crypto.randomUUID();
        const responses=await Promise.all([change(first,shloka,0,video1,key),change(second,shloka,0,video2,key)]);
        expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
        expect(await db.prepare('SELECT COUNT(*) AS n FROM competition_submissions').first<number>('n')).toBe(1);
    });
    it('checks current competition eligibility and defers Treasure Hunt', async () => {
        const token=await session();await db.prepare('UPDATE registrations SET shloka_recitation=0 WHERE id=1').run();
        expect((await change(token)).status).toBe(403);
        expect((await change(token,'treasure_hunt')).status).toBe(400);
        expect((await change(token,'bhagavad_gita_quiz')).status).toBe(400);
    });
    it.each([shloka,reel] as const)('keeps %s open beyond the former cutoff while its new deadline is pending', async competition => {
        submissionCompetitions[competition].deadline = null;
        expect(submissionCompetitions[competition].deadline).toBeNull();
        expect(closesAt(competition)).toBeNull();
        vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2030-12-15T00:00:00+05:30'));
        const token = await session();
        const result = await (await api('/api/participant-submissions', 'GET', undefined, token)).json<any>();
        expect(result.competitions.find((item: any) => item.key === competition)).toMatchObject({ deadline: null, closed: false });
        expect((await change(token, competition)).status).toBe(200);
        expect((await change(token, competition, 1, video2)).status).toBe(200);
        expect((await change(token, competition, 2, null)).status).toBe(200);
    });
    it.each([shloka,reel] as const)('locks saves and removals at the exact deadline for %s, while allowing retry recovery and viewing', async competition=>{
        expect(submissionCompetitions[competition].deadline).toBe('2026-12-20T23:59:59+05:30');
        const end = Date.parse('2026-12-21T00:00:00+05:30');
        expect(closesAt(competition)).toBe(end);
        vi.spyOn(Date, 'now').mockReturnValue(end - 1);
        const token=await session(),key=crypto.randomUUID();expect((await change(token,competition,0,video1,key)).status).toBe(200);
        const open = await (await api('/api/participant-submissions','GET',undefined,token)).json<any>();
        expect(open.competitions.find((item: any) => item.key === competition)).toMatchObject({ deadline: submissionCompetitions[competition].deadline, closed: false });
        vi.spyOn(Date,'now').mockReturnValue(end);
        expect((await change(token,competition,1,video2)).status).toBe(410);
        expect((await change(token,competition,1,null)).status).toBe(410);
        expect((await change(token,competition,0,video1,key)).status).toBe(200);
        const closed = await (await api('/api/participant-submissions','GET',undefined,token)).json<any>();
        expect(closed.competitions.find((item: any) => item.key === competition)).toMatchObject({ closed: true, submission: { link: video1 } });
    });
    it.each([18, 19, 20])('keeps Shloka and Reel submissions open on %i December IST', async day => {
        vi.spyOn(Date, 'now').mockReturnValue(Date.parse(`2026-12-${day}T12:00:00+05:30`));
        const token = await session();
        expect((await change(token, shloka)).status).toBe(200);
        expect((await change(token, reel)).status).toBe(200);
    });
    it('remains independent of the registration closing date',async()=>{
        const token=await session();
        const response=await worker.fetch(new Request('https://example.com/api/participant-submissions/'+shloka,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'save',link:video1,expected_revision:0,request_id:crypto.randomUUID()})}),{...testEnv,REGISTRATION_DEADLINE:'2000-01-01T00:00:00Z'});
        expect(response.status).toBe(200);
    });
});
describe('Admin submission review',()=>{
    it('includes missing submissions, registration flags, totals and group/status filters',async()=>{
        await seed(2,'+919123456789','two@example.com',[1,1,0,0]);
        await change(await session());const token=await admin();
        const result=await (await api('/admin/api/submissions','GET',undefined,token)).json<any>();
        expect(result.total).toBe(2);expect(result.counts).toEqual({eligible_participants:2,expected_links:3,submitted_links:1,missing_links:2});
        expect(result.participants.find((p:any)=>p.id===2).shloka_link).toBe(null);
        const filtered=await (await api('/admin/api/submissions?competition=shloka_recitation&status=missing&participant_group=youth_adult','GET',undefined,token)).json<any>();
        expect(filtered.participants.map((p:any)=>p.id)).toEqual([2]);
    });
    it('shows removed and replaced links in protected history',async()=>{
        const participant=await session();await change(participant);await change(participant,shloka,1,video2);await change(participant,shloka,2,null);
        const token=await admin('judge');
        const result=await (await api('/admin/api/submissions/1/shloka_recitation/history','GET',undefined,token)).json<any>();
        expect(result.history.map((row:any)=>row.action)).toEqual(['remove','save','save']);expect(result.history[0].previous_link).toBe(video2);
        expect((await api('/admin/api/submissions/1/shloka_recitation/history','GET',undefined,participant)).status).toBe(401);
        expect((await api('/admin/api/submissions','POST',{},token)).status).toBe(405);
    });
    it('rejects unsupported filters and unauthenticated review',async()=>{
        expect((await api('/admin/api/submissions')).status).toBe(401);
        const token=await admin();
        expect((await api('/admin/api/submissions?competition=bad','GET',undefined,token)).status).toBe(400);
        expect((await api('/admin/api/submissions?competition=treasure_hunt&status=missing','GET',undefined,token)).status).toBe(400);
    });
    it('keeps participant deletion compatible and removes associated sessions and links',async()=>{
        const token=await session();await change(token);
        const adminToken = await admin();
        const deleted = await api('/admin/api/registrations/1', 'DELETE', { confirmation_email: 'participant@example.com' }, adminToken);
        expect(deleted.status).toBe(200);
        for (const table of ['competition_submissions','competition_submission_history','participant_submission_sessions']) expect(await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n')).toBe(0);
        expect((await api('/api/participant-submissions','GET',undefined,token)).status).toBe(401);
    });
});
