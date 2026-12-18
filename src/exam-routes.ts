import { Env, ValidationError, isAllowedOrigin, jsonResponse } from './registration-support';
import { submissionParticipant } from './participant-submission-auth';
import { readSubmissionJson, requestId, submissionHash } from './submission-support';
import { Answer, Assignment, Attempt, Content, Exam, Language, Meta, Question, SAVE_MS, isTiles } from './exam-model';
import { selectQuestions, randomSource, shuffle } from './exam-selection';
import { examAllowance, permitsNewAttempt } from './exam-allowances';
import { effectiveExam, deliveryMs } from './exam-config';
import { marksFor, maximumFor } from './exam-scoring';
import { decodeResponses, encodeResponses, packAssignment, stableAnswer, unpackAssignment } from './exam-codec';

class ExamError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (status: number, message: string): never => { throw new ExamError(status,message); };
const findAttempt = (db: D1Database, exam: string, participant: string) =>
    db.prepare(`SELECT a.*,CASE WHEN a.status='submitted' THEN
        (SELECT maximum FROM official_results WHERE attempt_id=a.id) END AS maximum
        FROM official_attempts a WHERE a.exam=? AND a.participant=?`).bind(exam,participant).first<Attempt>();
function snapshot(a: Attempt, exam: Exam) {
    return { id:a.id, attempt_no:a.attempt_no, session_version:a.session_version, revision:a.revision,
        language:a.language, category:a.category, started_at:a.started_at, deadline:a.deadline,
        delivery_ms:deliveryMs(a.exam,a.delivery_ms),
        position:a.position, next_at:a.next_at, saved_at:a.saved_at, status:a.status,
        submitted_at:a.submitted_at, receipt:a.receipt,
        result:a.status==='submitted' ? exam.results_published ? {score:a.score,maximum:a.maximum??20} : 'pending_publication' : null };
}
export async function content(db: D1Database, bank: string, assignment: Assignment, language: Language,exam:string): Promise<Question[]> {
    const ids=assignment.questions.map(q=>q.id);
    const rows=await db.prepare(`SELECT id,content FROM official_questions WHERE bank_version=? AND id IN (${ids.map(()=>'?').join(',')})`)
        .bind(bank,...ids).all<{id:number;content:string}>();
    const map=new Map(rows.results.map(q=>[q.id,JSON.parse(q.content) as Content]));
    return assignment.questions.map(q=>{
        const source=map.get(q.id)?.[language];
        if (!source) throw new Error('Assigned question is missing.');
        // Explicit presentation allowlist. Stable IDs, shuffle maps and keys stay private.
        const marks=marksFor(exam,q.type);
        if (isTiles(q)) return {text:source.text, kind:source.kind, marks,
            tiles:q.order.map(id=>source.tiles![id-1]), ...(source.terms ? {terms:source.terms} : {})};
        return {text:source.text, multiple:q.type==='MCQ-M', marks, options:q.order.map(id=>source.options![id-1])};
    });
}
async function credential(data: Record<string,unknown>): Promise<string> {
    if (typeof data.session!=='string' || !/^[a-f0-9]{64}$/.test(data.session)) fail(400,'Please return to the exam instructions in the original tab.');
    return submissionHash(data.session as string);
}
function checkOwner(a: Attempt, hash: string, data?: Record<string,unknown>) {
    if (a.session_hash!==hash) fail(409,'This exam is already open in another tab or device. Return to the original tab. Contact the organizers if that tab is lost.');
    if (data && (data.id!==a.id || data.session_version!==a.session_version || data.attempt_no!==a.attempt_no)) fail(409,'This exam session is no longer current. Return to the instructions.');
}
const blank = (a: Answer) => Array.isArray(a) ? !a.some(Boolean) : a===0;

