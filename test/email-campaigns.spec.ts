import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { processEmailCampaign, handleEmailCampaignQueue, recoverEmailCampaigns } from '../src/email-campaign-worker';
import { epoch } from '../src/email-campaign-support';
import type { Env } from '../src/registration-support';

const migrations=import.meta.glob('../migrations/*.sql',{eager:true,query:'?raw',import:'default'});
const db=env.gitanushilanam_db, origin='https://gitanushilanam.net', token='a'.repeat(43);
const queueSend=vi.fn(async()=>({}));
const testEnv={...env,RESEND_API_KEY:'test',TURNSTILE_SECRET_KEY:'test',EMAIL_CAMPAIGNS:{send:queueSend}} as unknown as Env;
let providerMode='ok';
const sends:{key:string;body:string}[]=[];
const accepted=new Map<string,string[]>();
function api(path='',method='GET',data?:unknown,auth=token,requestOrigin=origin) {
    return worker.fetch(new Request('https://example.com/admin/api/email-campaigns'+path,{method,
        headers:{Origin:requestOrigin,...(auth?{Authorization:'Bearer '+auth}:{}),'Content-Type':'application/json'},
        ...(data?{body:JSON.stringify(data)}:{})}),testEnv);
}
async function create(audience='all',extra={}) {
    const request={request_id:crypto.randomUUID(),audience,subject:'Update for {{name}}',message:'Hello {{name}}\n{{competitions}}\n{{whatsapp_links}}',...extra};
    const response=await api('','POST',request);expect(response.status).toBe(201);
    return {id:request.request_id,request};
}
async function start(id:string) { const r=await api('/'+id+'/start','POST');expect(r.status).toBe(202); }
async function tick(id:string) {
    await db.prepare('UPDATE email_campaigns SET next_run_at=0 WHERE id=?').bind(id).run();
    return processEmailCampaign(testEnv,id);
}
async function campaign(id:string) { return db.prepare('SELECT * FROM email_campaigns WHERE id=?').bind(id).first<any>(); }
async function batch(id:string,n=0) { return db.prepare('SELECT * FROM email_campaign_batches WHERE campaign_id=? AND batch_number=?').bind(id,n).first<any>(); }
async function seed(id:number,email='p'+id+'@example.com',institute=false) {
    await db.prepare(`INSERT INTO registrations(id,name,email,phone,whatsapp,age,country,state,city,participant_group,
        bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt,registration_type,institute_school_key)
        VALUES(?,?,?,?,?,18,'India','Odisha','Puri','youth_adult',1,?,?,?, ?,?)`)
        .bind(id,'Student '+id,email,'+919'+String(id).padStart(9,'0'),'+919'+String(id).padStart(9,'0'),
            institute?0:id%2,institute?0:1,institute?0:0,institute?'institute':'individual',institute?'school':null).run();
}
beforeAll(async()=>{
    for(const name of Object.keys(migrations).sort()) {
        const sql=String(migrations[name]).replace(/--.*$/gmu,'');
        for(const part of sql.split(/;(?!\s*END\b)/iu))if(part.trim())await db.prepare(part).run();
    }
});
beforeEach(async()=>{
    vi.restoreAllMocks();queueSend.mockClear();providerMode='ok';sends.length=0;accepted.clear();
    for(const table of ['email_campaigns','email_campaign_daily_budget','email_campaign_allowance','registrations','admin_sessions','admin_login_history','admin_audit_log','admin_accesslist'])await db.prepare(`DELETE FROM ${table}`).run();
    await db.prepare('INSERT INTO email_campaign_allowance VALUES(1,50000,50000,?,?,1)').bind(epoch()+30*86400,epoch()).run();
    await db.prepare("INSERT INTO admin_accesslist(id,email,name,role,active) VALUES(1,'admin@example.com','Admin','super_admin',1)").run();
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('base64url');
    await db.prepare('INSERT INTO admin_sessions(admin_id,session_hash,expires_at) VALUES(1,?,?)').bind(hash,epoch()+3600).run();
    await seed(1);await seed(2);await seed(3,'school@example.com',true);await seed(4,'school@example.com',true);
    vi.spyOn(globalThis,'fetch').mockImplementation(async(input,options)=>{
        if(String(input)!=='https://api.resend.com/emails/batch')throw new Error('Unexpected external call');
        const key=new Headers(options?.headers).get('Idempotency-Key')!,body=String(options?.body);
        sends.push({key,body});
        if(providerMode==='rate')return Response.json({message:'Rate limited'},{status:429,headers:{'Retry-After':'45'}});
        if(providerMode==='reject')return Response.json({message:'Invalid recipient'},{status:422});
        if(!accepted.has(key))accepted.set(key,JSON.parse(body).map((_:unknown,i:number)=>key+'-'+i));
        if(providerMode==='lost')throw new Error('Lost response after provider acceptance');
        return Response.json({data:accepted.get(key)!.map(id=>({id}))});
    });
});

