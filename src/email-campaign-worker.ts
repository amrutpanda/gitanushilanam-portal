import { type Env, ValidationError } from './registration-support';
import { type ResendBatchEmail } from './email';
import { type Campaign, type CampaignBatch, CAMPAIGN_RETRY_WINDOW, epoch, utcDay,
    getEmailUsage, quotaAllows, enqueueCampaign, renderCampaignEmail } from './email-campaign-support';

export interface EmailCampaignMessage { campaign_id: string }

class SendError extends Error {
    constructor(message: string, readonly status: number, readonly retryAfter = 30) { super(message); }
}
async function sendBatch(env: Env, campaignId: string, batch: CampaignBatch): Promise<string[]> {
    let response: Response;
    try {
        response = await fetch('https://api.resend.com/emails/batch', {
            method:'POST', headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json',
                'Idempotency-Key':`campaign-${campaignId}-${batch.batch_number}`},
            body:batch.payload!, signal:AbortSignal.timeout(15000)
        });
    } catch { throw new SendError('Email service connection interrupted; awaiting safe retry.',502); }
    let result: { data?: {id:string}[]; message?:string } = {};
    try { result = await response.json(); } catch { /* An ambiguous result is retried with the same payload and key. */ }
    if (!response.ok) throw new SendError(result.message || 'Email service rejected the batch.',response.status,
        Math.max(10,Math.min(3600,Number(response.headers.get('Retry-After'))||30)));
    if (!Array.isArray(result.data) || result.data.length !== batch.recipient_count || result.data.some(e=>typeof e.id !== 'string' || !e.id)) {
        throw new SendError('Email service response could not be confirmed; awaiting safe retry.',502);
    }
    return result.data.map(e=>e.id);
}

