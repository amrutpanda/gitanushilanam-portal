import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
import worker from '../src/index';
import schema from '../migrations-quiz/0001_quiz.sql?raw';
import school from '../migrations-school-students/0001_school_students.sql?raw';
import roster from '../migrations-school-students/0002_school_admin.sql?raw';
import login from '../migrations-school-students/0003_school_login.sql?raw';
import { submissionHash } from '../src/submission-support';
import { expireQuizAttempts } from '../src/quiz-session';
import { DEMO, TOTAL_MS, SAVE_MS } from '../src/quiz-support';

const quiz = env.QUIZ_DB, users = env.gitanushilanam_db, schools = env.SCHOOL_STUDENTS_DB;
const testEnv = {...env, TURNSTILE_SECRET_KEY: 'test', RESEND_API_KEY: 'test'};
const regular = 'a'.repeat(64), student = 'school.'+'b'.repeat(64), excluded = 'c'.repeat(64);
const sample = Array(15).fill(1);
sample[1] = 3;
const input = () => ({id: crypto.randomUUID(), language: 'en'});
async function call(endpoint: string, data: object = {}, token = regular, origin = 'https://gitanushilanam.net') {
    const response = await worker.fetch(new Request('https://example.com/api/quiz/demo/'+endpoint, {
        method: 'POST', headers: {Origin: origin, 'Content-Type':'application/json', Authorization:'Bearer '+token},
        body: JSON.stringify(data),
    }), testEnv);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json<any>();
    expect(JSON.stringify(body)).not.toContain('answer_key');
    return { code: response.status, ...body };
}
beforeAll(async () => {
    for (const [db, sql] of [[quiz,schema],[schools,school],[schools,roster],[schools,login]] as const) {
        for (const stmt of sql.replace(/--.*$/gmu,'').split(';')) if (stmt.trim()) await db.prepare(stmt).run();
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
        const questions = sample.map((mask,i)=>({text:language+i, options:['A','B','C','D'], multiple: mask===3, secret:'never send'}));
        await quiz.prepare('INSERT INTO quiz_papers VALUES (?,?,?,?)')
            .bind(DEMO,language,JSON.stringify(questions),JSON.stringify(sample)).run();
    }
});
beforeEach(async () => { await quiz.prepare('DELETE FROM quiz_attempts').run(); });

describe('Demo Quiz', () => {
    it('guards every endpoint and denies invalid languages and foreign origins', async () => {
        for (const route of ['status','start','checkpoint','submit']) {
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
        expect(first.next_at-first.started_at).toBe(60000);
        expect(first.questions).toHaveLength(15);
        expect(Object.keys(first.questions[0]).sort()).toEqual(['multiple','options','text']);
        expect(first.attempt).not.toHaveProperty('score');
        expect((await call('start',{...input(),language:'hi'})).attempt).toEqual(first.attempt);
        const another = await call('start',{...input(),language:'hi'},student);
        expect(another.questions[0].text).toBe('hi0');
        expect(another.attempt.attempt_no).toBe(1);
        expect((await call('submit',{id:first.attempt.id,answers:sample},student)).code).toBe(404);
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
        expect((await call('submit',{...data,answers:sample})).attempt).toEqual(response.attempt);
        expect((await call('start',data)).attempt).toEqual(response.attempt);
        expect((await call('start',input())).attempt.attempt_no).toBe(2);
        const extra=sample.slice(); extra[1]=7;
        const id=(await call('status')).attempt.id;
        expect((await call('submit',{id,answers:extra})).attempt.score).toBe(14);
    });
    it('rejects invalid masks and stores one checkpoint without returning the provisional score', async () => {
        const {id} = input();
        const start = await call('start',{id,language:'en'});
        for (const answers of [[], Array(15).fill(16), Array(15).fill(3), Array(15).fill('A')]) {
            expect((await call('submit',{id,answers})).code).toBe(400);
        }
        const payload = {id,answers:sample,position:10,next_at:start.next_at};
        expect((await call('checkpoint',payload)).code).toBe(400);
        await quiz.prepare('UPDATE quiz_attempts SET started_at=started_at-?, deadline=deadline-?').bind(SAVE_MS,SAVE_MS).run();
        const saved=await call('checkpoint',payload);
        expect(saved.code).toBe(200);
        expect(saved.attempt).not.toHaveProperty('score');
        expect((await call('checkpoint',{...payload,answers:Array(15).fill(0)})).saved_at).toBe(saved.saved_at);
        const resumed=await call('start',input());
        expect(resumed.answers).toEqual(sample);
        expect(resumed.position).toBe(10);
        expect(resumed.attempt).not.toHaveProperty('score');
        await quiz.prepare('UPDATE quiz_attempts SET deadline=1').run();
        expect((await call('submit',{id,answers:Array(15).fill(0)})).attempt.score).toBe(15);
    });
    it('automatically closes abandoned attempts with the last saved state', async () => {
        await call('start',input(),student);
        await quiz.prepare('UPDATE quiz_attempts SET deadline=1').run();
        await expireQuizAttempts(quiz);
        expect((await call('status',{},student)).attempt).toMatchObject({finished:true,score:0,unanswered:15});
        expect((await call('start',input(),student)).attempt.attempt_no).toBe(2);
    });
});