describe('Admin email campaign audiences and preview',()=>{
    it('requires Super Admin and an allowed origin without contacting the provider',async()=>{
        expect((await api('','GET',undefined,'')).status).toBe(401);
        expect((await api('','GET',undefined,token,'https://evil.example')).status).toBe(403);
        await db.prepare("UPDATE admin_accesslist SET role='admin'").run();
        expect((await api()).status).toBe(403);expect(sends).toHaveLength(0);
    });
    it('snapshots all participants with shared emails, returns a safe sample and sends nothing before start',async()=>{
        const {id}=await create();const result=await (await api('/'+id)).json<any>();
        expect(result.campaign).toMatchObject({recipient_count:4,unique_email_count:3,status:'draft'});
        expect(result.preview.text).toContain('Student 1');expect(result.recipients).toHaveLength(4);
        expect(await tick(id)).toBeNull();expect(sends).toHaveLength(0);
    });
    it.each([['bhagavad_gita_quiz',4],['shloka_recitation',1],['animated_bg_video',2]])('targets only %s registrations',async(audience,count)=>{
        const {id}=await create(audience);expect((await campaign(id)).recipient_count).toBe(count);
    });
    it('splits online registrations into complementary Navodaya audiences and freezes their membership',async()=>{
        const schools = ['PM SHRI J. N. V. Saputara','Jawahar Navodaya Vidyalaya','J-N-V','JNV',
            'N.V.S.', 'जवाहर नवोदय विद्यालय', 'Jnvm Inter College', null, 'Other school', 'JNVU', 'Jawahar Novodaya Vidyalaya'];
        for (const [i,school] of schools.entries()) {
            if(i>=4) await seed(i+1);
            await db.prepare("UPDATE registrations SET institution_organization=?, city='Saputara' WHERE id=?").bind(school,i+1).run();
        }
        const jnv=await create('jnv'), others=await create('non_jnv');
        await db.prepare("UPDATE registrations SET institution_organization='JNV' WHERE id=8").run();
        for(const [id,expected] of [[jnv.id,[1,2,3,4,5,6,11]],[others.id,[7,8,9,10]]] as const){
            const {campaign,recipients}=await (await api('/'+id)).json<any>();
            expect(campaign.recipient_count).toBe(expected.length);
            expect(recipients.map((r:any)=>r.registration_id)).toEqual(expected);
        }
        expect((await campaign(jnv.id)).unique_email_count).toBe(6);
        expect(sends).toHaveLength(0);
    });
    it('supports selected IDs, removes repeated IDs and rejects missing participants',async()=>{
        const {id}=await create('selected',{registration_ids:[4,2,4]});expect((await campaign(id)).recipient_count).toBe(2);
        expect((await api('','POST',{request_id:crypto.randomUUID(),audience:'selected',registration_ids:[999],subject:'Test',message:'Test'})).status).toBe(400);
    });
    it('rejects unknown audiences and placeholders',async()=>{
        for(const extra of [{audience:'arbitrary_sql'},{message:'{{unknown}}'}])expect((await api('','POST',{
            request_id:crypto.randomUUID(),audience:'all',subject:'Test',message:'Message',...extra})).status).toBe(400);
    });
    it('replays concurrent creates without adding new registrations or changing content',async()=>{
        const request={request_id:crypto.randomUUID(),audience:'all',subject:'Test',message:'Hello {{name}}'};
        const responses=await Promise.all([api('','POST',request),api('','POST',request)]);
        expect(responses.every(r=>r.ok)).toBe(true);await seed(5);
        expect((await api('','POST',request)).status).toBe(200);
        expect((await campaign(request.request_id)).recipient_count).toBe(4);
        expect((await api('','POST',{...request,message:'Changed'})).status).toBe(409);
    });
    it('rolls back campaign preparation when the daily D1 allowance would be exceeded',async()=>{
        await db.prepare('INSERT INTO email_campaign_daily_budget(day,recipients_created) VALUES(?,9999)').bind(new Date().toISOString().slice(0,10)).run();
        const response=await api('','POST',{request_id:crypto.randomUUID(),audience:'all',subject:'Test',message:'Hello'});
        expect(response.status).toBe(429);expect(await db.prepare('SELECT COUNT(*) n FROM email_campaigns').first<number>('n')).toBe(0);
    });
});

