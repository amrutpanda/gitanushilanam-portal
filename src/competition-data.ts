import {Env,ValidationError} from './registration-support';
import {navodayaIds} from './navodaya';
export type CompetitionAdmin={admin_id:number;name?:string|null;email?:string};
export type Round={id:string;competition:string;title:string;mode:string;previous_round:string|null;published:number;instructions:string};
export type Person={participant:string;name:string;category:string;institution:string;state:string;city:string;email:string;phone:string;source:string;is_test?:boolean};
export const groups=['sub_junior','junior','senior','youth_adult'];
export function category(value:unknown):string {if(typeof value!=='string'||!groups.includes(value))throw new ValidationError('Choose a participant group.');return value;}
export async function getRound(env:Env,id:string):Promise<Round> {
    const r=await env.QUIZ_DB.prepare('SELECT * FROM competition_rounds WHERE id=?').bind(id).first<Round>();
    if(!r)throw new ValidationError('Choose a competition and round.');return r;
}
export async function testReferences(env:Env):Promise<Set<string>> {
    const rows=await env.QUIZ_DB.prepare('SELECT participant FROM official_test_participants').all<{participant:string}>();
    return new Set(rows.results.map(r=>r.participant));
}
export async function person(env:Env,round:Round,reference:string):Promise<Person> {
    const match=reference.match(/^(registration|school|offline):([A-Za-z0-9-]+)$/u);
    if(!match)throw new ValidationError('Use a source-qualified participant reference, not a Login ID.');
    const [,source,id]=match;let p:Person|null=null;
    if(source==='registration' && /^\d+$/u.test(id)) p=await env.gitanushilanam_db.prepare(`SELECT 'registration:'||id participant,name,participant_group category,COALESCE(institution_organization,'') institution,state,city,email,phone,'registration' source FROM registrations WHERE id=? AND ${round.competition}=1`).bind(id).first<Person>();
    if(source==='school' && round.competition==='bhagavad_gita_quiz') p=await env.SCHOOL_STUDENTS_DB.prepare(`SELECT 'school:'||r.registration_no participant,r.name,r.participant_group category,s.name institution,s.state,s.place city,r.email,COALESCE(r.phone,'') phone,'school' source FROM school_roster r JOIN schools s ON s.school_id=r.school_id WHERE r.registration_no=? AND r.login_issued=1`).bind(id).first<Person>();
    if(source==='offline' && round.competition==='bhagavad_gita_quiz') p=await env.QUIZ_DB.prepare("SELECT *,'offline' source FROM competition_offline_people WHERE participant=?").bind(reference).first<Person>();
    if(!p)throw new ValidationError('No eligible participant matches this reference.');
    p.is_test=Boolean(await env.QUIZ_DB.prepare('SELECT 1 FROM official_test_participants WHERE participant=?').bind(reference).first());return p;
}
export async function participantPage(env:Env,round:Round,params:URLSearchParams) {
    const source=params.get('source')||'registration',group=params.get('group')||'',search=(params.get('search')||'').trim().slice(0,150);
    if(group)category(group);
    const offset=Math.max(0,Math.min(100000,Number(params.get('offset'))||0)),size=40;
    const tests=await testReferences(env),includeTests=params.get('tests')==='1';
    let database=env.gitanushilanam_db,query='';
    const args:unknown[]=[];let condition='';
    if(source==='registration') {
        query=`SELECT 'registration:'||r.id participant,r.name,r.participant_group category,COALESCE(r.institution_organization,'') institution,r.state,r.city,r.email,r.phone,'registration' source FROM registrations r`;
        condition=`r.${round.competition}=1`;
        if(params.get('jnv')==='1')condition+=` AND r.id IN (${navodayaIds})`;
        if(group){condition+=' AND r.participant_group=?';args.push(group);}
        if(search){condition+=" AND (instr(lower(r.name),lower(?))>0 OR instr(lower(COALESCE(r.institution_organization,'')),lower(?))>0 OR CAST(r.id AS TEXT)=?)";args.push(search,search,search.replace(/^registration:/u,''));}
        if(['shloka_recitation','animated_bg_video'].includes(round.competition)) {
            const status=params.get('submission')||'';
            if(!['','submitted','missing','removed'].includes(status))throw new ValidationError('Invalid submission status.');
            if(status) {
                const check=status==='submitted'?'s.link IS NOT NULL':status==='removed'?'s.link IS NULL':'s.link IS NOT NULL';
                condition+=` AND ${status==='missing'?'NOT ':''}EXISTS(SELECT 1 FROM competition_submissions s WHERE s.registration_id=r.id AND s.competition=? AND ${check})`;
                args.push(round.competition);
            }
        }
        if(!includeTests){const ids=[...tests].filter(r=>r.startsWith('registration:')).map(r=>r.slice(13));if(ids.length){condition+=` AND r.id NOT IN (${ids.map(()=>'?').join(',')})`;args.push(...ids);}}
    } else if(source==='school') {
        database=env.SCHOOL_STUDENTS_DB;
        query=`SELECT 'school:'||r.registration_no participant,r.name,r.participant_group category,s.name institution,s.state,s.place city,r.email,COALESCE(r.phone,'') phone,'school' source FROM school_roster r JOIN schools s ON s.school_id=r.school_id`;
        condition=round.competition==='bhagavad_gita_quiz'?'r.login_issued=1':'0';
        if(group){condition+=' AND r.participant_group=?';args.push(group);}
        if(search){condition+=' AND (instr(lower(r.name),lower(?))>0 OR instr(lower(s.name),lower(?))>0 OR r.registration_no=?)';args.push(search,search,search.replace(/^school:/u,''));}
    } else if(source==='offline') {
        database=env.QUIZ_DB;query="SELECT *,'offline' source FROM competition_offline_people";condition=round.competition==='bhagavad_gita_quiz'?'1':'0';
        if(group){condition+=' AND category=?';args.push(group);}
        if(search){condition+=' AND (instr(lower(name),lower(?))>0 OR instr(lower(institution),lower(?))>0 OR participant=?)';args.push(search,search,search);}
    } else throw new ValidationError('Choose registration, school or offline source.');
    const rows=(await database.prepare(query+' WHERE '+condition+' ORDER BY participant LIMIT ? OFFSET ?').bind(...args,size+1,offset).all<Person>()).results;
    const more=rows.length>size;const people=rows.slice(0,size);if(!people.length)return {people:[],more:false,offset};
    const refs=people.map(p=>p.participant),marks=refs.map(()=>'?').join(',');
    const records=await env.QUIZ_DB.batch([
        env.QUIZ_DB.prepare(`SELECT a.participant,a.id,a.status,a.started_at,a.deadline,a.saved_at,a.submitted_at,a.attempt_no FROM official_attempts a WHERE exam=? AND participant IN (${marks})`).bind(round.id,...refs),
        env.QUIZ_DB.prepare(`SELECT * FROM official_allowances WHERE exam=? AND participant IN (${marks})`).bind(round.id,...refs),
        env.QUIZ_DB.prepare(`SELECT * FROM official_results WHERE exam=? AND participant IN (${marks})`).bind(round.id,...refs),
        env.QUIZ_DB.prepare(`SELECT * FROM competition_scores WHERE round=? AND participant IN (${marks})`).bind(round.id,...refs)
    ]);
    const maps=records.map(r=>new Map(r.results.map((v:any)=>[v.participant,v])));
    const videos=new Map<string,any>();
    if(source==='registration' && ['shloka_recitation','animated_bg_video'].includes(round.competition)) {
        const rows=await env.gitanushilanam_db.prepare(`SELECT registration_id,link,revision,updated_at FROM competition_submissions WHERE competition=? AND registration_id IN (${marks})`).bind(round.competition,...refs.map(p=>Number(p.slice(13)))).all<any>();
        rows.results.forEach(v=>videos.set('registration:'+v.registration_id,v));
    }
    return {people:people.map(p=>({...p,is_test:tests.has(p.participant),video:videos.get(p.participant)||null,attempt:maps[0].get(p.participant)||null,allowance:maps[1].get(p.participant)||{remaining_submissions:1,reopen_incomplete:0,version:0},result:maps[2].get(p.participant)||null,evaluation:maps[3].get(p.participant)||null})),more,offset};
}
export async function selectionPopulation(env:Env,round:Round,group:string) {
    const data=await env.QUIZ_DB.batch([
        env.QUIZ_DB.prepare(`SELECT participant,category,score,maximum,'online' method FROM official_results r WHERE exam=? AND category=? AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=r.participant)`).bind(round.id,group),
        env.QUIZ_DB.prepare(`SELECT participant,category,score,maximum,method,attended,version,submission_revision FROM competition_scores r WHERE round=? AND category=? AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=r.participant)`).bind(round.id,group),
        env.QUIZ_DB.prepare(`SELECT participant,kind,approved FROM competition_decisions d WHERE round=? AND category=? AND NOT EXISTS(SELECT 1 FROM official_test_participants t WHERE t.participant=d.participant)`).bind(round.id,group),
        env.QUIZ_DB.prepare('SELECT participant,source FROM competition_resolutions WHERE round=?').bind(round.id)
    ]);
    const map=new Map<string,any>(),resolutions=new Map(data[3].results.map((r:any)=>[r.participant,r.source]));
    for(const r of data[0].results as any[])map.set(r.participant,{...r,conflict:false,manual:false,offline:false});
    for(const r of data[1].results as any[]) {
        const old=map.get(r.participant);
        if(old){const preference=resolutions.get(r.participant);if(preference==='offline')map.set(r.participant,{...r,conflict:false});else if(!preference)old.conflict=true;}
        else map.set(r.participant,{...r,conflict:false});
    }
    for(const d of data[2].results as any[]) {const entry=map.get(d.participant)||{participant:d.participant,category:group,score:null,maximum:null,method:'approval',conflict:false};entry[d.kind]=d.approved===1;map.set(d.participant,entry);}
    const values=[...map.values()];
    const regular=values.filter(p=>p.participant.startsWith('registration:')).map(p=>Number(p.participant.slice(13)));
    const school=values.filter(p=>p.participant.startsWith('school:')).map(p=>p.participant.slice(7));
    const details:Record<string,any>=Object.create(null);
    const offline=values.filter(p=>p.participant.startsWith('offline:')).map(p=>p.participant);
    if(offline.length) {
        const rows=await env.QUIZ_DB.prepare('SELECT * FROM competition_offline_people WHERE participant IN (SELECT value FROM json_each(?))').bind(JSON.stringify(offline)).all<any>();
        rows.results.forEach(p=>details[p.participant]=p);
    }
    if(regular.length) {
        const rows=await env.gitanushilanam_db.prepare(`SELECT 'registration:'||id participant,name,email,phone,COALESCE(institution_organization,'') institution,state,city,id IN (${navodayaIds}) jnv FROM registrations WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(regular)).all<any>();
        rows.results.forEach(p=>details[p.participant]=p);
    }
    if(school.length) {
        const rows=await env.SCHOOL_STUDENTS_DB.prepare(`SELECT 'school:'||r.registration_no participant,r.name,r.email,COALESCE(r.phone,'') phone,s.name institution,s.state,s.place city FROM school_roster r JOIN schools s ON s.school_id=r.school_id WHERE r.registration_no IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(school)).all<any>();
        rows.results.forEach(p=>{p.jnv=/jnv|navod|navaday|novod|nawoday|नवोदय|जेएनवी/iu.test(p.institution);details[p.participant]=p;});
    }
    for(const entry of values) {
        const detail=details[entry.participant];if(detail)Object.assign(entry,detail);
        entry.source=entry.participant.split(':')[0];
    }
    if(round.mode==='manual' && regular.length) {
        const videos=await env.gitanushilanam_db.prepare('SELECT registration_id,revision,link FROM competition_submissions WHERE competition=? AND registration_id IN (SELECT value FROM json_each(?))').bind(round.competition,JSON.stringify(regular)).all<any>();
        const current=new Map(videos.results.map(v=>['registration:'+v.registration_id,v]));
        const revisions=new Map((data[1].results as any[]).map(v=>[v.participant,v.submission_revision]));
        values.forEach(v=>{const latest=current.get(v.participant);v.needs_review=!latest?.link||latest.revision!==revisions.get(v.participant);});
    }
    return values.sort((a,b)=>a.participant.localeCompare(b.participant));
}
