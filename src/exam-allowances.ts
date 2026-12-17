import { Attempt } from './exam-model';
export interface Allowance { remaining_submissions:number; reopen_incomplete:number; version:number }
export async function examAllowance(db:D1Database,exam:string,participant:string):Promise<Allowance> {
    return await db.prepare('SELECT remaining_submissions,reopen_incomplete,version FROM official_allowances WHERE exam=? AND participant=?')
        .bind(exam,participant).first<Allowance>() || {remaining_submissions:1,reopen_incomplete:0,version:0};
}
export function permitsNewAttempt(a:Attempt|null,allowance:Allowance):boolean {
    return allowance.remaining_submissions>0 && (!a || a.status==='submitted' || a.status==='incomplete' && allowance.reopen_incomplete===1);
}