describe('Durable bounded email delivery',()=>{
    it('sends one batch per invocation and resumes until complete without duplicate emails',async()=>{
        for(let id=5;id<=61;id++)await seed(id);
        const {id}=await create();await start(id);
        await tick(id);expect(sends).toHaveLength(1);expect(JSON.parse(sends[0].body)).toHaveLength(25);
        await tick(id);await tick(id);await tick(id);
        expect(sends.map(s=>JSON.parse(s.body).length)).toEqual([25,25,11]);expect((await campaign(id)).status).toBe('completed');
        await tick(id);expect(sends).toHaveLength(3);
        const result=await (await api('/'+id)).json<any>();expect(result.campaign.accepted).toBe(61);
    });
    it('freezes personalized content across registration edits and network retries',async()=>{
        const {id}=await create();await start(id);providerMode='lost';await tick(id);
        await db.prepare("UPDATE registrations SET name='Changed after send' WHERE id=1").run();
        providerMode='ok';await tick(id);
        expect(sends).toHaveLength(2);expect(sends[1]).toEqual(sends[0]);expect(accepted.size).toBe(1);
        expect((await batch(id)).status).toBe('accepted');
        expect(await db.prepare('SELECT remaining FROM email_campaign_allowance').first('remaining')).toBe(49996);
    });
    it('serializes racing consumers with a database lease',async()=>{
        const {id}=await create();await start(id);
        await db.prepare('UPDATE email_campaigns SET next_run_at=0 WHERE id=?').bind(id).run();
        await Promise.all([processEmailCampaign(testEnv,id),processEmailCampaign(testEnv,id)]);
        expect(sends).toHaveLength(1);
    });
    it('marks ambiguous old sends for review instead of resending after 24 hours',async()=>{
        const {id}=await create();await start(id);providerMode='lost';await tick(id);
        await db.prepare('UPDATE email_campaign_batches SET first_attempt_at=? WHERE campaign_id=?').bind(epoch()-86400,id).run();
        providerMode='ok';await tick(id);expect(sends).toHaveLength(1);expect((await batch(id)).status).toBe('review');
    });
    it('waits for provider rate limits and retries the same batch',async()=>{
        const {id}=await create();await start(id);providerMode='rate';
        expect(await tick(id)).toBeGreaterThanOrEqual(45);expect((await batch(id)).status).toBe('sending');
        providerMode='ok';await tick(id);expect(sends[1].key).toBe(sends[0].key);
    });
    it('pauses after repeated provider failures instead of consuming quota on the remaining audience',async()=>{
        const {id}=await create();await start(id);providerMode='rate';
        for(let i=0;i<8;i++)await tick(id);
        expect((await campaign(id)).status).toBe('paused');expect((await batch(id)).status).toBe('failed');
        await tick(id);expect(sends).toHaveLength(8);
        expect(await db.prepare('SELECT remaining FROM email_campaign_allowance').first('remaining')).toBe(49996);
    });
    it('blocks start for insufficient or missing manual allowance',async()=>{
        const {id}=await create();await db.prepare('UPDATE email_campaign_allowance SET remaining=100').run();
        expect((await api('/'+id+'/start','POST')).status).toBe(409);
        await db.prepare('DELETE FROM email_campaign_allowance').run();
        expect((await api('/'+id+'/start','POST')).status).toBe(409);expect(sends).toHaveLength(0);
    });
    it('pauses a running campaign when its allowance expires',async()=>{
        const {id}=await create();await start(id);
        await db.prepare('UPDATE email_campaign_allowance SET valid_until=?').bind(epoch()-1).run();
        expect(await tick(id)).toBeNull();expect((await campaign(id)).status).toBe('paused');
        expect(sends).toHaveLength(0);expect((await batch(id)).first_attempt_at).toBeNull();
    });
    it('limits campaign email volume per day without losing pending recipients',async()=>{
        const {id}=await create();await start(id);
        await db.prepare('UPDATE email_campaign_daily_budget SET emails_reserved=4999').run();
        await tick(id);expect(sends).toHaveLength(0);expect((await batch(id)).status).toBe('pending');
        expect((await campaign(id)).note).toContain('5,000');
        expect(await db.prepare('SELECT remaining FROM email_campaign_allowance').first('remaining')).toBe(50000);
    });
    it('pauses, resumes and only allows one running campaign',async()=>{
        const first=await create(),second=await create();await start(first.id);
        expect((await api('/'+second.id+'/start','POST')).status).toBe(409);
        await api('/'+first.id+'/pause','POST');await tick(first.id);expect(sends).toHaveLength(0);
        await start(first.id);await tick(first.id);expect(sends).toHaveLength(1);
    });
    it('shows failed recipients and retries only failed batches on request',async()=>{
        const {id}=await create();await start(id);providerMode='reject';await tick(id);await tick(id);
        expect((await batch(id)).status).toBe('failed');expect((await campaign(id)).status).toBe('completed');
        providerMode='ok';expect((await api('/'+id+'/retry','POST')).status).toBe(202);await tick(id);
        expect((await batch(id)).status).toBe('accepted');
    });
    it('resumes a reserved batch without needing allowance a second time',async()=>{
        const {id}=await create();await db.prepare('UPDATE email_campaign_allowance SET remaining=104').run();
        await start(id);providerMode='lost';await tick(id);await api('/'+id+'/pause','POST');
        await db.prepare('UPDATE email_campaign_allowance SET valid_until=?').bind(epoch()-1).run();
        providerMode='ok';await start(id);await tick(id);
        expect((await batch(id)).status).toBe('accepted');
        expect(await db.prepare('SELECT remaining FROM email_campaign_allowance').first('remaining')).toBe(100);
    });
    it('moves old failed batches to review instead of restarting unsafe retries',async()=>{
        const {id}=await create();await start(id);providerMode='reject';await tick(id);await tick(id);
        await db.prepare('UPDATE email_campaign_batches SET first_attempt_at=?').bind(epoch()-86400).run();
        expect((await api('/'+id+'/retry','POST')).status).toBe(400);
        expect((await batch(id)).status).toBe('review');expect(sends).toHaveLength(1);
    });
    it('recovers a committed campaign after the initial enqueue fails',async()=>{
        const {id}=await create();queueSend.mockRejectedValueOnce(new Error('Queue unavailable'));
        expect((await api('/'+id+'/start','POST')).status).toBe(202);
        expect((await campaign(id)).status).toBe('running');await recoverEmailCampaigns(testEnv);
        expect(queueSend).toHaveBeenLastCalledWith({campaign_id:id},{delaySeconds:2});
    });
    it('acknowledges only after persisting progress and enqueuing the next batch',async()=>{
        const {id}=await create();await start(id);const ack=vi.fn(),retry=vi.fn();
        await db.prepare('UPDATE email_campaigns SET next_run_at=0').run();
        await handleEmailCampaignQueue({messages:[{body:{campaign_id:id},ack,retry}]} as any,testEnv);
        expect(ack).toHaveBeenCalledOnce();expect(retry).not.toHaveBeenCalled();expect((await batch(id)).status).toBe('accepted');
    });
});

