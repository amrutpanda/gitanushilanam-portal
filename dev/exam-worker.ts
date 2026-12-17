// Never imported by src/index.ts. This loopback-only harness accepts synthetic fixtures.
import { handleCompetitionAdmin } from '../src/competition-admin';
import { handleOfficialExams } from '../src/exam-routes';
import { Env, getCorsHeaders, isAllowedOrigin, jsonResponse } from '../src/registration-support';
import { readSubmissionJson, submissionHash } from '../src/submission-support';
import { participantSubmissionLogout } from '../src/participant-submission-auth';
import { schoolLogin, schoolLoginId } from '../src/school-participant-auth';

export default {
    async fetch(request: Request, env: Env & {EXAM_LOCAL_ADMIN_TOKEN?:string}): Promise<Response> {
        const url=new URL(request.url);
        if (!['127.0.0.1','localhost'].includes(url.hostname)) return new Response('Local preview only.',{status:403});
        if (request.method==='OPTIONS') return new Response(null,{status:204,headers:getCorsHeaders(request)});
        if (!isAllowedOrigin(request)) return jsonResponse(request,{success:false,message:'Local website origin required.'},403);
        if(url.pathname.startsWith('/admin/api/competitions/'))return handleCompetitionAdmin(request,env,async()=>{
            const expected=env.EXAM_LOCAL_ADMIN_TOKEN,supplied=request.headers.get('Authorization')?.replace(/^Bearer /,'');
            if(!expected||!supplied||await submissionHash(expected)!==await submissionHash(supplied))return jsonResponse(request,{success:false,message:'Local administrator login required.'},401);
            return {admin_id:1,name:'Local competition administrator'};
        },true);
        if (url.pathname==='/api/participant-submissions/login' && request.method==='POST') {
            const data=await readSubmissionJson(request), email=String(data.email||'').trim().toLowerCase();
            const phone=String(data.phone||''), loginId=schoolLoginId(phone);
            if (email==='school@example.test' && loginId==='1000000000000001') {
                return schoolLogin(request,{...env,SCHOOL_LOGIN_KEY_HEX:'ab'.repeat(32)},email,loginId,28800);
            }
            if (!/^(?:exam-)?(?:junior|senior|adult|subjunior)@example\.test$/.test(email)) {
                return jsonResponse(request,{success:false,message:'Use a local test account from docs/Official-Exam-Local-Verification.md.'},401);
            }
            const person=await env.gitanushilanam_db.prepare('SELECT id,email,phone FROM registrations WHERE email=? AND phone=?').bind(email,phone.replace(/\s/g,''))
                .first<{id:number;email:string;phone:string}>();
            if (!person) return jsonResponse(request,{success:false,message:'Run the local exam seed script first.'},503);
            const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
            await env.gitanushilanam_db.prepare('INSERT INTO participant_submission_sessions VALUES (?,?,?,?,?)')
                .bind(await submissionHash(token),person.id,person.email,person.phone,Math.floor(Date.now()/1000)+28800).run();
            return jsonResponse(request,{success:true,session_token:token});
        }
        if (url.pathname==='/api/participant-submissions/logout' && request.method==='POST') return participantSubmissionLogout(request,env);
        if (url.pathname.startsWith('/api/exams/')) return handleOfficialExams(request,env,true);
        return jsonResponse(request,{success:false,message:'Local exam endpoint not found.'},404);
    }
};