export async function handleOfficialExams(request: Request, env: Env, localPreview = false): Promise<Response> {
    const reply=(data: object,status=200)=>jsonResponse(request,{success:status<400,server_time:Date.now(),...data},status);
    try {
        if (!isAllowedOrigin(request)) return reply({message:'This origin is not allowed.'},403);
        if (request.method!=='POST') return reply({message:'Use POST.'},405);
        const participant=await submissionParticipant(request,env);
        if (!participant) return reply({message:'Please log in again to continue.'},401);
        const school=participant.registration_type==='school';
        const owner=school ? 'school:'+participant.registration_no : 'registration:'+participant.id;
        const eligible=(exam: Exam)=>school ? exam.competition==='bhagavad_gita_quiz'
            : participant[exam.competition]===1 && (exam.competition==='bhagavad_gita_quiz' || participant.registration_type==='individual');
        const path=new URL(request.url).pathname;
        if (path==='/api/exams/profile') {
            const exams=await env.QUIZ_DB.prepare('SELECT * FROM official_exams ORDER BY id').all<Exam>();
            const announcements=await env.QUIZ_DB.prepare(`SELECT r.title,CASE WHEN m.participant IS NOT NULL THEN r.instructions ELSE '' END instructions,r.competition,p.round,p.published_at,
                m.participant IS NOT NULL qualified FROM competition_publications p JOIN competition_rounds r ON r.id=p.round
                LEFT JOIN competition_publication_members m ON m.publication=p.id AND m.participant=?
                WHERE r.published=1 AND p.category=? AND p.id=(SELECT id FROM competition_publications newer
                WHERE newer.round=p.round AND newer.category=p.category ORDER BY published_at DESC,id DESC LIMIT 1)`)
                .bind(owner,participant.participant_group||'').all();
            return reply({announcements:announcements.results.filter((r:any)=>school?r.competition==='bhagavad_gita_quiz':participant[r.competition as keyof typeof participant]===1),participant:{reference:owner,name:participant.name,category:participant.participant_group},
                exams:exams.results.filter(eligible).map(e=>({id:e.id,title:e.title,competition:e.competition}))});
        }
        const match=path.match(/^\/api\/exams\/([a-z0-9-]{1,60})\/(status|start|save|submit)$/);
        if (!match) return reply({message:'Exam endpoint not found.'},404);
        const [,id,action]=match, db=env.QUIZ_DB;
        const storedExam=await db.prepare('SELECT * FROM official_exams WHERE id=?').bind(id).first<Exam>();
        if (!storedExam) return reply({message:'This examination is not configured yet.'},404);
        // Only the trusted local dev entry point uses the stored preview window.
        const exam=await effectiveExam(env,storedExam,localPreview);
        if (!eligible(exam)) return reply({message:'Your registration does not include this competition.'},403);
        const data=await readSubmissionJson(request), now=Date.now();
        let attempt=await findAttempt(db,id,owner);
        const delivery=attempt ? deliveryMs(id,attempt.delivery_ms) : exam.delivery_ms;
        if (attempt?.status==='active' && now>attempt.deadline+delivery) {
            await db.prepare("UPDATE official_attempts SET status='incomplete' WHERE id=? AND status='active' AND deadline+?<?")
                .bind(attempt.id,delivery,now).run();
            attempt=await findAttempt(db,id,owner);
        }
        const bank=await db.prepare('SELECT bank_version FROM official_exam_banks WHERE exam=? AND category=?')
            .bind(id,participant.participant_group||'').first<{bank_version:string}>();
        const allowance=await examAllowance(db,id,owner);
        const canStart=await permitsNewAttempt(db,attempt,allowance);
        const checkpoint=attempt?.status==='incomplete' && attempt.saved_at!==null && id==='main-quiz-r1';
        const unavailable=participant.participant_group==='sub_junior' ? 'The Sub Junior exam has been postponed.'
            : !bank ? 'The question bank for this examination and category is not available yet.'
            : !exam.enabled ? 'This examination is not open yet.'
            : now<exam.opens_at ? 'This examination has not opened yet.'
            : now>=exam.closes_at ? 'The examination start window has closed.' : allowance.remaining_submissions<1 ? 'No submissions remaining. Contact the organizer if another attempt is needed.'
            : attempt?.status==='incomplete' && !canStart ? 'This incomplete exam needs organizer approval before another start.' : null;
        if (action==='status') return reply({exam:{id,title:exam.title,opens_at:exam.opens_at,closes_at:exam.closes_at,
            duration_ms:exam.duration_ms,step_ms:exam.step_ms,save_ms:SAVE_MS,delivery_ms:exam.delivery_ms,local_preview:localPreview},
            recovery:attempt?.status==='incomplete' && canStart && !unavailable ? (checkpoint?'checkpoint':'restart') : null,
            attempt:attempt?snapshot(attempt,exam):null,remaining_submissions:allowance.remaining_submissions,can_start_new:canStart && !unavailable,unavailable:attempt?.status==='active'?null:unavailable});
        const hash=await credential(data);
        if (action==='start') {
            if (!attempt || canStart && data.id!==attempt.id) {
                if (unavailable || !bank) fail(403,unavailable||'Question bank unavailable.');
                if (data.language!=='en' && data.language!=='hi') fail(400,'Choose English or Hindi.');
                if (attempt && data.previous_attempt_id!==attempt.id) fail(409,'The exam changed. Reopen the instructions before starting again.');
                const attemptId=requestId(data.id);
                const initial=db.prepare('INSERT OR IGNORE INTO official_allowances(exam,participant) VALUES(?,?)').bind(id,owner);
                let replace:D1PreparedStatement;
                if (checkpoint && attempt && attempt.saved_at!==null) {
                    // Retain the exact paper and responses. Pause both clocks at the
                    // last confirmed save, including on a second interruption.
                    const started=Date.now();
                    const paused=Math.max(attempt.started_at,attempt.saved_at);
                    const deadline=Math.min(exam.closes_at,started+attempt.deadline-paused);
                    if (deadline<=started) fail(403,'The examination window has closed.');
                    const stepLeft=Math.min(attempt.step_ms,Math.max(0,attempt.next_at-paused));
                    const nextAt=Math.min(deadline,started+stepLeft);
                    replace=db.prepare(`UPDATE official_attempts SET id=?,attempt_no=attempt_no+1,
                        session_hash=?,session_version=session_version+1,started_at=?,deadline=?,next_at=?,
                        delivery_ms=?,status='active'
                        WHERE id=? AND status='incomplete' AND saved_at=? AND EXISTS(
                            SELECT 1 FROM official_allowances WHERE exam=? AND participant=? AND remaining_submissions>0 AND version=?)`)
                        .bind(attemptId,hash,started,deadline,nextAt,exam.delivery_ms,attempt.id,attempt.saved_at,id,owner,allowance.version);
                } else {
                    const rows=await db.prepare('SELECT id,source_id,type,difficulty,lesson,case_study,parent_id FROM official_questions WHERE bank_version=?')
                        .bind(bank!.bank_version).all<Meta>();
                    const random=randomSource(), selected=selectQuestions(rows.results,participant.participant_group!,random);
                    const ids=selected.map(q=>q.id);
                    const contents=await db.prepare(`SELECT id,content FROM official_questions WHERE bank_version=? AND id IN (${ids.map(()=>'?').join(',')})`)
                        .bind(bank!.bank_version,...ids).all<{id:number;content:string}>();
                    const sizes=new Map(contents.results.map(row=>{
                        const q=(JSON.parse(row.content) as Content).en; return [row.id,(q.tiles||q.options)!.length];
                    }));
                    const assigned: Assignment={version:1,questions:selected.map(q=>{
                        const size=sizes.get(q.id)!;
                        return {id:q.id,type:q.type,size,order:shuffle(Array.from({length:size},(_,i)=>i+1),random)};
                    })};
                    const started=Date.now(), deadline=Math.min(started+exam.duration_ms,exam.closes_at);
                    if (started>=exam.closes_at) fail(403,'The examination start window has closed.');
                    const values=[attemptId,id,owner,participant.participant_group,data.language,bank!.bank_version,hash,
                        started,deadline,exam.step_ms,exam.delivery_ms,packAssignment(assigned),encodeResponses(assigned,Array(20).fill(0)),Math.min(deadline,started+exam.step_ms)];
                    const insert=db.prepare(`INSERT INTO official_attempts
                        (id,exam,participant,category,language,bank_version,session_hash,started_at,deadline,step_ms,delivery_ms,assignment,responses,next_at)
                        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM official_allowances WHERE exam=? AND participant=? AND remaining_submissions>0)
                        ON CONFLICT(exam,participant) DO NOTHING`).bind(...values,id,owner);
                    replace=attempt ? db.prepare(`UPDATE official_attempts SET id=?,attempt_no=attempt_no+1,
                        category=?,language=?,bank_version=?,session_hash=?,session_version=session_version+1,revision=0,
                        started_at=?,deadline=?,step_ms=?,delivery_ms=?,assignment=?,responses=?,position=0,next_at=?,saved_at=NULL,
                        status='active',submitted_at=NULL,receipt=NULL,score=NULL,answered=NULL
                        WHERE id=? AND status IN ('submitted','incomplete') AND EXISTS(SELECT 1 FROM official_allowances
                        WHERE exam=? AND participant=? AND remaining_submissions>0 AND version=?)`)
                        .bind(attemptId,participant.participant_group,data.language,bank!.bank_version,hash,started,deadline,
                            exam.step_ms,exam.delivery_ms,packAssignment(assigned),encodeResponses(assigned,Array(20).fill(0)),
                            Math.min(deadline,started+exam.step_ms),attempt.id,id,owner,allowance.version) : insert;
                }
                await db.batch([initial,replace,db.prepare(`UPDATE official_allowances SET reopen_incomplete=0
                    WHERE exam=? AND participant=? AND reopen_incomplete=1 AND EXISTS(SELECT 1 FROM official_attempts WHERE id=? AND status='active')`).bind(id,owner,attemptId)]);
                attempt=await findAttempt(db,id,owner);
            }
            if (!attempt) throw new Error('Attempt creation failed.');
            if (attempt.status!=='active') return reply({attempt:snapshot(attempt,exam)});
            if (attempt.id!==data.id && data.previous_attempt_id) fail(409,'Another exam has already started. Resume it in its original tab.');
            if(attempt.session_hash==='') {
                await db.prepare("UPDATE official_attempts SET session_hash=? WHERE id=? AND session_hash='' AND status='active'").bind(hash,attempt.id).run();
                attempt=(await findAttempt(db,id,owner))!;
            }
            checkOwner(attempt,hash);
            const assigned=unpackAssignment(attempt.assignment);
            return reply({attempt:snapshot(attempt,exam),step_ms:attempt.step_ms,save_ms:SAVE_MS,
                questions:await content(db,attempt.bank_version,assigned,attempt.language,id),answers:decodeResponses(assigned,attempt.responses)});
        }
        if (!attempt) fail(404,'Start the examination from its instructions first.');
        const current=attempt!;
        if (data.id!==current.id) fail(409,'This request belongs to an earlier exam. It cannot change the current attempt.');
        if (current.status==='submitted') return reply({attempt:snapshot(current,exam)});
        checkOwner(current,hash,data);
        if (current.status==='incomplete') return reply({attempt:snapshot(current,exam),message:'The delivery window ended. Check the exam instructions for recovery options.'},410);
        if (!Number.isSafeInteger(data.revision) || (data.revision as number)<1) fail(400,'Invalid save revision.');
        if ((data.revision as number)<=current.revision) return reply({attempt:snapshot(current,exam),message:'A newer save is already recorded.'},409);
        const assigned=unpackAssignment(current.assignment);
        const responseBlob=encodeResponses(assigned,data.answers), answers=data.answers as Answer[];
        const position=data.position as number, nextAt=data.next_at as number;
        if (!Number.isInteger(position) || position<current.position || position>=20 || !Number.isSafeInteger(nextAt) ||
            nextAt>current.deadline || nextAt>now+current.step_ms+1000 || nextAt<current.next_at ||
            nextAt>current.next_at+(position-current.position)*current.step_ms) fail(400,'Invalid question progress.');
        const previous=decodeResponses(assigned,current.responses);
        if (answers.some((a,i)=>i<current.position && !(blank(a) && blank(previous[i])) && JSON.stringify(a)!==JSON.stringify(previous[i]) || i>position && !blank(a))) fail(400,'Earlier or future questions cannot be changed.');
        const revision=data.revision as number;
        if (action==='save') {
            if (now>=current.deadline) fail(410,'The exam time has ended. Submit your answers.');
            const slot=Math.floor((now-current.started_at)/SAVE_MS);
            const savedSlot=current.saved_at===null ? 0 : Math.floor((current.saved_at-current.started_at)/SAVE_MS);
            if (slot<1 || slot<=savedSlot) fail(429,'The next recovery save is not due yet.');
            await db.prepare(`UPDATE official_attempts SET responses=?,position=?,next_at=?,revision=?,saved_at=?
                WHERE id=? AND status='active' AND session_version=? AND revision<? AND deadline>?
                AND (saved_at IS NULL OR saved_at<?)`)
                .bind(responseBlob,position,nextAt,revision,now,current.id,current.session_version,revision,Date.now(),current.started_at+slot*SAVE_MS).run();
        } else {
            if (allowance.remaining_submissions<1) fail(403,'No submissions remaining. Contact the organizer.');
            const ids=assigned.questions.map(q=>q.id);
            const keys=await db.prepare(`SELECT question_id,answer FROM official_answer_keys WHERE bank_version=? AND question_id IN (${ids.map(()=>'?').join(',')})`)
                .bind(current.bank_version,...ids).all<{question_id:number;answer:string}>();
            if (keys.results.length!==20) throw new Error('Pinned grading key is incomplete.');
            const map=new Map(keys.results.map(k=>[k.question_id,JSON.parse(k.answer)]));
            let score=0, answered=0;
            answers.forEach((a,i)=>{
                if (blank(a)) return;
                answered++;
                const q=assigned.questions[i];
                if (JSON.stringify(stableAnswer(a,q))===JSON.stringify(map.get(q.id))) score+=marksFor(id,q.type);
            });
            const committedAt=Date.now();
            if (committedAt>current.deadline+delivery) fail(410,'The delivery window ended. Check the exam instructions for recovery options.');
            const finish=db.prepare(`UPDATE official_attempts SET responses=?,position=?,next_at=?,revision=?,saved_at=?,
                status='submitted',submitted_at=?,receipt=?,score=?,answered=?
                WHERE id=? AND status='active' AND session_version=? AND revision<? AND deadline+?>=?
                AND EXISTS(SELECT 1 FROM official_allowances WHERE exam=official_attempts.exam AND participant=official_attempts.participant AND remaining_submissions>0)`)
                .bind(responseBlob,position,nextAt,revision,committedAt,committedAt,crypto.randomUUID(),score,answered,
                    current.id,current.session_version,revision,delivery,committedAt);
            // The existing result trigger writes a 20-point default. Update only
            // this new result in the same transaction. Older records keep their scale.
            if (id==='main-quiz-r1') await db.batch([finish,db.prepare(`UPDATE official_results SET maximum=?
                WHERE attempt_id=? AND exam=? AND changes()=1`).bind(maximumFor(id),current.id,id)]);
            else await finish.run();
        }
        const saved=await findAttempt(db,id,owner);
        if (!saved) throw new Error('Attempt missing.');
        if (saved.status!=='submitted' && (action==='submit' || saved.revision!==revision)) return reply({attempt:snapshot(saved,exam),message:'Your session changed. Reload the exam instructions.'},409);
        return reply({attempt:snapshot(saved,exam)});
    } catch (error) {
        if (error instanceof ExamError) return reply({message:error.message},error.status);
        if (error instanceof ValidationError) return reply({message:error.message},400);
        console.error('Official exam request failed',error);
        return reply({message:'The examination service is temporarily unavailable. Retry in this tab; your existing attempt will be preserved.'},503);
    }
}