describe('Admin-entered campaign allowance',()=>{
    const resetDate=()=>new Date(Date.now()+30*86400000).toISOString().slice(0,10);
    it('saves an allowance and reports the manual balance without a usage API key',async()=>{
        const response=await api('/allowance','POST',{remaining:1234,reset_date:resetDate()});
        expect(response.status).toBe(200);
        expect((await response.json<any>()).usage).toMatchObject({available:true,source:'manual',monthly:{used:0,limit:1234}});
        expect(sends).toHaveLength(0);
    });
    it.each([-1,50001,1.5,'100'])('rejects invalid allowance %s',async(remaining)=>{
        expect((await api('/allowance','POST',{remaining,reset_date:resetDate()})).status).toBe(400);
    });
    it('rejects expired reset dates',async()=>{
        expect((await api('/allowance','POST',{remaining:1000,reset_date:'2020-01-01'})).status).toBe(400);
    });
    it('prevents changing allowance during a campaign or an in-flight paused batch',async()=>{
        const {id}=await create();await start(id);
        const input={remaining:1000,reset_date:resetDate()};
        expect((await api('/allowance','POST',input)).status).toBe(409);
        await api('/'+id+'/pause','POST');
        await db.prepare('UPDATE email_campaigns SET lease_until=? WHERE id=?').bind(epoch()+120,id).run();
        expect((await api('/allowance','POST',input)).status).toBe(409);
        await db.prepare('UPDATE email_campaigns SET lease_until=0 WHERE id=?').bind(id).run();
        expect((await api('/allowance','POST',input)).status).toBe(200);
    });
});
