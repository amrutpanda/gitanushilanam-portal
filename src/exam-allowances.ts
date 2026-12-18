import { Attempt } from './exam-model';
export interface Allowance { remaining_submissions:number; reopen_incomplete:number; version:number }
export async function examAllowance(db:D1Database,exam:string,participant:string):Promise<Allowance> {
    return await db.prepare('SELECT remaining_submissions,reopen_incomplete,version FROM official_allowances WHERE exam=? AND participant=?')
        .bind(exam,participant).first<Allowance>() || {remaining_submissions:1,reopen_incomplete:0,version:0};
}
export const MAX_RECOVERIES=10;
export async function permitsNewAttempt(db:D1Database,a:Attempt|null,allowance:Allowance):Promise<boolean> {
    if (allowance.remaining_submissions<1) return false;
    if (!a || a.status==='submitted') return true;
    if (a.status!=='incomplete') return false;
    if (allowance.reopen_incomplete===1) return true;
    if (a.exam!=='main-quiz-r1') return false;
    // Starting a replacement archives the prior incomplete paper. Count only
    // consecutive expiries since the last successful submission.
    if (a.attempt_no<=MAX_RECOVERIES) return true;
    const count=await db.prepare(`SELECT COUNT(*) AS n FROM official_attempt_history
        WHERE exam=? AND participant=? AND attempt_no>=? AND attempt_no<? AND status='incomplete'`)
        .bind(a.exam,a.participant,a.attempt_no-MAX_RECOVERIES,a.attempt_no).first<number>('n');
    return count!==null && count<MAX_RECOVERIES;
}