// One queue delivery handles one small, immutable email batch. No long loop or browser dependency.
export async function processEmailCampaign(env: Env, id: string): Promise<number | null> {
    const db=env.gitanushilanam_db, now=epoch(), token=crypto.randomUUID();
    const campaign=await db.prepare(`UPDATE email_campaigns SET lease_token=?,lease_until=?
        WHERE id=? AND status='running' AND lease_until<=? AND next_run_at<=? RETURNING *`)
        .bind(token,now+120,id,now,now).first<Campaign>();
    if (!campaign) return null;
    const release = async (delay:number, note:string|null=null) => {
        await db.prepare('UPDATE email_campaigns SET lease_token=NULL,lease_until=0,next_run_at=?,note=? WHERE id=? AND lease_token=?')
            .bind(epoch()+delay,note,id,token).run();
        return delay;
    };
    let batch: CampaignBatch|null=null;
    try {
        batch=await db.prepare(`SELECT * FROM email_campaign_batches WHERE campaign_id=? AND status IN ('pending','sending')
            ORDER BY batch_number LIMIT 1`).bind(id).first<CampaignBatch>();
        if (!batch) {
            await db.prepare("UPDATE email_campaigns SET status='completed',lease_token=NULL,lease_until=0,note='Processing complete. Accepted means handed to Resend, not confirmed inbox delivery.' WHERE id=? AND lease_token=? AND status='running'")
                .bind(id,token).run();
            return null;
        }
        if (batch.first_attempt_at !== null && now-batch.first_attempt_at>=CAMPAIGN_RETRY_WINDOW) {
            await db.prepare("UPDATE email_campaign_batches SET status='review',error='Delivery could not be confirmed within the safe retry window. Check Resend before sending again.' WHERE campaign_id=? AND batch_number=?")
                .bind(id,batch.batch_number).run();
            return await release(2);
        }
        const usage=await getEmailUsage(env);
        // A previously attempted batch has already reserved its allowance. Reconcile the
        // same provider request without requiring or debiting that allowance a second time.
        if (batch.first_attempt_at===null && !quotaAllows(usage,batch.recipient_count)) {
            const note=usage.message || 'Allowance exhausted. Update the remaining quota from Resend, then resume. A 100-email reserve is kept.';
            await db.prepare("UPDATE email_campaigns SET status='paused',note=? WHERE id=? AND lease_token=?").bind(note,id,token).run();
            await release(0,note);return null;
        }
        if (!batch.payload) {
            const rows=await db.prepare('SELECT snapshot FROM email_campaign_recipients WHERE campaign_id=? AND batch_number=? ORDER BY registration_id')
                .bind(id,batch.batch_number).all<{snapshot:string}>();
            const emails:ResendBatchEmail[]=rows.results.map(row=>renderCampaignEmail(row.snapshot,campaign));
            batch.payload=JSON.stringify(emails);
            if (new TextEncoder().encode(batch.payload).byteLength>1500000) throw new ValidationError('Personalized message is too large. Create a campaign with a shorter message.');
        }
        // Pause may arrive while rendering or checking usage. An already-started provider request
        // can finish, but the next batch must never start after a pause.
        const allowed=await db.prepare("SELECT id FROM email_campaigns WHERE id=? AND status='running' AND lease_token=? AND lease_until>?")
            .bind(id,token,epoch()).first();
        if (!allowed) { await release(2); return null; }
        const writes:D1PreparedStatement[]=[];
        if (batch.first_attempt_at===null) writes.push(
            db.prepare(`INSERT INTO email_campaign_daily_budget(day,emails_reserved) VALUES (?,?)
                ON CONFLICT(day) DO UPDATE SET emails_reserved=emails_reserved+excluded.emails_reserved`).bind(utcDay(),batch.recipient_count),
            db.prepare(`UPDATE email_campaign_allowance SET remaining=CASE WHEN remaining-?>=100 AND valid_until>?
                THEN remaining-? ELSE -1 END WHERE id=1`).bind(batch.recipient_count,epoch(),batch.recipient_count));
        writes.push(db.prepare(`UPDATE email_campaign_batches SET payload=?,status='sending',first_attempt_at=COALESCE(first_attempt_at,?),attempts=attempts+1
            WHERE campaign_id=? AND batch_number=?`).bind(batch.payload,epoch(),id,batch.batch_number));
        try { await db.batch(writes); }
        catch (e) {
            if (String(e).includes('CHECK constraint')) {
                const currentUsage=await getEmailUsage(env);
                if (!quotaAllows(currentUsage,batch.recipient_count)) {
                    const note=currentUsage.message || 'Campaign allowance exhausted. Update it from Resend before resuming.';
                    await db.prepare("UPDATE email_campaigns SET status='paused' WHERE id=? AND lease_token=?").bind(id,token).run();
                    await release(0,note);return null;
                }
                const tomorrow=Math.floor(Date.now()/86400000+1)*86400;
                return await release(Math.max(60,tomorrow-epoch()),'Daily campaign allowance reached (5,000 emails). Resumes after midnight UTC.');
            }
            throw e;
        }
        const ids=await sendBatch(env,id,batch);
        await db.prepare("UPDATE email_campaign_batches SET status='accepted',provider_ids=?,accepted_at=?,error=NULL WHERE campaign_id=? AND batch_number=?")
            .bind(JSON.stringify(ids),epoch(),id,batch.batch_number).run();
        return await release(2);
    } catch (e) {
        if (batch && (e instanceof SendError || e instanceof ValidationError)) {
            const permanent=e instanceof ValidationError || (e.status>=400 && e.status<500 && ![408,409,429].includes(e.status));
            const exhausted=batch.attempts>=7;
            await db.prepare('UPDATE email_campaign_batches SET status=?,error=? WHERE campaign_id=? AND batch_number=?')
                .bind(permanent || exhausted ? 'failed' : 'sending',e.message.slice(0,600),id,batch.batch_number).run();
            if (e instanceof SendError && [401,403,402].includes(e.status)) {
                await db.prepare("UPDATE email_campaigns SET status='paused',note=? WHERE id=? AND lease_token=?")
                    .bind('Email provider configuration or quota needs attention: '+e.message.slice(0,400),id,token).run();
                await release(0,'Email provider configuration or quota needs attention: '+e.message.slice(0,400));return null;
            }
            if (exhausted && !permanent) {
                await db.prepare("UPDATE email_campaigns SET status='paused' WHERE id=? AND lease_token=?").bind(id,token).run();
                await release(0,'Paused after repeated email-service failures. Check Resend before using Retry failed.');return null;
            }
            return await release(permanent || exhausted ? 2 : Math.max(e instanceof SendError?e.retryAfter:30,Math.min(900,15*2**batch.attempts)),
                permanent || exhausted ? 'Some entries need attention; see campaign details.' : 'Retrying a temporary email-service problem.');
        }
        // D1 outages may happen after Resend accepted a batch. Persisted first_attempt_at and
        // payload allow recovery without manufacturing a new idempotency key.
        try { await release(60,'Temporary processing interruption. Saved progress will resume.'); } catch { /* lease expires */ }
        throw e;
    }
}

export async function handleEmailCampaignQueue(messages: MessageBatch<EmailCampaignMessage>,env:Env) {
    for (const message of messages.messages) {
        try {
            if (!message.body || typeof message.body.campaign_id !== 'string') { message.ack(); continue; }
            const delay=await processEmailCampaign(env,message.body.campaign_id);
            if (delay!==null) await enqueueCampaign(env,message.body.campaign_id,Math.min(delay,86400));
            message.ack();
        } catch { message.retry({delaySeconds:60}); }
    }
}

// Recovers a committed campaign after enqueue failure, expired Queue messages, or Worker interruption.
// It only wakes the running campaign; it never sends emails inside a Cron invocation.
export async function recoverEmailCampaigns(env:Env) {
    const row=await env.gitanushilanam_db.prepare(`SELECT id FROM email_campaigns
        WHERE status='running' AND next_run_at<=? AND lease_until<=? LIMIT 1`).bind(epoch(),epoch()).first<{id:string}>();
    if (row) await enqueueCampaign(env,row.id);
}
