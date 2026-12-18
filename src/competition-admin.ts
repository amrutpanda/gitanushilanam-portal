import {Env,ValidationError,isAllowedOrigin,jsonResponse} from './registration-support';
import {readSubmissionJson} from './submission-support';
import {CompetitionAdmin,Round,category,getRound,participantPage,person,selectionPopulation,testReferences} from './competition-data';
import {competitionAction} from './competition-actions';
import {effectiveExam,MAIN_DELIVERY_MS} from './exam-config';
import {Exam,Meta,Content,Assignment} from './exam-model';
import {selectQuestions,randomSource,shuffle} from './exam-selection';
import {content} from './exam-routes';
import {decodeResponses,unpackAssignment,stableAnswer} from './exam-codec';

type Authorize=(request:Request,env:Env)=>Promise<CompetitionAdmin|Response>;
const prefix='/admin/api/competitions';
async function summary(env:Env,r:Round,group:string,local:boolean) {
    const tests=await testReferences(env),excluded=[...tests].filter(p=>p.startsWith('registration:')).map(p=>p.slice(13));
    const filter=group?' AND participant_group=?':'';
    const normal=await env.gitanushilanam_db.prepare(`SELECT COUNT(*) n FROM registrations WHERE ${r.competition}=1 ${filter} ${excluded.length?`AND id NOT IN (${excluded.map(()=>'?').join(',')})`:''}`)
        .bind(...(group?[group]:[]),...excluded).first<number>('n');
    const school=r.competition==='bhagavad_gita_quiz'?await env.SCHOOL_STUDENTS_DB.prepare(`SELECT COUNT(*) n FROM school_roster WHERE login_issued=1 ${filter}`).bind(...(group?[group]:[])).first<number>('n'):0;
    const scoped=group?' AND category=?':'';
    const args=[r.id,...(group?[group]:[])];
    const now=Date.now(), delivery=r.id==='main-quiz-r1'?String(MAIN_DELIVERY_MS):'delivery_ms';
    const reads=await env.QUIZ_DB.batch([
        env.QUIZ_DB.prepare(`SELECT COUNT(*) started,SUM(status='submitted') submitted,SUM(status='active' AND deadline+${delivery}>=?) active,
            SUM(status='incomplete' OR (status='active' AND deadline+${delivery}<?)) incomplete FROM official_attempts a
            WHERE exam=? ${scoped} AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=a.participant)`).bind(now,now,...args),
        env.QUIZ_DB.prepare(`SELECT COUNT(*) evaluated,SUM(attended) attended,COUNT(score) graded FROM competition_scores s WHERE round=? ${scoped} AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=s.participant)`).bind(...args),
        env.QUIZ_DB.prepare('SELECT * FROM official_exams WHERE id=?').bind(r.id),
        env.QUIZ_DB.prepare(`SELECT COUNT(*) n FROM competition_scores s JOIN official_attempts a ON a.exam=s.round AND a.participant=s.participant WHERE s.round=? ${group?'AND s.category=?':''}`).bind(...args)
    ]);
    const exam=reads[2].results[0] as Exam|undefined;
    const videos=['shloka_recitation','animated_bg_video'].includes(r.competition)?await env.gitanushilanam_db.prepare(`SELECT COUNT(*) submitted FROM competition_submissions s JOIN registrations r ON r.id=s.registration_id WHERE s.competition=? AND s.link IS NOT NULL AND r.${r.competition}=1 ${group?'AND r.participant_group=?':''}`).bind(r.competition,...(group?[group]:[])).first():null;
    return {registered:Number(normal||0)+Number(school||0),registered_individual:normal||0,registered_school:school||0,
        video:videos,
        ...(reads[0].results[0]||{}),evaluation:reads[1].results[0],overlapping_attendance:(reads[3].results[0] as any)?.n||0,
        exam:exam?await effectiveExam(env,exam,local):null,test_accounts:tests.size,offline_roster_complete:false};
}
async function paper(env:Env,r:Round,group:string,language:string) {
    if(r.mode!=='online'||!['en','hi'].includes(language))throw new ValidationError('Choose an online exam, group and language.');
    const bank=await env.QUIZ_DB.prepare('SELECT bank_version FROM official_exam_banks WHERE exam=? AND category=?').bind(r.id,group).first<{bank_version:string}>();
    if(!bank)throw new ValidationError('No question bank for this category. Sub Junior and Treasure Hunt remain unavailable.');
    const meta=await env.QUIZ_DB.prepare('SELECT id,source_id,type,difficulty,lesson,case_study,parent_id,content FROM official_questions WHERE bank_version=?').bind(bank.bank_version).all<Meta&{content:string}>();
    const random=randomSource(),chosen=selectQuestions(meta.results,group,random);
    const assignment:Assignment={version:1,questions:chosen.map(q=>{const c=(JSON.parse((q as Meta&{content:string}).content) as Content).en;const size=(c.tiles||c.options)!.length;return {id:q.id,type:q.type,size,order:shuffle(Array.from({length:size},(_,i)=>i+1),random)};})};
    return {questions:await content(env.QUIZ_DB,bank.bank_version,assignment,language as 'en'|'hi',r.id),bank_version:bank.bank_version};
}
async function questionAnalysis(env:Env,r:Round,group:string,offset:number) {
    const rows=await env.QUIZ_DB.prepare(`SELECT h.* FROM official_results r JOIN official_attempt_history h ON h.id=r.attempt_id
        WHERE r.exam=? AND r.category=? AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=r.participant)
        ORDER BY r.participant LIMIT 21 OFFSET ?`).bind(r.id,group,offset).all<any>();
    const records=rows.results.slice(0,20),stats=new Map<string,any>();
    for(const bank of [...new Set(records.map(r=>r.bank_version))]) {
        const keys=(await env.QUIZ_DB.prepare('SELECT question_id,answer FROM official_answer_keys WHERE bank_version=?').bind(bank).all<any>()).results;
        const lookup=new Map(keys.map(k=>[k.question_id,JSON.parse(k.answer)]));
        for(const h of records.filter(r=>r.bank_version===bank)) {
            const assigned=unpackAssignment(h.assignment),answers=decodeResponses(assigned,h.responses);
            assigned.questions.forEach((q,i)=>{
                const key=bank+':'+q.id,entry=stats.get(key)||{bank_version:bank,question_id:q.id,assigned:0,correct:0,incorrect:0,unanswered:0};entry.assigned++;
                const a=answers[i],blank=Array.isArray(a)?!a.some(Boolean):!a;
                if(blank)entry.unanswered++;else if(JSON.stringify(stableAnswer(a,q))===JSON.stringify(lookup.get(q.id)))entry.correct++;else entry.incorrect++;
                stats.set(key,entry);
            });
        }
    }
    return {items:[...stats.values()],more:rows.results.length>20,offset};
}
export async function handleCompetitionAdmin(request:Request,env:Env,authorize:Authorize,local=false):Promise<Response> {
    try {
        if(!isAllowedOrigin(request))return jsonResponse(request,{success:false,message:'This origin is not allowed.'},403);
        const admin=await authorize(request,env);if(admin instanceof Response)return admin;
        const url=new URL(request.url),path=url.pathname.slice(prefix.length),params=url.searchParams;
        if(request.method==='POST' && ['/preview','/apply'].includes(path))return jsonResponse(request,await competitionAction(env,await readSubmissionJson(request),admin,path==='/apply'));
        if(request.method!=='GET')return jsonResponse(request,{success:false,message:'Management endpoint not found.'},404);
        if(path==='/session')return jsonResponse(request,{success:true,admin,rounds:(await env.QUIZ_DB.prepare('SELECT * FROM competition_rounds ORDER BY competition,id').all()).results});
        const r=await getRound(env,params.get('round')||''),group=params.get('group')||'';if(group)category(group);
        let data:Record<string,unknown>={};
        if(path==='/summary')data=await summary(env,r,group,local);
        else if(path==='/participants')data=await participantPage(env,r,params);
        else if(path==='/participant') {
            const ref=params.get('participant')||'',p=await person(env,r,ref);
            const records=await env.QUIZ_DB.batch([
                env.QUIZ_DB.prepare('SELECT id,exam,attempt_no,status,language,started_at,deadline,submitted_at,score,answered FROM official_attempt_history WHERE participant=? ORDER BY recorded_at DESC LIMIT 100').bind(ref),
                env.QUIZ_DB.prepare('SELECT * FROM competition_scores WHERE participant=? ORDER BY updated_at DESC LIMIT 100').bind(ref),
                env.QUIZ_DB.prepare('SELECT * FROM competition_decisions WHERE participant=?').bind(ref),
                env.QUIZ_DB.prepare('SELECT id,action,reason,admin_id,created_at,before_json,after_json FROM competition_audit WHERE participant=? ORDER BY created_at DESC LIMIT 100').bind(ref),
                env.QUIZ_DB.prepare('SELECT id,status,deadline,session_version,attempt_no FROM official_attempts WHERE exam=? AND participant=?').bind(r.id,ref)
            ]);
            let video=null;
            if(p.source==='registration' && ['shloka_recitation','animated_bg_video'].includes(r.competition))video=await env.gitanushilanam_db.prepare('SELECT link,revision,updated_at FROM competition_submissions WHERE registration_id=? AND competition=?').bind(Number(ref.slice(13)),r.competition).first();
            data={person:p,history:records[0].results,evaluations:records[1].results,decisions:records[2].results,audit:records[3].results,attempt:records[4].results[0]||null,video};
        } else if(path==='/video-history') {
            const p=await person(env,r,params.get('participant')||'');
            if(p.source!=='registration'||!['shloka_recitation','animated_bg_video'].includes(r.competition))throw new ValidationError('Choose a video participant.');
            data={items:(await env.gitanushilanam_db.prepare('SELECT revision,action,link,previous_link,changed_at FROM competition_submission_history WHERE registration_id=? AND competition=? ORDER BY revision DESC LIMIT 31 OFFSET ?').bind(Number(p.participant.slice(13)),r.competition,Math.max(0,Number(params.get('offset'))||0)).all()).results};
        } else if(path==='/population') {
            const entries=await selectionPopulation(env,r,category(group));
            data={entries,cutoff:await env.QUIZ_DB.prepare('SELECT * FROM competition_cutoffs WHERE round=? AND category=?').bind(r.id,group).first(),publications:(await env.QUIZ_DB.prepare('SELECT id,published_at,threshold,maximum FROM competition_publications WHERE round=? AND category=? ORDER BY published_at DESC').bind(r.id,group).all()).results};
        } else if(path==='/published-list') {
            category(group);
            const pub=await env.QUIZ_DB.prepare('SELECT id,selection FROM competition_publications WHERE round=? AND category=? ORDER BY published_at DESC,id DESC LIMIT 1').bind(r.id,group).first<{id:string;selection:string}>();
            if(!pub)throw new ValidationError('Publish a reviewed selection first.');
            const population=await selectionPopulation(env,r,group),details=new Map(population.map(p=>[p.participant,p]));
            data={items:JSON.parse(pub.selection).map((s:any)=>({...details.get(s.participant),...s,publication_id:pub.id}))};
        } else if(path==='/questions')data=await questionAnalysis(env,r,category(group),Math.max(0,Number(params.get('offset'))||0));
        else if(path==='/paper')data=await paper(env,r,category(group),params.get('language')||'en');
        else if(path==='/audit')data={items:(await env.QUIZ_DB.prepare('SELECT * FROM competition_audit WHERE round=? ORDER BY created_at DESC,id LIMIT 41 OFFSET ?').bind(r.id,Math.max(0,Number(params.get('offset'))||0)).all()).results};
        else if(path==='/daily')data={items:(await env.QUIZ_DB.prepare(`WITH all_attempts AS (
            SELECT participant,category,started_at FROM official_attempts WHERE exam=? UNION ALL SELECT participant,category,started_at FROM official_attempt_history WHERE exam=?
            ), first_starts AS (SELECT participant,category,MIN(started_at) started_at FROM all_attempts GROUP BY participant), events AS (
            SELECT participant,category,started_at timestamp,1 starts,0 submissions FROM first_starts UNION ALL
            SELECT participant,category,evaluated_at timestamp,0 starts,1 submissions FROM official_results WHERE exam=?)
            SELECT date(timestamp/1000+19800,'unixepoch') day,SUM(starts) starts,SUM(submissions) submissions FROM events e
            WHERE NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=e.participant) ${group?'AND category=?':''} GROUP BY day ORDER BY day`).bind(r.id,r.id,r.id,...(group?[group]:[])).all()).results};
        else if(path==='/banks')data={items:(await env.QUIZ_DB.prepare('SELECT b.* FROM official_banks b ORDER BY category,version').all()).results,mapped:(await env.QUIZ_DB.prepare('SELECT * FROM official_exam_banks WHERE exam=?').bind(r.id).all()).results};
        else return jsonResponse(request,{success:false,message:'Management endpoint not found.'},404);
        return jsonResponse(request,{success:true,...data,round:r,fetched_at:Date.now()});
    } catch(error) {
        if(error instanceof ValidationError)return jsonResponse(request,{success:false,message:error.message},400);
        console.error('Competition management request failed',error);
        return jsonResponse(request,{success:false,message:'Competition data is temporarily unavailable. Retry the same request; confirmed changes are retained.'},503);
    }
}
