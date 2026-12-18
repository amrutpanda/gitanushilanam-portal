// EDIT THIS DEFAULT to change the official Quiz closing time (India Standard Time).
// Cloudflare's OFFICIAL_EXAM_DEADLINE environment variable, when set, takes precedence.
export const OFFICIAL_EXAM_DEADLINE = '2026-12-20T23:59:59+05:30';
export const OFFICIAL_EXAM_OPENS_AT = '2026-12-18T12:00:00+05:30';

import { Env } from './registration-support';
import { Exam } from './exam-model';

// The original exam settings table caps delivery_ms at 30 seconds. Apply the
// Main Quiz policy here, including to papers issued before this release.
export const MAIN_DELIVERY_MS = 60_000;
export const deliveryMs = (id:string, stored:number) => id==='main-quiz-r1' ? MAIN_DELIVERY_MS : stored;

export function configuredExam(exam: Exam, deadlineOverride?: string): Exam {
    if (exam.id !== 'main-quiz-r1') return exam;
    // Date strings use an explicit zone; never depend on the computer's timezone.
    const raw=deadlineOverride || OFFICIAL_EXAM_DEADLINE;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) throw new Error('Invalid OFFICIAL_EXAM_DEADLINE.');
    const opens=Date.parse(OFFICIAL_EXAM_OPENS_AT), closes=Date.parse(raw)+1000;
    if (!Number.isFinite(closes) || closes<=opens) throw new Error('Official exam closing time must follow its opening.');
    return {...exam,opens_at:opens,closes_at:closes};
}

export async function effectiveExam(env:Env,exam:Exam,local=false) {
    const base=local?exam:configuredExam(exam,env.OFFICIAL_EXAM_DEADLINE);
    const override=await env.QUIZ_DB.prepare('SELECT settings FROM official_exam_settings WHERE exam=?').bind(exam.id).first<{settings:string}>();
    const effective=override?{...base,...JSON.parse(override.settings)} as Exam:base;
    return {...effective,delivery_ms:deliveryMs(effective.id,effective.delivery_ms)};
}
