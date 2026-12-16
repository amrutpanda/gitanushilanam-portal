import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import worker from '../src/index';
import schema from '../migrations-quiz/0001_quiz.sql?raw';
import countsOnly from '../migrations-quiz/0002_demo_counts_only.sql?raw';
import school from '../migrations-school-students/0001_school_students.sql?raw';
import roster from '../migrations-school-students/0002_school_admin.sql?raw';
import login from '../migrations-school-students/0003_school_login.sql?raw';
import { submissionHash } from '../src/submission-support';
import { expireQuizAttempts } from '../src/quiz-session';
import { SAMPLE, TOTAL_MS } from '../src/quiz-support';

const quiz = env.QUIZ_DB, users = env.gitanushilanam_db, schools = env.SCHOOL_STUDENTS_DB;
const testEnv = {...env, TURNSTILE_SECRET_KEY: 'test', RESEND_API_KEY: 'test'};
const regular = 'a'.repeat(64), student = 'school.'+'b'.repeat(64), excluded = 'c'.repeat(64);
const sample = Array(15).fill(1);
sample[1] = 3;
sample[9] = 2;
sample[11] = 5;
const stages = (lang: string) => Array.from({length:8},(_,i)=>lang+'-stage-'+i);
const input = () => ({id: crypto.randomUUID(), language: 'en', previous: 0});
async function call(endpoint: string, data: object = {}, token = regular, origin = 'https://gitanushilanam.net') {
    const response = await worker.fetch(new Request('https://example.com/api/quiz/sample/'+endpoint, {
        method: 'POST', headers: {Origin: origin, 'Content-Type':'application/json', Authorization:'Bearer '+token},
        body: JSON.stringify(data),
    }), testEnv);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json<any>();
    expect(JSON.stringify(body)).not.toContain('answer_key');
    return { code: response.status, ...body };
}
beforeAll(async () => {
    for (const [db, sql] of [[quiz,schema],[quiz,countsOnly],[schools,school],[schools,roster],[schools,login]] as const) {
        for (const stmt of sql.replace(/--.*$/gmu,'').split(/;(?!\s*END\b)/iu)) if (stmt.trim()) await db.prepare(stmt).run();
    }
    await users.prepare(`CREATE TABLE registrations (id INTEGER PRIMARY KEY, name, email, phone, participant_group,
        registration_type, bhagavad_gita_quiz, shloka_recitation, animated_bg_video, treasure_hunt)`).run();
    await users.prepare('CREATE TABLE participant_submission_sessions (registration_id, session_hash, expires_at, email, phone)').run();
    for (const [i, token] of [regular,excluded].entries()) {
        await users.prepare("INSERT INTO registrations VALUES (?,'Student','t@example.org','0','junior','individual',?,0,0,0)").bind(i+1,1-i).run();
        await users.prepare("INSERT INTO participant_submission_sessions VALUES (?,?,9999999999,'t@example.org','0')")
            .bind(i+1,await submissionHash(token)).run();
    }
    const fake = 'f'.repeat(64);
    await schools.prepare("INSERT INTO schools VALUES (10001,'School','State','District','City')").run();
    await schools.prepare('INSERT INTO school_imports(school_id, roster_hash, row_count) VALUES(10001,?,1)').bind(fake).run();
    await schools.prepare(`INSERT INTO school_students(school_id,student_no,registration_no,name,email,participant_group,
        source_row,roster_hash,login_digest) VALUES (10001,1,'1000100001','Student','a@example.org','senior',1,?,?)`).bind(fake,fake).run();
    await schools.prepare("INSERT INTO school_student_sessions VALUES (?,'1000100001','a@example.org',?,9999999999)")
        .bind(await submissionHash(student),fake).run();
    for (const language of ['en','hi']) {
        const questions = sample.map((mask,i)=>({text:language+i, options:['A','B','C','D'], multiple: (mask & (mask-1))!==0, secret:'never send'}));
        const order = stages(language);
        questions[9].options = [2,0,1,4].map(n=>order.slice(n).concat(order.slice(0,n)).join(' → '));
        questions[11].options = ['A','B','C','D'].map(t=>t+'  —  '+language+' meaning '+t);
        await quiz.prepare('INSERT INTO quiz_papers VALUES (?,?,?,?)')
            .bind(SAMPLE,language,JSON.stringify(questions),JSON.stringify(sample)).run();
    }
});
const opening = Date.parse('2026-12-15T18:30:00Z'); // Midnight on 16 December in India.
beforeEach(async () => {
    vi.spyOn(Date, 'now').mockReturnValue(opening + 60_000);
    await quiz.prepare('DELETE FROM quiz_attempts').run();
    await quiz.prepare('DELETE FROM quiz_attempt_counts').run();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Sample Quiz', () => {
    it.each(['en','hi'])('shuffles tiles, resumes the same layout and awards exact %s placements only', async language => {
        const data = {...input(), language, tiles:true};
        const first = await call('start', data);
        expect(first.code).toBe(200);
        const order=first.questions[9], match=first.questions[11];
        expect(Object.keys(order).sort()).toEqual(['kind','text','tiles']);
        expect(Object.keys(match).sort()).toEqual(['kind','terms','text','tiles']);
        expect(order.kind).toBe('sequence');
        expect(match.kind).toBe('match');
        expect(order.tiles.slice().sort()).toEqual(stages(language));
        expect(match.terms).toEqual(['A','B','C','D']);
        expect(first.questions[10].options).toEqual(['A','B','C','D']);
        const resumed=await call('start',{...data,id:crypto.randomUUID(),language:language==='hi'?'en':'hi'});
        expect(resumed.questions).toEqual(first.questions);
        const answers = Array(15).fill(0);
        answers[9]=stages(language).map(s=>order.tiles.indexOf(s)+1);
        answers[11]=match.terms.map((t:string,i:number)=>i%2 ? 0 : match.tiles.indexOf(language+' meaning '+t)+1);
        const result=await call('submit',{id:data.id,answers});
        expect(result.attempt).toEqual({score:2,total:15,incorrect:0,unanswered:13,finished:true,language,attempt_no:1});
        const next=await call('start',{...data,id:crypto.randomUUID(),previous:1});
        const tiles=next.questions[9].tiles;
        answers[9]=stages(language).map(s=>tiles.indexOf(s)+1).reverse();
        answers[11]=[1,2,3,4];
        expect((await call('submit',{id:next.attempt.id,answers})).attempt).toMatchObject({score:0,incorrect:2,unanswered:13});
    });
    it('rejects duplicate, invalid or misplaced tiles and distinguishes partial from blank answers', async()=>{
        const data = {...input(),tiles:true};
        await call('start',data,student);
        for (const [i,bad] of [[11,[1,1,0,0]],[9,[1,2]],[9,[1,2,3,4,5,6,7,9]],[11,[0,0,0,'1']],[0,[1,2,3,4]]] as const) {
            const answers=Array(15).fill(0);
            answers[i]=bad;
            expect((await call('submit',{id:data.id,answers},student)).code).toBe(400);
        }
        const answers=Array(15).fill(0);
        answers[9]=[1,0,0,0,0,0,0,0];
        answers[11]=[0,0,0,0];
        expect((await call('submit',{id:data.id,answers},student)).attempt).toMatchObject({score:0,incorrect:1,unanswered:14});
        expect(await quiz.prepare('SELECT count(*) AS n FROM quiz_attempts').first('n')).toBe(0);
    });
    it('allows instructions but blocks starts and submissions before midnight IST for both login types', async () => {
        vi.mocked(Date.now).mockReturnValue(opening - 1);
        for (const token of [regular, student]) {
            expect(await call('status',{},token)).toMatchObject({code:200, attempt:null, opens_at:opening});
            const blocked = await call('start',{...input(),server_time:opening+1},token);
            expect(blocked.code).toBe(403);
            expect(blocked).not.toHaveProperty('questions');
            expect((await call('submit',{...input(),answers:sample},token)).code).toBe(403);
        }
        expect(await quiz.prepare('SELECT * FROM quiz_attempts').first()).toBeNull();
        expect(await quiz.prepare('SELECT * FROM quiz_attempt_counts').first()).toBeNull();
    });
    it('opens exactly at midnight IST and remains available on subsequent days', async () => {
        for (const [time,token] of [[opening,regular],[opening+86400000,student]] as const) {
            vi.mocked(Date.now).mockReturnValue(time);
            expect(await call('status',{},token)).not.toHaveProperty('opens_at');
            const first = await call('start',input(),token);
            expect(first).toMatchObject({code:200, started_at:time, attempt:{attempt_no:1,deadline:time+TOTAL_MS}});
            expect((await call('submit',{id:first.attempt.id,answers:sample},token)).code).toBe(200);
        }
    });
    it('guards every endpoint and denies invalid languages and foreign origins', async () => {
        for (const route of ['status','start','submit']) {
            expect((await call(route,{},'invalid')).code).toBe(401);
            expect((await call(route,{},excluded)).code).toBe(403);
        }
        expect((await call('start',input(),regular,'https://invalid.example')).code).toBe(403);
        expect((await call('start',{...input(),language:'xx'})).code).toBe(400);
        expect((await call('status')).attempt).toBeNull();
    });
    it('separates accounts and languages, resumes one attempt and hides grading data', async () => {
        const first = await call('start',input());
        expect(first.code).toBe(200);
        expect(first.attempt.deadline-first.started_at).toBe(TOTAL_MS);
        expect(first.step_ms).toBe(60000);
        expect(first.questions).toHaveLength(15);
        expect(Object.keys(first.questions[0]).sort()).toEqual(['multiple','options','text']);
        expect(first.attempt).not.toHaveProperty('score');
        expect((await call('start',{...input(),language:'hi'})).attempt).toEqual(first.attempt);
        const another = await call('start',{...input(),language:'hi'},student);
        expect(another.questions[0].text).toBe('hi0');
        expect(another.attempt.attempt_no).toBe(1);
        expect((await call('submit',{id:first.attempt.id,answers:sample},student)).code).toBe(404);
    });
    it('sets a fixed 15-minute deadline that cannot be shortened by advancing or resuming', async () => {
        const first = await call('start',input());
        const { id, deadline } = first.attempt;
        expect(deadline - first.started_at).toBe(15 * 60_000);
        expect(first.review_ms).toBe(0);
        expect((await call('review',{id,at:first.started_at+1})).code).toBe(404);
        expect((await call('status')).attempt).toEqual(first.attempt);
        const resumed = await call('start',{...input(), deadline:deadline+60_000});
        expect(resumed.attempt).toEqual(first.attempt);
        expect(resumed.started_at).toBe(first.started_at);
    });
    it('allows delivery just after timeout but gives no extra time for answering', async () => {
        const first = await call('start', input());
        const deadline = Date.now() - 100;
        await quiz.prepare('UPDATE quiz_attempts SET deadline=?, started_at=?').bind(deadline,deadline-TOTAL_MS).run();
        expect((await call('start',input())).code).toBe(409);
        expect((await call('submit',{id:first.attempt.id, answers:sample})).attempt.score).toBe(15);
    });
    it('awards exact matches only, accepts early submission once, counts repeat attempts and returns only totals', async () => {
        const data = input();
        await call('start',data);
        const answers = sample.slice();
        answers[0]=0; answers[1]=1; answers[2]=4;
        const response = await call('submit',{...data,answers,score:15});
        expect(response.attempt).toMatchObject({score:12,incorrect:2,unanswered:1,total:15,finished:true});
        expect(response).not.toHaveProperty('answers');
        expect(response).not.toHaveProperty('questions');
        expect((await call('submit',{...data,answers:sample})).code).toBe(404);
        expect((await call('start',data)).code).toBe(409);
        expect((await call('status')).attempt).toEqual({finished:true,attempt_no:1});
        expect(await quiz.prepare('SELECT * FROM quiz_attempts').first()).toBeNull();
        expect(await quiz.prepare('SELECT * FROM quiz_attempt_counts').first())
            .toEqual({exam:SAMPLE,participant:'registration:1',attempt_no:1});
        expect((await call('start',{...input(),previous:1})).attempt.attempt_no).toBe(2);
        const extra=sample.slice(); extra[1]=7;
        const id=(await call('status')).attempt.id;
        expect((await call('submit',{id,answers:extra})).attempt.score).toBe(14);
        expect((await call('status')).attempt).toEqual({finished:true,attempt_no:2});
    });
    it('rejects checkpoints, invalid selections and late submissions, with no answer or score storage', async () => {
        const data = input(), {id} = data;
        await call('start',data);
        for (const answers of [[], Array(15).fill(16), Array(15).fill(3), Array(15).fill('A')]) {
            expect((await call('submit',{id,answers})).code).toBe(400);
        }
        expect((await call('checkpoint',{id,answers:sample})).code).toBe(404);
        const active = await quiz.prepare('SELECT * FROM quiz_attempts').first();
        expect(Object.keys(active!).sort()).toEqual(['attempt_no','deadline','exam','id','language','participant','started_at']);
        const resumed=await call('start',input());
        expect(resumed.attempt.id).toBe(id);
        expect(resumed).not.toHaveProperty('answers');
        await quiz.prepare('UPDATE quiz_attempts SET deadline=1').run();
        expect((await call('submit',{id,answers:sample})).code).toBe(404);
        expect((await call('status')).attempt).toEqual({finished:true,attempt_no:1});
    });
    it('purges abandoned attempts and retains just the count', async () => {
        await call('start',input(),student);
        await quiz.prepare('UPDATE quiz_attempts SET deadline=1').run();
        await expireQuizAttempts(quiz);
        expect(await quiz.prepare('SELECT * FROM quiz_attempts').first()).toBeNull();
        expect((await call('status',{},student)).attempt).toEqual({finished:true,attempt_no:1});
        expect((await call('start',{...input(),previous:1},student)).attempt.attempt_no).toBe(2);
    });
});
