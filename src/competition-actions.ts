import {Env,ValidationError,readRequiredText} from './registration-support';
import {requestId,submissionHash} from './submission-support';
import {examAllowance} from './exam-allowances';
import {deliveryMs} from './exam-config';
import {category,CompetitionAdmin,getRound,person,selectionPopulation} from './competition-data';

type Input={action:string;round:string;participant?:string;data:Record<string,any>};
type Built={before:unknown;after:unknown;statements:(token:string)=>D1PreparedStatement[]};
const finite=(value:unknown,label:string,min=0,max=1000000)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new ValidationError('Invalid '+label+'.');return value;};
const text=(value:unknown,label:string,max=500)=>readRequiredText(value,label,max);
const guard='(SELECT token FROM competition_state WHERE id=1)=?';
async function build(env:Env,input:Input,admin:CompetitionAdmin):Promise<Built> {
    const db=env.QUIZ_DB,r=await getRound(env,input.round),d=input.data||{},ref=input.participant||'';
    if(input.action==='allowance') {
        if(r.mode!=='online')throw new ValidationError('Submission allowances apply to online exams.');
        await person(env,r,ref);const remaining=finite(d.remaining_submissions,'remaining submissions',0,1000);
        if(!Number.isInteger(remaining)||typeof d.reopen_incomplete!=='boolean')throw new ValidationError('Use a whole-number allowance and choose whether to reopen an incomplete exam.');
        const attempt=await db.prepare('SELECT id,status,deadline,delivery_ms FROM official_attempts WHERE exam=? AND participant=?').bind(r.id,ref).first<any>();
        if(d.reopen_incomplete && attempt?.status==='active' && Date.now()<=attempt.deadline+deliveryMs(r.id,attempt.delivery_ms))throw new ValidationError('An active exam must keep its original timer. Reopen is only for incomplete or expired exams.');
        const before={allowance:await examAllowance(db,r.id,ref),attempt};
        return {before,after:{remaining_submissions:remaining,reopen_incomplete:d.reopen_incomplete},statements:token=>[
            db.prepare(`INSERT INTO official_allowances(exam,participant,remaining_submissions,reopen_incomplete) SELECT ?,?,?,? WHERE ${guard}
            ON CONFLICT(exam,participant) DO UPDATE SET remaining_submissions=excluded.remaining_submissions,reopen_incomplete=excluded.reopen_incomplete,version=official_allowances.version+1`).bind(r.id,ref,remaining,d.reopen_incomplete?1:0,token)]};
    }
    if(input.action==='timer' || input.action==='transfer') {
        const a=await db.prepare('SELECT id,status,deadline,session_version FROM official_attempts WHERE exam=? AND participant=?').bind(r.id,ref).first<any>();
        if(!a || a.status!=='active')throw new ValidationError('This action requires an active exam. Reopen an incomplete exam through its allowance instead.');
        if(input.action==='timer') {
            const extra=finite(d.extra_minutes,'additional minutes',1,120);const deadline=a.deadline+extra*60000;
            if(deadline<=Date.now())throw new ValidationError('The extended deadline must be in the future.');
            return {before:a,after:{deadline},statements:token=>[db.prepare(`UPDATE official_attempts SET deadline=? WHERE id=? AND status='active' AND ${guard}`).bind(deadline,a.id,token)]};
        }
        return {before:a,after:{session_version:a.session_version+1,transfer:'The next start claims the existing paper and deadline; the old device loses write access.'},statements:token=>[
            db.prepare(`UPDATE official_attempts SET session_hash='',session_version=session_version+1 WHERE id=? AND status='active' AND ${guard}`).bind(a.id,token)]};
    }
    if(input.action==='exam-settings') {
        if(r.mode!=='online')throw new ValidationError('Choose an online exam.');
        const settings={opens_at:finite(d.opens_at,'opening time',0,9000000000000000),closes_at:finite(d.closes_at,'closing time',0,9000000000000000),duration_ms:finite(d.duration_minutes,'duration',1,120)*60000,step_ms:finite(d.question_seconds,'question timer',10,300)*1000,enabled:d.enabled?1:0};
        if(typeof d.enabled!=='boolean'||settings.closes_at<=settings.opens_at)throw new ValidationError('Closing must follow opening.');
        const before=await db.prepare('SELECT settings FROM official_exam_settings WHERE exam=?').bind(r.id).first();
        return {before,after:settings,statements:token=>[db.prepare(`INSERT INTO official_exam_settings SELECT ?,? WHERE ${guard} ON CONFLICT(exam) DO UPDATE SET settings=excluded.settings`).bind(r.id,JSON.stringify(settings),token)]};
    }
    if(input.action==='score') {
        const p=await person(env,r,ref),method=r.mode==='online'?'offline':r.mode;
        if(p.is_test)throw new ValidationError('Test accounts are excluded from official evaluation.');
        if(typeof d.attended!=='boolean')throw new ValidationError('Choose attended or absent.');
        const score=d.score===null?null:finite(d.score,'score'),maximum=score===null?null:finite(d.maximum,'maximum',0.0001);
        if(score!==null && (!d.attended||score>maximum!))throw new ValidationError('Scores require attendance and cannot exceed the maximum.');
        const notes=String(d.notes||'').trim().slice(0,1000);
        let link:null|string=null,revision:null|number=null;
        if(r.mode==='manual') {
            if(!ref.startsWith('registration:'))throw new ValidationError('Video entries require an individual registration.');
            const video=await env.gitanushilanam_db.prepare('SELECT link,revision FROM competition_submissions WHERE registration_id=? AND competition=?').bind(Number(ref.slice(13)),r.competition).first<any>();
            if(!video?.link)throw new ValidationError('This participant has no current video submission.');
            link=video.link;revision=video.revision;
        }
        if(r.previous_round) {
            const published=await db.prepare('SELECT selection FROM competition_publications WHERE round=? AND category=? ORDER BY published_at DESC LIMIT 1').bind(r.previous_round,p.category).first<{selection:string}>();
            if(!published || !JSON.parse(published.selection).some((v:any)=>v.participant===ref))throw new ValidationError('Publish this participant’s qualification from the preceding round first.');
        }
        const before=await db.prepare('SELECT * FROM competition_scores WHERE round=? AND participant=?').bind(r.id,ref).first();
        const after={participant:ref,category:p.category,attended:d.attended?1:0,score,maximum,method,submission_revision:revision,link,notes};
        return {before,after,statements:token=>[db.prepare(`INSERT INTO competition_scores(round,participant,category,attended,score,maximum,method,submission_revision,link,notes,updated_at,admin_id)
            SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} ON CONFLICT(round,participant) DO UPDATE SET category=excluded.category,attended=excluded.attended,
            score=excluded.score,maximum=excluded.maximum,method=excluded.method,submission_revision=excluded.submission_revision,link=excluded.link,
            notes=excluded.notes,version=competition_scores.version+1,updated_at=excluded.updated_at,admin_id=excluded.admin_id`)
            .bind(r.id,ref,p.category,after.attended,score,maximum,method,revision,link,notes,Date.now(),admin.admin_id,token)]};
    }
    if(input.action==='offline-person') {
        if(r.competition!=='bhagavad_gita_quiz' || !/^offline:[a-f0-9-]{36}$/u.test(ref))throw new ValidationError('Use a new offline Quiz participant reference.');
        const after={participant:ref,name:text(d.name,'Name',150),category:category(d.category),institution:text(d.institution,'School / centre',250),state:String(d.state||'').slice(0,100),city:String(d.city||'').slice(0,100),email:String(d.email||'').slice(0,254),phone:String(d.phone||'').slice(0,50)};
        const before=await db.prepare('SELECT * FROM competition_offline_people WHERE participant=?').bind(ref).first();
        if(before)throw new ValidationError('This offline reference already exists. Use its existing record.');
        return {before,after,statements:token=>[db.prepare(`INSERT INTO competition_offline_people SELECT ?,?,?,?,?,?,?,? WHERE ${guard}`).bind(...Object.values(after),token)]};
    }
    if(input.action==='decision') {
        const p=await person(env,r,ref);if(p.is_test)throw new ValidationError('Test accounts cannot qualify.');
        if(!['manual','offline'].includes(d.kind)||typeof d.approved!=='boolean')throw new ValidationError('Choose an approval type and decision.');
        const before=await db.prepare('SELECT * FROM competition_decisions WHERE round=? AND participant=? AND kind=?').bind(r.id,ref,d.kind).first();
        return {before,after:{kind:d.kind,approved:d.approved},statements:token=>[db.prepare(`INSERT INTO competition_decisions SELECT ?,?,?,?,? WHERE ${guard} ON CONFLICT(round,participant,kind) DO UPDATE SET approved=excluded.approved`).bind(r.id,ref,p.category,d.kind,d.approved?1:0,token)]};
    }
    if(input.action==='resolve') {
        await person(env,r,ref);if(!['online','offline'].includes(d.source))throw new ValidationError('Choose which score source counts.');
        const before=await db.prepare('SELECT * FROM competition_resolutions WHERE round=? AND participant=?').bind(r.id,ref).first();
        return {before,after:{source:d.source},statements:token=>[db.prepare(`INSERT INTO competition_resolutions SELECT ?,?,? WHERE ${guard} ON CONFLICT(round,participant) DO UPDATE SET source=excluded.source`).bind(r.id,ref,d.source,token)]};
    }
    if(['cutoff-draft','cutoff-confirm','cutoff-publish'].includes(input.action)) {
        const group=category(d.category),population=await selectionPopulation(env,r,group);
        const before=await db.prepare('SELECT * FROM competition_cutoffs WHERE round=? AND category=?').bind(r.id,group).first<any>();
        const threshold=input.action==='cutoff-draft'?finite(d.threshold,'cutoff'):before?.threshold;
        const maximum=input.action==='cutoff-draft'?finite(d.maximum,'score scale',0.0001):before?.maximum;
        if(threshold===undefined||threshold>maximum)throw new ValidationError('Save a valid draft cutoff first.');
        if(population.some(p=>p.needs_review))throw new ValidationError('A video changed after evaluation. Review its score before selection.');
        if(population.some(p=>p.conflict))throw new ValidationError('Resolve online/offline score conflicts before selecting participants.');
        if(population.some(p=>p.score!==null&&p.maximum!==maximum))throw new ValidationError('This group contains different score scales. Review and standardize comparable scores before selection.');
        const hash=await submissionHash(JSON.stringify(population));
        if(input.action!=='cutoff-draft' && before?.population_hash!==hash)throw new ValidationError('Results or approvals changed. Save and review a new draft.');
        if(input.action==='cutoff-publish' && before?.status!=='confirmed')throw new ValidationError('Confirm the current draft before publishing.');
        const selection=population.filter(p=>p.score!==null && p.score>=threshold || p.manual || p.offline)
            .map(p=>({participant:p.participant,category:group,score:p.score,maximum:p.maximum,reasons:[...(p.score!==null&&p.score>=threshold?['marks']:[]),...(p.manual?['manual']:[]),...(p.offline?['offline']:[])]}));
        const status=input.action==='cutoff-draft'?'draft':input.action==='cutoff-confirm'?'confirmed':'published';
        const after={threshold,maximum,status,selected:selection.length,ties:population.filter(p=>p.score===threshold).length,population_hash:hash,selection};
        return {before,after,statements:token=>[
            db.prepare(`INSERT INTO competition_cutoffs SELECT ?,?,?,?,?,?,?,? WHERE ${guard} ON CONFLICT(round,category) DO UPDATE SET threshold=excluded.threshold,maximum=excluded.maximum,status=excluded.status,population_hash=excluded.population_hash,selection=excluded.selection,updated_at=excluded.updated_at`).bind(r.id,group,threshold,maximum,status,hash,JSON.stringify(selection),Date.now(),token),
            ...(status==='published'?[db.prepare(`INSERT INTO competition_publications SELECT ?,?,?,?,?,?,?,? WHERE ${guard}`).bind(token,r.id,group,Date.now(),threshold,maximum,hash,JSON.stringify(selection),token),db.prepare(`UPDATE competition_rounds SET published=1 WHERE id=? AND ${guard}`).bind(r.id,token)]:[])]};
    }
    if(input.action==='publication') {
        if(typeof d.published!=='boolean')throw new ValidationError('Choose publish or withhold.');
        const instructions=String(d.instructions||'').trim().slice(0,2000);
        return {before:{published:r.published,instructions:r.instructions},after:{published:d.published,instructions},statements:token=>[
            db.prepare(`UPDATE competition_rounds SET published=?,instructions=? WHERE id=? AND ${guard}`).bind(d.published?1:0,instructions,r.id,token),
            db.prepare(`UPDATE official_exams SET results_published=? WHERE id=? AND ${guard}`).bind(d.published?1:0,r.id,token)]};
    }
    throw new ValidationError('Unknown competition action.');
}
export async function competitionAction(env:Env,body:Record<string,unknown>,admin:CompetitionAdmin,commit:boolean) {
    const input:Input={action:text(body.action,'Action',40),round:text(body.round,'Round',80),...(body.participant?{participant:text(body.participant,'Participant',100)}:{}),data:(body.data||{}) as Record<string,unknown>};
    if(!input.data||typeof input.data!=='object'||Array.isArray(input.data))throw new ValidationError('Invalid action details.');
    const requestHash=await submissionHash(JSON.stringify({input,reason:body.reason}));
    let id='';
    if(commit){id=requestId(body.request_id);const previous=await env.QUIZ_DB.prepare('SELECT request_hash,after_json FROM competition_audit WHERE id=?').bind(id).first<any>();if(previous){if(previous.request_hash!==requestHash)throw new ValidationError('This request ID belongs to another change.');return {success:true,replayed:true,after:JSON.parse(previous.after_json)};}}
    const state=await env.QUIZ_DB.prepare('SELECT revision FROM competition_state WHERE id=1').first<{revision:number}>();
    const built=await build(env,input,admin);
    const fingerprint=await submissionHash(JSON.stringify({input,before:built.before,after:built.after,revision:state!.revision}));
    if(!commit)return {success:true,revision:state!.revision,preview_hash:fingerprint,before:built.before,after:built.after};
    const reason=text(body.reason,'Reason',500);
    if(body.confirm!==true||body.preview_hash!==fingerprint||body.revision!==state!.revision)throw new ValidationError('The preview is stale or unconfirmed. Preview the change again.');
    const statements=[env.QUIZ_DB.prepare('UPDATE competition_state SET revision=revision+1,token=? WHERE id=1 AND revision=?').bind(id,state!.revision),...built.statements(id),
        env.QUIZ_DB.prepare(`INSERT INTO competition_audit SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${guard}`).bind(id,requestHash,admin.admin_id,input.action,input.round,input.participant||null,reason,JSON.stringify(built.before),JSON.stringify(built.after),Date.now(),id)];
    const saved=await env.QUIZ_DB.batch(statements);
    if(!saved[saved.length-1].meta.changes)throw new ValidationError('The data changed while saving. Refresh and preview again.');
    return {success:true,after:built.after};
}
