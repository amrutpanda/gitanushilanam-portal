import { type Env, ValidationError, readRequiredText } from './registration-support';
import { type AdminEmailParticipant, buildResendBatchEmail, findUnknownPlaceholders } from './email';

export const CAMPAIGN_BATCH_SIZE = 25;
export const CAMPAIGN_MAX_RECIPIENTS = 10000;
export const CAMPAIGN_RETRY_WINDOW = 23 * 60 * 60;
export const competitionNames: Record<string, string> = {
    bhagavad_gita_quiz: 'Bhagavad Gita Quiz', shloka_recitation: 'Shloka Recitation',
    animated_bg_video: 'Gita Reel Making', treasure_hunt: 'Treasure Hunt'
};
export interface Campaign {
    id: string; fingerprint: string; audience: string; subject: string; message: string;
    status: 'draft' | 'running' | 'paused' | 'completed'; recipient_count: number; unique_email_count: number;
    created_by: number; created_by_email: string; created_at: number;
    lease_token: string | null; lease_until: number; next_run_at: number; note: string | null;
}
export interface CampaignBatch {
    campaign_id: string; batch_number: number; recipient_count: number; status: string;
    payload: string | null; first_attempt_at: number | null; attempts: number;
}
export interface UsageWindow { used: number; limit: number | null; resets_at: string }
export interface EmailUsage { available: boolean; monthly?: UsageWindow; daily?: UsageWindow; message?: string; source: 'manual'; updated_at?: number }
export const epoch = () => Math.floor(Date.now() / 1000);
export const utcDay = () => new Date().toISOString().slice(0, 10);
export function campaignId(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value)) {
        throw new ValidationError('Invalid campaign ID.');
    }
    return value.toLowerCase();
}
export async function readCampaignBody(request: Request): Promise<Record<string, unknown>> {
    const text = await request.text();
    if (text.length > 50000) throw new ValidationError('The email request is too large.');
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new ValidationError('Please send valid JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Email data must be an object.');
    return body as Record<string, unknown>;
}
export function campaignInput(body: Record<string, unknown>) {
    const id = campaignId(body.request_id), audience = String(body.audience || '');
    if (!['selected', 'all', 'jnv', 'non_jnv', ...Object.keys(competitionNames)].includes(audience)) throw new ValidationError('Choose a valid audience.');
    let ids: number[] = [];
    if (audience === 'selected') {
        if (!Array.isArray(body.registration_ids) || !body.registration_ids.length || body.registration_ids.length > 100 ||
            body.registration_ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new ValidationError('Select between 1 and 100 valid participants.');
        ids = [...new Set(body.registration_ids as number[])].sort((a, b) => a - b);
    }
    const subject = readRequiredText(body.subject, 'Subject', 200), message = readRequiredText(body.message, 'Message', 10000);
    const unknown = findUnknownPlaceholders(subject, message);
    if (unknown.length) throw new ValidationError('Unknown placeholders: ' + unknown.join(', '));
    return { id, audience, ids, subject, message };
}
export async function fingerprint(value: unknown) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

// Each json_object stays within D1's function-argument limit. Freeze every personalized
// field and WhatsApp URL so retries send exactly the same content after participant edits.
export const snapshotSQL = `json_patch(json_object(
    'id',r.id,'name',r.name,'email',r.email,'phone',r.phone,'whatsapp',r.whatsapp,'age',r.age,
    'participant_group',r.participant_group,'institution_organization',r.institution_organization,
    'country',r.country,'state',r.state,'city',r.city,'bhagavad_gita_quiz',r.bhagavad_gita_quiz,
    'shloka_recitation',r.shloka_recitation,'animated_bg_video',r.animated_bg_video,'treasure_hunt',r.treasure_hunt),
    json_object('bhagavad_gita_quiz_link',links.bhagavad_gita_quiz,
    'shloka_recitation_link',COALESCE(links.shloka_recitation,shared.shloka_recitation),
    'animated_bg_video_link',COALESCE(links.animated_bg_video,shared.animated_bg_video),
    'treasure_hunt_link',COALESCE(links.treasure_hunt,shared.treasure_hunt)))`;
export const snapshotFrom = `FROM registrations r
    LEFT JOIN whatsapp_group_links links ON links.participant_group = r.participant_group
    LEFT JOIN (SELECT
        CASE WHEN COUNT(DISTINCT shloka_recitation)=1 THEN MAX(shloka_recitation) END shloka_recitation,
        CASE WHEN COUNT(DISTINCT animated_bg_video)=1 THEN MAX(animated_bg_video) END animated_bg_video,
        CASE WHEN COUNT(DISTINCT treasure_hunt)=1 THEN MAX(treasure_hunt) END treasure_hunt
        FROM whatsapp_group_links) shared ON 1=1`;
export function renderCampaignEmail(snapshot: string, campaign: Pick<Campaign, 'subject' | 'message'>) {
    const participant = JSON.parse(snapshot) as AdminEmailParticipant;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(participant.email)) throw new ValidationError('Invalid email for participant ' + participant.id);
    const email = buildResendBatchEmail(participant, campaign.subject, campaign.message);
    if (Array.from(email.subject).length > 200) throw new ValidationError('Personalized subject is too long for participant ' + participant.id);
    return email;
}
export async function getEmailUsage(env: Env): Promise<EmailUsage> {
    const row=await env.gitanushilanam_db.prepare('SELECT * FROM email_campaign_allowance WHERE id=1')
        .first<{configured:number;remaining:number;valid_until:number;updated_at:number}>();
    if (!row || row.valid_until<=epoch()) return {available:false,source:'manual',message:'Enter your remaining Resend allowance and its next reset date before sending.'};
    const resets_at=new Date(row.valid_until*1000).toISOString();
    return {available:true,source:'manual',updated_at:row.updated_at,
        monthly:{used:row.configured-row.remaining,limit:row.configured,resets_at},daily:{used:0,limit:null,resets_at}};
}
export function quotaAllows(usage: EmailUsage, count: number) {
    return usage.available && [usage.monthly!, usage.daily!].every(w => w.limit === null || w.used + count + 100 <= w.limit);
}
export async function enqueueCampaign(env: Env, id: string, delaySeconds = 2) {
    if (!env.EMAIL_CAMPAIGNS) throw new Error('Email queue is not configured.');
    await env.EMAIL_CAMPAIGNS.send({ campaign_id: id }, { delaySeconds });
}
