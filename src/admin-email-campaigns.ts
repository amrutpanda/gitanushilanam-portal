import { type Env, ValidationError, jsonResponse, isAllowedOrigin } from './registration-support';
import { navodayaIds } from './navodaya';
import { type Campaign, CAMPAIGN_BATCH_SIZE, CAMPAIGN_MAX_RECIPIENTS, campaignId, campaignInput,
    readCampaignBody, fingerprint, snapshotSQL, snapshotFrom, renderCampaignEmail,
    epoch, utcDay, getEmailUsage, quotaAllows, enqueueCampaign } from './email-campaign-support';

type Authorizer = (request: Request, env: Env) => Promise<{ admin_id: number; email: string; role: string } | Response>;
const summaries = `SELECT c.id,c.audience,c.subject,c.status,c.created_at,c.created_by_email,
    c.recipient_count,c.unique_email_count,c.note,c.next_run_at,
    COALESCE((SELECT SUM(recipient_count) FROM email_campaign_batches b WHERE b.campaign_id=c.id AND b.status='accepted'),0) accepted,
    COALESCE((SELECT SUM(recipient_count) FROM email_campaign_batches b WHERE b.campaign_id=c.id AND b.status='failed'),0) failed,
    COALESCE((SELECT SUM(recipient_count) FROM email_campaign_batches b WHERE b.campaign_id=c.id AND b.status='review'),0) review
    FROM email_campaigns c`;

