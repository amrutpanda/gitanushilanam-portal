import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import worker from '../src/index';
import {competitionAction} from '../src/competition-actions';
import {handleCompetitionAdmin} from '../src/competition-admin';
import {getRound,participantPage,selectionPopulation} from '../src/competition-data';
import { submissionHash } from '../src/submission-support';
import { selectQuestions, difficultyMix } from '../src/exam-selection';
import { decodeResponses, displayedAnswer, encodeResponses, unpackAssignment } from '../src/exam-codec';
import { Answer, Assignment, Attempt, Meta } from '../src/exam-model';
import { configuredExam, OFFICIAL_EXAM_DEADLINE } from '../src/exam-config';
import schema from '../migrations-quiz/0003_official_exams.sql?raw';
import allowanceSchema from '../migrations-quiz/0004_submission_allowances.sql?raw';
import managementSchema from '../migrations-quiz/0005_competition_management.sql?raw';
import publicationSchema from '../migrations-quiz/0006_publication_members.sql?raw';
import schoolSchema from '../migrations-school-students/0001_school_students.sql?raw';
import rosterSchema from '../migrations-school-students/0002_school_admin.sql?raw';
import loginSchema from '../migrations-school-students/0003_school_login.sql?raw';
// Generated from the complete prepared banks by scripts/prepare_official_exams.py.
import banks from '../.wrangler/exam-preview-seed/banks.json';