export async function handleEmailCampaigns(request: Request, env: Env, authorize: Authorizer): Promise<Response> {
    if (!isAllowedOrigin(request)) return jsonResponse(request, { success: false, message: 'Request origin is not allowed.' }, 403);
    const admin = await authorize(request, env);
    if (admin instanceof Response) return admin;
    const db = env.gitanushilanam_db, url = new URL(request.url), path = url.pathname.replace('/admin/api/email-campaigns', '');
    const audit = (id: string, action: string) => db.prepare(`INSERT INTO admin_audit_log
        (admin_id,admin_email,admin_role,action,entity_type,entity_id) VALUES (?,?,?,?, 'email_campaign',?)`)
        .bind(admin.admin_id, admin.email, admin.role, action, id);
    try {
        if (request.method === 'GET' && path === '/usage') return jsonResponse(request, { success: true, usage: await getEmailUsage(env) });
        if (request.method === 'POST' && path === '/allowance') {
            const body=await readCampaignBody(request), remaining=body.remaining;
            const date=String(body.reset_date||''), reset=Date.parse(date+'T00:00:00Z')/1000;
            if (!Number.isSafeInteger(remaining) || Number(remaining)<0 || Number(remaining)>50000 ||
                !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(reset) || reset<=epoch() || reset>epoch()+62*86400 ||
                new Date(reset*1000).toISOString().slice(0,10)!==date) {
                throw new ValidationError('Enter an allowance from 0 to 50,000 and a future reset date within 62 days.');
            }
            const result=await db.prepare(`INSERT INTO email_campaign_allowance(id,configured,remaining,valid_until,updated_at,updated_by)
                SELECT 1,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM email_campaigns WHERE status='running' OR lease_until>?)
                ON CONFLICT(id) DO UPDATE SET configured=excluded.configured,remaining=excluded.remaining,
                    valid_until=excluded.valid_until,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
                .bind(remaining,remaining,reset,epoch(),admin.admin_id,epoch()).run();
            if (!result.meta.changes) return jsonResponse(request,{success:false,message:'Pause the running campaign and let its current batch finish before updating the allowance.'},409);
            await audit('allowance','email_campaign_allowance_updated').run();
            return jsonResponse(request,{success:true,usage:await getEmailUsage(env)});
        }
        if (request.method === 'GET' && path === '') {
            const rows = await db.prepare(summaries + ' ORDER BY c.created_at DESC,c.id DESC LIMIT 20').all();
            return jsonResponse(request, { success: true, campaigns: rows.results });
        }
        if (request.method === 'POST' && path === '') {
            const input = campaignInput(await readCampaignBody(request));
            // Long or placeholder-heavy templates use smaller batches to bound rendering work.
            const batchSize = input.message.length > 2000 || (input.message.match(/\{\{/g)?.length || 0) > 20 ? 5 : CAMPAIGN_BATCH_SIZE;
            const hash = await fingerprint(input);
            const existing = await db.prepare('SELECT id,fingerprint FROM email_campaigns WHERE id=?').bind(input.id).first<Campaign>();
            if (existing) {
                if (existing.fingerprint !== hash) return jsonResponse(request, { success: false, message: 'This request ID belongs to different email content.' }, 409);
                return jsonResponse(request, { success: true, campaign_id: existing.id });
            }
            // Bind selected IDs as one JSON value; D1 permits at most 100 bound parameters.
            const where = input.audience === 'selected' ? 'r.id IN (SELECT value FROM json_each(?))'
                : input.audience === 'jnv' ? `r.id IN (${navodayaIds})`
                : input.audience === 'non_jnv' ? `r.id NOT IN (${navodayaIds})`
                : input.audience === 'all' ? '1=1' : `r.${input.audience}=1`;
            const values = input.audience === 'selected' ? [JSON.stringify(input.ids)] : [];
            const count = await db.prepare(`SELECT COUNT(*) n FROM registrations r WHERE ${where}`).bind(...values).first<number>('n');
            if (!count) throw new ValidationError('No participants match this audience.');
            if (count > CAMPAIGN_MAX_RECIPIENTS) throw new ValidationError('Use a smaller audience: campaigns support up to 10,000 participants.');
            if (input.audience === 'selected' && count !== input.ids.length) throw new ValidationError('A selected participant no longer exists. Refresh the table.');
            try {
                await db.batch([
                    db.prepare(`INSERT INTO email_campaigns(id,fingerprint,audience,subject,message,created_by,created_by_email,created_at)
                        VALUES(?,?,?,?,?,?,?,?)`).bind(input.id,hash,input.audience,input.subject,input.message,admin.admin_id,admin.email,epoch()),
                    db.prepare(`INSERT INTO email_campaign_recipients(campaign_id,registration_id,batch_number,email,snapshot)
                        SELECT ?,r.id,CAST((ROW_NUMBER() OVER (ORDER BY r.id)-1)/${batchSize} AS INTEGER),r.email,${snapshotSQL}
                        ${snapshotFrom} WHERE ${where}`).bind(input.id,...values),
                    db.prepare(`UPDATE email_campaigns SET recipient_count=(SELECT COUNT(*) FROM email_campaign_recipients WHERE campaign_id=?),
                        unique_email_count=(SELECT COUNT(DISTINCT lower(trim(email))) FROM email_campaign_recipients WHERE campaign_id=?) WHERE id=?`)
                        .bind(input.id,input.id,input.id),
                    db.prepare(`INSERT INTO email_campaign_daily_budget(day,recipients_created)
                        SELECT ?,recipient_count FROM email_campaigns WHERE id=?
                        ON CONFLICT(day) DO UPDATE SET recipients_created=recipients_created+excluded.recipients_created`).bind(utcDay(),input.id),
                    db.prepare(`INSERT INTO email_campaign_batches(campaign_id,batch_number,recipient_count)
                        SELECT campaign_id,batch_number,COUNT(*) FROM email_campaign_recipients WHERE campaign_id=? GROUP BY batch_number`).bind(input.id),
                    audit(input.id,'email_campaign_created')
                ]);
            } catch (error) {
                const raced = await db.prepare('SELECT fingerprint FROM email_campaigns WHERE id=?').bind(input.id).first<string>('fingerprint');
                if (raced === hash) return jsonResponse(request,{success:true,campaign_id:input.id});
                if (String(error).includes('CHECK constraint')) return jsonResponse(request,{success:false,
                    message:'The daily campaign preparation allowance is reached. Reuse an existing draft or try tomorrow (UTC).'},429);
                throw error;
            }
            return jsonResponse(request,{success:true,campaign_id:input.id},201);
        }
        const match = path.match(/^\/([^/]+)(?:\/(start|pause|retry))?$/);
        if (!match) return jsonResponse(request,{success:false,message:'Not found.'},404);
        const id = campaignId(match[1]);
        const campaign = await db.prepare('SELECT * FROM email_campaigns WHERE id=?').bind(id).first<Campaign>();
        if (!campaign) return jsonResponse(request,{success:false,message:'Campaign not found.'},404);
        if (request.method === 'GET' && !match[2]) {
            const page = Math.max(1,Math.min(400,Number.parseInt(url.searchParams.get('page') || '1',10)||1));
            const [summary, recipients] = await db.batch([
                db.prepare(summaries+' WHERE c.id=?').bind(id),
                db.prepare(`SELECT r.registration_id,r.email,json_extract(r.snapshot,'$.name') name,b.status,b.error,
                    b.batch_number,b.provider_ids,b.accepted_at FROM email_campaign_recipients r
                    JOIN email_campaign_batches b ON b.campaign_id=r.campaign_id AND b.batch_number=r.batch_number
                    WHERE r.campaign_id=? ORDER BY r.registration_id LIMIT 25 OFFSET ?`).bind(id,(page-1)*25)
            ]);
            const sample = await db.prepare('SELECT snapshot FROM email_campaign_recipients WHERE campaign_id=? ORDER BY registration_id LIMIT 1')
                .bind(id).first<string>('snapshot');
            let preview: { subject: string; html: string; text: string } | null = null, previewError: string | null = null;
            try { if (sample) { const email = renderCampaignEmail(sample,campaign); preview={subject:email.subject,html:email.html,text:email.text}; } }
            catch (e) { previewError = e instanceof Error ? e.message : 'Unable to preview this email.'; }
            return jsonResponse(request,{success:true,campaign:summary.results[0],recipients:recipients.results,
                page,total_pages:Math.ceil(campaign.recipient_count/25),preview,preview_error:previewError});
        }
        if (request.method === 'POST' && match[2] === 'pause') {
            await db.batch([db.prepare("UPDATE email_campaigns SET status='paused',note='Paused by administrator.' WHERE id=? AND status='running'").bind(id),audit(id,'email_campaign_paused')]);
            return jsonResponse(request,{success:true});
        }
        if (request.method === 'POST' && ['start','retry'].includes(match[2])) {
            if (!env.EMAIL_CAMPAIGNS || !env.RESEND_API_KEY) return jsonResponse(request,{success:false,message:'Email queue or sender is not configured.'},503);
            if (match[2] === 'start' && campaign.status === 'completed') throw new ValidationError('This campaign is complete.');
            if (match[2] === 'retry') {
                await db.prepare(`UPDATE email_campaign_batches SET status='review',error='The safe retry window has passed. Check delivery in Resend before sending again.'
                    WHERE campaign_id=? AND status='failed' AND first_attempt_at<=?`).bind(id,epoch()-23*3600).run();
            }
            const usage = await getEmailUsage(env);
            const eligibleStatuses=match[2]==='retry' ? "('pending','sending','failed')" : "('pending','sending')";
            const totals = await db.prepare(`SELECT COALESCE(SUM(recipient_count),0) total,
                COALESCE(SUM(CASE WHEN first_attempt_at IS NULL THEN recipient_count ELSE 0 END),0) unreserved
                FROM email_campaign_batches WHERE campaign_id=? AND status IN ${eligibleStatuses}`)
                .bind(id).first<{total:number;unreserved:number}>();
            if (!totals?.total) throw new ValidationError('No eligible recipients to send. Use Retry failed for failed entries; entries needing review are never automatically resent.');
            if (totals.unreserved && !quotaAllows(usage,totals.unreserved)) return jsonResponse(request,{success:false,message:usage.message || 'Insufficient campaign allowance, including a 100-email reserve for registrations.'},409);
            const statements: D1PreparedStatement[] = [];
            if (match[2] === 'retry') statements.push(db.prepare(`UPDATE email_campaign_batches SET status='pending',attempts=0,error=NULL
                WHERE campaign_id=? AND status='failed' AND (first_attempt_at IS NULL OR first_attempt_at>?)`).bind(id,epoch()-23*3600));
            statements.push(db.prepare("UPDATE email_campaigns SET status='running',next_run_at=?,note=NULL WHERE id=?").bind(epoch(),id),audit(id,'email_campaign_'+match[2]));
            try { await db.batch(statements); }
            catch (e) {
                if (String(e).includes('UNIQUE')) return jsonResponse(request,{success:false,message:'Another campaign is running. Pause it or wait for completion.'},409);
                throw e;
            }
            // If enqueue fails, the persisted running campaign is recovered by the scheduled handler.
            try { await enqueueCampaign(env,id); } catch { return jsonResponse(request,{success:true,message:'Campaign saved. Background recovery will resume sending shortly.'},202); }
            return jsonResponse(request,{success:true},202);
        }
        return jsonResponse(request,{success:false,message:'Method not allowed.'},405);
    } catch (e) {
        if (e instanceof ValidationError) return jsonResponse(request,{success:false,message:e.message},400);
        console.error('Email campaign request failed', e instanceof Error ? e.message : 'unknown');
        return jsonResponse(request,{success:false,message:'Unable to process this campaign. Your saved progress is retained.'},500);
    }
}