const db=env.QUIZ_DB, start=Date.parse('2026-12-18T06:30:00Z');
const appEnv={...env,TURNSTILE_SECRET_KEY:'test',RESEND_API_KEY:'test'};
const regular='a'.repeat(64), student='school.'+'b'.repeat(64), other='c'.repeat(64), sub='d'.repeat(64);
let clock=start;
const input=()=>({id:crypto.randomUUID(),session:'e'.repeat(64),language:'en'});
async function call(action: string, data: object={}, token=regular, exam='main-quiz-r1') {
    const response=await worker.fetch(new Request('https://example.test/api/exams/'+exam+'/'+action,{
        method:'POST',headers:{Origin:'http://127.0.0.1:5500','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(data)
    }),appEnv);
    const body=await response.json<any>();
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    return {code:response.status,...body};
}
async function row() { return (await db.prepare("SELECT * FROM official_attempts WHERE participant='registration:1'").first<Attempt>())!; }
function payload(a: any, extra: object={}) {
    return {id:a.id,session:'e'.repeat(64),session_version:a.session_version,attempt_no:a.attempt_no,revision:a.revision+1,
        position:19,next_at:a.next_at,answers:Array(20).fill(0),...extra};
}
async function schemaInto(database:D1Database,sql:string) {
    let pending='';
    for(const part of sql.replace(/--.*$/gmu,'').split(';')) {
        pending+=part+';';
        if (/^\s*CREATE TRIGGER/iu.test(pending) && part.trim()!=='END') continue;
        if(pending.replace(/;/gu,'').trim()) await database.prepare(pending).run();
        pending='';
    }
}
beforeAll(async()=>{
    await schemaInto(db,schema);await schemaInto(db,allowanceSchema);await schemaInto(db,managementSchema);await schemaInto(db,publicationSchema);
    for(const sql of [schoolSchema,rosterSchema,loginSchema]) await schemaInto(env.SCHOOL_STUDENTS_DB,sql);
    await env.gitanushilanam_db.prepare(`CREATE TABLE registrations(id INTEGER PRIMARY KEY,name,email,phone,participant_group,
        registration_type,bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt)`).run();
    await env.gitanushilanam_db.prepare('CREATE TABLE participant_submission_sessions(session_hash,registration_id,email,phone,expires_at)').run();
    for(const [id,token,group,eligible] of [[1,regular,'junior',1],[2,other,'junior',0],[3,sub,'sub_junior',1]] as const) {
        await env.gitanushilanam_db.prepare("INSERT INTO registrations VALUES (?,'Fixture','test@example.test','0',?,'individual',?,0,0,1)").bind(id,group,eligible).run();
        await env.gitanushilanam_db.prepare("INSERT INTO participant_submission_sessions VALUES (?,?,'test@example.test','0',9999999999)").bind(await submissionHash(token),id).run();
    }
    for(const name of ['institution_organization','state','city'])await env.gitanushilanam_db.prepare('ALTER TABLE registrations ADD COLUMN '+name+" TEXT DEFAULT ''").run();
    await env.gitanushilanam_db.prepare('CREATE TABLE competition_submissions(registration_id,competition,link,revision,updated_at,PRIMARY KEY(registration_id,competition))').run();
    await env.gitanushilanam_db.prepare('CREATE TABLE competition_submission_history(registration_id,competition,revision,action,link,previous_link,changed_at)').run();
    await env.gitanushilanam_db.prepare('CREATE TABLE admin_accesslist(id PRIMARY KEY,email,name,role,active)').run();
    await env.gitanushilanam_db.prepare('CREATE TABLE admin_sessions(id INTEGER PRIMARY KEY,admin_id,session_hash,expires_at,last_seen_at)').run();
    const schools=env.SCHOOL_STUDENTS_DB, digest='f'.repeat(64);
    await schools.prepare("INSERT INTO schools VALUES (10001,'School','State','District','City')").run();
    await schools.prepare('INSERT INTO school_imports(school_id,roster_hash,row_count) VALUES(10001,?,1)').bind(digest).run();
    await schools.prepare(`INSERT INTO school_students(school_id,student_no,registration_no,name,email,participant_group,source_row,roster_hash,login_digest)
        VALUES(10001,1,'1000100001','School Student','test@example.test','junior',1,?,?)`).bind(digest,digest).run();
    await schools.prepare("INSERT INTO school_student_sessions VALUES (?,'1000100001','test@example.test',?,9999999999)").bind(await submissionHash(student),digest).run();
    await schools.prepare("INSERT INTO school_student_corrections(registration_no,revision,admin_id,name,participant_group) VALUES('1000100001',1,1,'Corrected Student','senior')").run();
    await db.prepare("INSERT INTO official_exams VALUES('main-quiz-r1','bhagavad_gita_quiz','Quiz',0,4102444800000,1200000,60000,5000,1,0)").run();
    await db.prepare("INSERT INTO official_exams VALUES('treasure-hunt','treasure_hunt','Treasure Hunt',0,4102444800000,600000,60000,5000,0,0)").run();
    for(const bank of banks) {
        await db.prepare('INSERT INTO official_banks VALUES(?,?,?,?)').bind(bank.version,bank.category,bank.questions.length,bank.source_version).run();
        await db.prepare('INSERT INTO official_exam_banks VALUES(?,?,?)').bind('main-quiz-r1',bank.category,bank.version).run();
        for(let i=0;i<bank.questions.length;i+=20) await db.batch(bank.questions.slice(i,i+20).flatMap(q=>[
            db.prepare('INSERT INTO official_questions VALUES(?,?,?,?,?,?,?,?,?)').bind(bank.version,q.id,q.source_id,q.type,q.difficulty,q.lesson,q.case_study,q.parent_id,JSON.stringify(q.content)),
            db.prepare('INSERT INTO official_answer_keys VALUES(?,?,?)').bind(bank.version,q.id,JSON.stringify(q.answer))
        ]));
    }
},30000);
beforeEach(async()=>{
    clock=start;vi.spyOn(Date,'now').mockImplementation(()=>clock);
    await env.gitanushilanam_db.prepare('DELETE FROM competition_submissions').run();
    await env.gitanushilanam_db.prepare('DELETE FROM admin_sessions').run();
    await env.gitanushilanam_db.prepare('DELETE FROM admin_accesslist').run();
    await db.prepare('UPDATE competition_rounds SET published=0').run();
    for(const table of ['competition_publication_members','competition_publications','competition_cutoffs','competition_scores','competition_decisions','competition_resolutions','competition_audit','official_exam_settings','official_test_participants','official_results','official_attempt_history','official_attempts','official_allowances']) await db.prepare('DELETE FROM '+table).run();
    await db.prepare("UPDATE official_exams SET enabled=1,opens_at=0,closes_at=4102444800000,results_published=0 WHERE id='main-quiz-r1'").run();
});
afterEach(()=>vi.restoreAllMocks());

describe('official paper selection and binary responses',()=>{
    it('mixes all question types while keeping exact quotas, difficulty, lessons and case dependencies',()=>{
        const blocked=[...Array(8).fill('MCQ-S'),...Array(4).fill('TF'),...Array(4).fill('MCQ-M'),...Array(2).fill('Match'),...Array(2).fill('Arrange')].join(',');
        for(const bank of banks) {
          const patterns=new Set<string>();
          for(let run=0;run<100;run++) {
            // Reproducible draws cover each category without a probabilistic test failure.
            let seed=run+1;
            const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
            const selected=selectQuestions(bank.questions as Meta[],bank.category,random);
            expect(selected).toHaveLength(20);expect(new Set(selected.map(q=>q.id)).size).toBe(20);
            patterns.add(selected.map(q=>q.type).join(','));
            const typeCounts:Record<string,number>={};
            selected.forEach(q=>typeCounts[q.type]=(typeCounts[q.type]||0)+1);
            expect(typeCounts).toEqual({'MCQ-S':8,'TF':4,'MCQ-M':4,Match:2,Arrange:2});
            for(const [type,count] of Object.entries(typeCounts)) {
                const levels=['Easy','Medium','Hard'];
                const available=levels.map(level=>bank.questions.filter(q=>q.type===type && q.difficulty===level).length);
                expect(levels.map(level=>selected.filter(q=>q.type===type && q.difficulty===level).length)).toEqual(difficultyMix(available,count));
            }
            if(bank.category!=='youth_adult') {
                const counts=new Map<string,number>();selected.forEach(q=>counts.set(q.lesson,(counts.get(q.lesson)||0)+1));
                expect(counts.size).toBeGreaterThanOrEqual(6);expect(Math.max(...counts.values())).toBeLessThanOrEqual(4);
                expect(selected.some(q=>q.case_study)).toBe(true);
            }
            selected.forEach((q,i)=>{if(q.parent_id) expect(selected[i-1]?.source_id).toBe(q.parent_id);});
          }
          expect(patterns.size).toBeGreaterThan(1);
          expect([...patterns].some(pattern=>pattern!==blocked)).toBe(true);
        }
        expect(difficultyMix([0,4,0],4)).toEqual([0,4,0]);
        expect(()=>difficultyMix([0,2,0],4)).toThrow();
    });
    it('round-trips shuffled choices and partial tiles and rejects malformed binary data',()=>{
        const assignment:Assignment={version:1,questions:[
            {id:1,type:'MCQ-M',size:4,order:[4,3,2,1]},
            {id:2,type:'Match',size:4,order:[3,1,4,2]},
            {id:3,type:'Arrange',size:5,order:[5,4,3,2,1]}
        ]};
        const answers=[5,[2,0,1,0],[1,2,0,0,5]];
        const blob=encodeResponses(assignment,answers);
        expect(decodeResponses(assignment,blob)).toEqual(answers);
        expect(()=>decodeResponses(assignment,blob.slice(0,-1))).toThrow();
        expect(()=>decodeResponses(assignment,[...blob,0])).toThrow();
        expect(()=>encodeResponses(assignment,[5,[1,1,0,0],0])).toThrow();
        expect(()=>encodeResponses(assignment,[16,0,0])).toThrow();
    });
});
describe('official attempt lifecycle',()=>{
    it('starts a full 20 minutes only at Start, with 60 seconds for each question',async()=>{
        const instructions=await call('status');
        expect(instructions.exam.duration_ms).toBe(20*60_000);
        expect(instructions.exam.step_ms).toBe(60_000);
        expect(instructions.attempt).toBeNull();
        clock+=5*60_000; // Time spent reading instructions consumes no exam time.
        const issued=await call('start',input());
        expect(issued.attempt.started_at).toBe(clock);
        expect(issued.attempt.deadline-clock).toBe(20*60_000);
        expect(issued.attempt.next_at-clock).toBe(60_000);
        clock+=60_000;
        const resumed=await call('start',input());
        expect(resumed.attempt.deadline).toBe(issued.attempt.deadline);
    });
    it('uses the requested IST window and permits an environment deadline override',async()=>{
        const state=await call('status');
        expect(state.exam.opens_at).toBe(Date.parse('2026-12-18T12:00:00+05:30'));
        expect(state.exam.closes_at).toBe(Date.parse(OFFICIAL_EXAM_DEADLINE)+1000);
        const stored=await db.prepare("SELECT * FROM official_exams WHERE id='main-quiz-r1'").first<any>();
        expect(configuredExam(stored,'2026-12-22T23:59:59+05:30').closes_at).toBe(Date.parse('2026-12-23T00:00:00+05:30'));
        expect(()=>configuredExam(stored,'bad date')).toThrow();
        clock=state.exam.closes_at;
        expect((await call('start',input())).code).toBe(403);
    });
    it('instructions create no attempt, school corrections select Senior and Sub Junior is postponed',async()=>{
        expect((await call('status')).attempt).toBeNull();
        expect(await db.prepare('SELECT COUNT(*) n FROM official_attempts').first('n')).toBe(0);
        expect((await call('start',input(),other)).code).toBe(403);
        expect((await call('start',input(),sub)).message).toMatch(/postponed/);
        const school=await call('start',input(),student);
        expect(school.code).toBe(200);expect(school.attempt.category).toBe('senior');
        expect((await call('start',input(),student,'treasure-hunt')).code).toBe(403);
        expect((await call('start',input(),regular,'treasure-hunt')).message).toMatch(/bank/);
    });
    it('freezes the paper across refresh, strips keys, and permits exactly one owner under concurrent starts',async()=>{
        const data=input(), otherSession={...input(),session:'f'.repeat(64)};
        const results=await Promise.all([call('start',data),call('start',otherSession)]);
        expect(results.map(r=>r.code).sort()).toEqual([200,409]);
        expect(await db.prepare('SELECT COUNT(*) n FROM official_attempts').first('n')).toBe(1);
        const winner=results.find(r=>r.code===200)!, owner=winner.attempt.id===data.id?data:otherSession;
        const resumed=await call('start',{...owner,language:'hi'});
        expect(resumed.questions).toEqual(winner.questions);expect(resumed.attempt.deadline).toBe(winner.attempt.deadline);
        const serialized=JSON.stringify(resumed);
        for(const field of ['answer_key','correctOptionIds','session_hash','bank_version','source_id','"order"']) expect(serialized).not.toContain(field);
    });
    it.each(['en','hi'])('grades the private shuffled %s paper exactly and retries one receipt',async language=>{
        const issued=await call('start',{...input(),language}), stored=await row();
        const assigned=unpackAssignment(stored.assignment), bank=banks.find(b=>b.version===stored.bank_version)!;
        const answers=assigned.questions.map(q=>displayedAnswer(bank.questions.find(b=>b.id===q.id)!.answer as Answer,q));
        const data=payload(issued.attempt,{answers});
        const results=await Promise.all([call('submit',data),call('submit',data)]);
        expect(results[0].attempt.receipt).toBe(results[1].attempt.receipt);
        expect(results[0].attempt.result).toBe('pending_publication');
        expect((await row()).score).toBe(34);
        expect(issued.questions.reduce((n:number,q:any)=>n+q.marks,0)).toBe(34);
        expect(await db.prepare('SELECT score,maximum FROM official_results').first()).toEqual({score:34,maximum:34});
        expect(await db.prepare('SELECT score FROM official_attempt_history').first('score')).toBe(34);
        expect(await db.prepare('SELECT COUNT(*) n FROM official_results').first('n')).toBe(1);
        clock+=1_000_000;
        expect((await call('submit',data)).attempt.receipt).toBe(results[0].attempt.receipt);
        expect((await call('start',input())).attempt.status).toBe('submitted');
    });
    it.each([['MCQ-S',1],['TF',1],['MCQ-M',2],['Match',3],['Arrange',4]] as const)('weighted %s gives exactly %i marks for one correct answer',async(type,points)=>{
        const issued=await call('start',input()),stored=await row();
        const assigned=unpackAssignment(stored.assignment),bank=banks.find(b=>b.version===stored.bank_version)!;
        const i=assigned.questions.findIndex(q=>q.type===type),q=assigned.questions[i];
        expect(issued.questions[i].marks).toBe(points);
        const answers=Array(20).fill(0);
        answers[i]=displayedAnswer(bank.questions.find(b=>b.id===q.id)!.answer as Answer,q);
        await db.prepare('UPDATE official_exams SET results_published=1').run();
        const result=await call('submit',payload(issued.attempt,{answers}));
        expect(result.attempt.result).toEqual({score:points,maximum:34});
        expect((await row()).answered).toBe(1);
    });
    it('weighted grading gives no partial marks for incomplete tiles and keeps old scales readable',async()=>{
        const issued=await call('start',input());
        const answers=issued.questions.map((q:any)=>q.tiles?[1,...Array(q.tiles.length-1).fill(0)]:0);
        await call('submit',payload(issued.attempt,{answers}));
        expect((await row()).score).toBe(0);
        await db.prepare('UPDATE official_results SET maximum=20').run();
        await db.prepare('UPDATE official_exams SET results_published=1').run();
        expect((await call('status')).attempt.result).toEqual({score:0,maximum:20});
    });
    it('saves at five minutes, rejects prior-question edits and stale saves, then retains incomplete attempts',async()=>{
        const issued=await call('start',input());
        const saved=payload(issued.attempt,{position:8,next_at:start+360000});
        expect((await call('save',payload(issued.attempt,{position:0}))).code).toBe(429);
        clock+=300000;
        expect((await call('save',saved)).code).toBe(200);
        expect((await call('save',saved)).code).toBe(409);
        const resumed=await call('start',input());expect(resumed.attempt.position).toBe(8);
        const altered=Array(20).fill(0);altered[0]=1;
        expect((await call('submit',payload(resumed.attempt,{answers:altered}))).code).toBe(400);
        clock=start+1260001;
        const expired=await call('status');expect(expired.attempt.status).toBe('incomplete');
        expect((await row()).saved_at).toBe(start+300000);expect((await row()).score).toBeNull();
        expect(await db.prepare('SELECT COUNT(*) n FROM official_results').first('n')).toBe(0);
    });
    it('final submission wins over a delayed recovery save',async()=>{
        const issued=await call('start',input());clock+=300000;
        const data=payload(issued.attempt,{position:8,next_at:start+360000});
        await Promise.all([call('save',data),call('submit',{...data,revision:2})]);
        expect((await row()).status).toBe('submitted');expect((await row()).revision).toBe(2);
        expect((await call('save',data)).attempt.status).toBe('submitted');
    });
    it('treats an empty tile response and its stored empty slots as the same skipped answer',async()=>{
        const issued=await call('start',input());clock+=300000;
        const saved=await call('save',payload(issued.attempt,{next_at:start+360000}));
        expect(saved.code).toBe(200);
        expect((await call('submit',payload(saved.attempt))).attempt.status).toBe('submitted');
    });
    it('checks start windows, authentication, changed session versions and delivery allowance',async()=>{
        clock=start-1;
        expect((await call('start',input())).code).toBe(403);
        clock++;
        const issued=await call('start',input());
        expect((await call('submit',payload(issued.attempt,{session_version:2}))).code).toBe(409);
        expect((await call('status',{},'')).code).toBe(401);
        expect(issued.attempt.delivery_ms).toBe(60000);
        await db.prepare('UPDATE official_attempts SET delivery_ms=5000').run(); // Older open tab
        clock=issued.attempt.deadline+60000;
        expect((await call('save',payload(issued.attempt))).code).toBe(410);
        expect((await call('status')).can_start_new).toBe(false);
        expect((await call('submit',payload(issued.attempt))).attempt.status).toBe('submitted');
    });
});


describe('submission allowances and retained history',()=>{
    it('defaults to one and deducts a submission exactly once, including concurrent retries',async()=>{
        expect((await call('status')).remaining_submissions).toBe(1);
        const issued=await call('start',input()), body=payload(issued.attempt);
        const submitted=await Promise.all([call('submit',body),call('submit',body)]);
        expect(submitted.every(r=>r.code===200)).toBe(true);
        expect((await call('status')).remaining_submissions).toBe(0);
        expect((await call('status')).can_start_new).toBe(false);
        expect(await db.prepare('SELECT COUNT(*) FROM official_attempt_history').first('COUNT(*)')).toBe(1);
    });
    it('allows ten submissions, keeps history and the latest successful result while a new exam is active',async()=>{
        await db.prepare("INSERT INTO official_allowances VALUES('main-quiz-r1','registration:1',10,0,0)").run();
        let previous:any=null;
        for(let n=0;n<10;n++) {
            const issued=await call('start',{...input(),...(previous?{previous_attempt_id:previous.id}:{})});
            expect(issued.code).toBe(200);expect(issued.attempt.attempt_no).toBe(n+1);
            if(previous) {
                expect(await db.prepare('SELECT attempt_id FROM official_results').first('attempt_id')).toBe(previous.id);
                expect((await call('submit',payload(previous))).code).toBe(409);
            }
            expect((await call('submit',payload(issued.attempt))).code).toBe(200);
            expect((await call('status')).remaining_submissions).toBe(9-n);
            previous=issued.attempt;
        }
        expect(await db.prepare('SELECT COUNT(*) n FROM official_attempt_history').first('n')).toBe(10);
        expect(await db.prepare('SELECT COUNT(*) n FROM official_results').first('n')).toBe(1);
        expect(await db.prepare('SELECT attempt_id FROM official_results').first('attempt_id')).toBe(previous.id);
        expect((await call('status')).can_start_new).toBe(false);
    });
    it('archives and restarts papers with no save, with a ten-recovery limit and an admin override',async()=>{
        const issued=await call('start',input());
        let paper=issued.attempt;
        for (let n=1;n<=10;n++) {
            clock=paper.deadline+60001;
            expect((await call('submit',payload(paper))).code).toBe(410);
            expect((await call('status')).recovery).toBe('restart');
            const next=await call('start',{...input(),previous_attempt_id:paper.id});
            expect(next.attempt).toMatchObject({attempt_no:n+1,status:'active',position:0,deadline:clock+1200000});
            expect((await call('submit',payload(paper))).code).toBe(409);
            paper=next.attempt;
        }
        clock=paper.deadline+60001;
        expect((await call('status')).remaining_submissions).toBe(1);
        expect((await call('status')).can_start_new).toBe(false);
        await db.prepare("UPDATE official_allowances SET reopen_incomplete=1 WHERE participant='registration:1'").run();
        expect((await call('status')).can_start_new).toBe(true);
        const next=await call('start',{...input(),previous_attempt_id:paper.id});
        expect(next.attempt.attempt_no).toBe(12);
        expect(next.attempt.id).not.toBe(issued.attempt.id);
        expect(await db.prepare('SELECT status FROM official_attempt_history WHERE id=?').bind(issued.attempt.id).first('status')).toBe('incomplete');
        expect((await call('status')).remaining_submissions).toBe(1);
    });
    it('recovers one saved paper with its own language, answers and remaining clocks across competing starts',async()=>{
        const issued=await call('start',{...input(),language:'hi'});
        const answers=issued.answers.slice();
        const first=issued.questions[0];
        answers[0]=first.tiles?[1,...Array(first.tiles.length-1).fill(0)]:1;
        clock=start+315000;
        expect((await call('save',payload(issued.attempt,{answers,position:7,next_at:start+345000}))).code).toBe(200);
        clock=issued.attempt.deadline+60001;
        expect((await call('status')).recovery).toBe('checkpoint');
        const restart={...input(),previous_attempt_id:issued.attempt.id};
        const next=await Promise.all([call('start',restart),call('start',{...restart,id:crypto.randomUUID()})]);
        expect(next.map(r=>r.code).sort()).toEqual([200,409]);
        const resumed=next.find(r=>r.code===200)!;
        expect(resumed.attempt).toMatchObject({attempt_no:2,position:7,language:'hi',deadline:clock+885000,next_at:clock+30000});
        expect(resumed.questions).toEqual(issued.questions);
        expect(resumed.answers).toEqual(answers);
        expect((await call('submit',payload(issued.attempt))).code).toBe(409);
        const submitted=await call('submit',payload(resumed.attempt,{answers}));
        expect(submitted.attempt.receipt).toBeTruthy();
        expect((await call('status')).can_start_new).toBe(false);
        expect((await call('status')).recovery).toBeNull();
    });
    it('blocks expired recovery when the allowance is zero or the exam window is closed',async()=>{
        const {attempt}=await call('start',input());
        clock=attempt.deadline+60001;
        await db.prepare('UPDATE official_allowances SET remaining_submissions=0').run();
        expect((await call('status')).can_start_new).toBe(false);
        await db.prepare('UPDATE official_allowances SET remaining_submissions=1').run();
        await db.prepare('UPDATE official_exams SET enabled=0').run();
        expect((await call('status')).can_start_new).toBe(false);
        expect((await call('start',{...input(),previous_attempt_id:attempt.id})).code).toBe(403);
    });
});

const organizer={admin_id:1,name:'Organizer'};
async function action(action:string,data:object={},participant:string|undefined='registration:1',round='main-quiz-r1') {
    const input={action,round,data,...(participant?{participant}:{})};
    const preview=await competitionAction(appEnv,input,organizer,false);
    const commit={...input,preview_hash:preview.preview_hash,revision:preview.revision,confirm:true,request_id:crypto.randomUUID(),reason:'Local verification'};
    return {preview,commit,save:()=>competitionAction(appEnv,commit,organizer,true)};
}
describe('Competition Management',()=>{
    it('applies dashboard start/end overrides immediately and preserves active timers',async()=>{
        const settings={opens_at:start+60000,closes_at:start+3600000,duration_minutes:20,question_seconds:60,enabled:true};
        const change=await action('exam-settings',settings);
        expect(await db.prepare('SELECT * FROM official_exam_settings').first()).toBeNull();
        await change.save();
        const status=await call('status');
        expect(status.exam.opens_at).toBe(settings.opens_at);
        expect(status.exam.closes_at).toBe(settings.closes_at);
        expect(status.can_start_new).toBe(false);
        expect((await call('start',input())).code).toBe(403);
        clock=settings.opens_at;
        const issued=await call('start',input());
        expect(issued.code).toBe(200);
        const revised={...settings,closes_at:start+7200000,enabled:false};
        await(await action('exam-settings',revised)).save();
        const paused=await call('status');
        expect(paused.exam.closes_at).toBe(revised.closes_at);
        expect(paused.attempt.deadline).toBe(issued.attempt.deadline);
        expect((await call('start',input(),student)).code).toBe(403);
        await(await action('exam-settings',{...revised,enabled:true})).save();
        clock=revised.closes_at;
        expect((await call('status',{},student)).can_start_new).toBe(false);
        expect((await call('start',input(),student)).code).toBe(403);
        await expect(action('exam-settings',{...settings,closes_at:settings.opens_at})).rejects.toThrow('Closing must follow opening');
        expect(await db.prepare('SELECT COUNT(*) n FROM competition_audit WHERE action=?').bind('exam-settings').first('n')).toBe(3);
    });
    it('requires Super Admin on direct read and write URLs',async()=>{
        const token='z'.repeat(43),hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('base64url');
        await env.gitanushilanam_db.prepare("INSERT INTO admin_accesslist VALUES(1,'admin@example.test','Admin','admin',1)").run();
        await env.gitanushilanam_db.prepare('INSERT INTO admin_sessions(admin_id,session_hash,expires_at) VALUES(1,?,?)').bind(hash,Math.floor(start/1000)+3600).run();
        const request=(path:string,body?:object,auth=token)=>worker.fetch(new Request('https://example.test/admin/api/competitions/'+path,{method:body?'POST':'GET',headers:{Origin:'http://127.0.0.1:5500',Authorization:'Bearer '+auth,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),appEnv);
        expect((await request('session',undefined,'missing')).status).toBe(401);
        expect((await request('session')).status).toBe(403);
        expect((await request('apply',{})).status).toBe(403);
        await env.gitanushilanam_db.prepare("UPDATE admin_accesslist SET role='super_admin'").run();
        expect((await request('session')).status).toBe(200);
        const input={action:'allowance',round:'main-quiz-r1',participant:'registration:1',data:{remaining_submissions:10,reopen_incomplete:false}};
        const preview=await(await request('preview',input)).json<any>();
        const apply=await request('apply',{...input,preview_hash:preview.preview_hash,revision:preview.revision,confirm:true,reason:'Authorized router test',request_id:crypto.randomUUID()});
        expect(apply.status).toBe(200);

    });
    it('previews without writes, rejects stale changes, and safely retries allowance updates',async()=>{
        const change=await action('allowance',{remaining_submissions:10,reopen_incomplete:false});
        expect(await db.prepare('SELECT * FROM official_allowances').first()).toBeNull();
        await change.save();await change.save();
        expect(await db.prepare('SELECT remaining_submissions FROM official_allowances').first('remaining_submissions')).toBe(10);
        expect(await db.prepare('SELECT COUNT(*) n FROM competition_audit').first('n')).toBe(1);
        const old=await action('allowance',{remaining_submissions:4,reopen_incomplete:false});
        await(await action('allowance',{remaining_submissions:3,reopen_incomplete:false})).save();
        await expect(old.save()).rejects.toThrow('stale');
    });
    it('keeps Shloka and Reel links separate, preserves zero scores and flags video replacements',async()=>{
        await env.gitanushilanam_db.prepare('UPDATE registrations SET shloka_recitation=1,animated_bg_video=1 WHERE id=1').run();
        for(const competition of ['shloka_recitation','animated_bg_video'])await env.gitanushilanam_db.prepare('INSERT INTO competition_submissions VALUES(1,?,?,1,?)').bind(competition,'https://youtu.be/'+competition,'2026-12-18').run();
        const shloka=await getRound(appEnv,'shloka-r1'),reel=await getRound(appEnv,'reel-final');
        const s=await participantPage(appEnv,shloka,new URLSearchParams('submission=submitted'));
        const r=await participantPage(appEnv,reel,new URLSearchParams('submission=submitted'));
        expect(s.people[0].video.link).toContain('shloka_recitation');expect(r.people[0].video.link).toContain('animated_bg_video');
        await(await action('score',{attended:true,score:0,maximum:20},'registration:1','shloka-r1')).save();
        let population=await selectionPopulation(appEnv,shloka,'junior');expect(population[0].score).toBe(0);expect(population[0].needs_review).toBe(false);
        await env.gitanushilanam_db.prepare("UPDATE competition_submissions SET revision=2,link='https://youtu.be/replaced' WHERE competition='shloka_recitation'").run();
        population=await selectionPopulation(appEnv,shloka,'junior');expect(population[0].needs_review).toBe(true);
        await expect(action('cutoff-draft',{category:'junior',threshold:0,maximum:20},undefined,'shloka-r1')).rejects.toThrow('video changed');
        expect((await participantPage(appEnv,reel,new URLSearchParams('submission=removed'))).people).toHaveLength(0);
    });
    it('merges marks and approvals once, freezes publication, and checks preceding-round qualification',async()=>{
        await(await action('score',{attended:true,score:10,maximum:20})).save();
        await(await action('decision',{kind:'manual',approved:true})).save();
        await(await action('cutoff-draft',{category:'junior',threshold:10,maximum:20},undefined)).save();
        await(await action('cutoff-confirm',{category:'junior'},undefined)).save();
        await(await action('cutoff-publish',{category:'junior'},undefined)).save();
        const pub=await db.prepare('SELECT * FROM competition_publications').first<any>();
        expect(JSON.parse(pub.selection)).toHaveLength(1);expect(JSON.parse(pub.selection)[0].reasons).toEqual(['marks','manual']);
        await db.prepare("UPDATE competition_rounds SET instructions='Private joining link' WHERE id='main-quiz-r1'").run();
        const request=new Request('https://example.test/api/exams/profile',{method:'POST',headers:{Origin:'http://127.0.0.1:5500',Authorization:'Bearer '+regular}});
        const profile=await (await worker.fetch(request,appEnv)).json<any>();expect(profile.announcements[0].qualified).toBe(1);expect(profile.announcements[0].instructions).toBe('Private joining link');
        await env.gitanushilanam_db.prepare('UPDATE registrations SET bhagavad_gita_quiz=1 WHERE id=2').run();
        const otherProfile=await(await worker.fetch(new Request('https://example.test/api/exams/profile',{method:'POST',headers:{Origin:'http://127.0.0.1:5500',Authorization:'Bearer '+other}}),appEnv)).json<any>();
        expect(otherProfile.announcements[0].qualified).toBe(0);expect(otherProfile.announcements[0].instructions).toBe('');
        await env.gitanushilanam_db.prepare('UPDATE registrations SET bhagavad_gita_quiz=0 WHERE id=2').run();
        await(await action('score',{attended:true,score:15,maximum:20},'registration:1','quiz-r2')).save();
        expect(await db.prepare('SELECT selection FROM competition_publications').first('selection')).toBe(pub.selection);
        await expect(action('score',{attended:true,score:15,maximum:20},'school:1000100001','quiz-r2')).rejects.toThrow('qualification');
    });
    it('keeps test results out of selection and rejects their manual qualification',async()=>{
        await db.prepare("INSERT INTO official_test_participants VALUES('registration:1','Test')").run();
        await expect(action('decision',{kind:'manual',approved:true})).rejects.toThrow('cannot qualify');
        expect(await selectionPopulation(appEnv,await getRound(appEnv,'main-quiz-r1'),'junior')).toHaveLength(0);
        expect((await participantPage(appEnv,await getRound(appEnv,'main-quiz-r1'),new URLSearchParams())).people.some(p=>p.participant==='registration:1')).toBe(false);
    });
    it('extends the authoritative timer and transfers an active paper without redrawing',async()=>{
        const begun=await call('start',input());const before=await row();
        await(await action('timer',{extra_minutes:5})).save();expect((await row()).deadline).toBe(before.deadline+300000);
        await(await action('transfer',{})).save();
        const resumed=await call('start',{id:before.id,session:'f'.repeat(64),language:'en'});expect(resumed.code).toBe(200);
        expect(resumed.attempt.id).toBe(begun.attempt.id);expect(resumed.questions).toEqual(begun.questions);
        const stale=await call('submit',payload(begun.attempt));expect(stale.code).toBe(409);
    });
    it('serves summaries, first-start trends and private paper previews without consuming allowances',async()=>{
        const read=async(path:string)=>{
            const response=await handleCompetitionAdmin(new Request('https://example.test/admin/api/competitions/'+path,{headers:{Origin:'http://127.0.0.1:5500'}}),appEnv,async()=>organizer,true);
            expect(response.status).toBe(200);return response.json<any>();
        };
        expect((await read('summary?round=main-quiz-r1')).registered).toBe(3);
        expect((await read('paper?round=main-quiz-r1&group=junior&language=hi')).questions).toHaveLength(20);
        expect(await db.prepare('SELECT COUNT(*) n FROM official_attempts').first('n')).toBe(0);
        const begun=await call('start',input());await call('submit',payload(begun.attempt));
        const daily=await read('daily?round=main-quiz-r1');expect(daily.items[0].starts).toBe(1);expect(daily.items[0].submissions).toBe(1);
    });
});
