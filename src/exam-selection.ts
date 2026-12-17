import { Meta, types, quotas } from './exam-model';

// One random seed per draw; no repeated cryptographic calls inside the selection loop.
export function randomSource(): () => number {
    let state = crypto.getRandomValues(new Uint32Array(1))[0];
    return () => {
        state += 0x6D2B79F5;
        let n = state; n = Math.imul(n ^ n >>> 15, n | 1);
        n ^= n + Math.imul(n ^ n >>> 7, n | 61);
        return ((n ^ n >>> 14) >>> 0) / 4294967296;
    };
}
export function shuffle<T>(items: T[], random: () => number): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1)); [out[i],out[j]] = [out[j],out[i]];
    }
    return out;
}
export function difficultyMix(counts: number[], count: number): number[] {
    let best: number[] = [], distance = Infinity;
    for (let e = 0; e <= Math.min(count,counts[0]); e++) for (let m = 0; m <= Math.min(count-e,counts[1]); m++) {
        const h = count-e-m;
        if (h > counts[2]) continue;
        const d = (e-count*.3)**2 + (m-count*.5)**2 + (h-count*.2)**2;
        if (d < distance) { best=[e,m,h]; distance=d; }
    }
    if (!best.length) throw new Error('Question bank cannot satisfy the exact type quotas.');
    return best;
}
export function selectQuestions(bank: Meta[], category: string, random = randomSource()): Meta[] {
    const levels = ['Easy','Medium','Hard'];
    const buckets = types.map(type => levels.map(level => bank.filter(q => q.type===type && q.difficulty===level)));
    const mixes = buckets.map((b,i) => difficultyMix(b.map(x=>x.length),quotas[i]));
    const neededCases = ['MCQ-S','MCQ-M'].filter(t => bank.some(q=>q.type===t && q.case_study));
    // Bounded work: fail closed rather than weakening exact rules or looping indefinitely.
    for (let tryNo=0; tryNo<500; tryNo++) {
        const draw = buckets.flatMap((b,i) => shuffle(b.flatMap((rows,d) => shuffle(rows,random).slice(0,mixes[i][d])),random));
        const ids = new Set(draw.map(q=>q.source_id));
        if (draw.some(q => q.parent_id && !ids.has(q.parent_id))) continue;
        if (category !== 'youth_adult') {
            if (!neededCases.length || neededCases.some(t=>!draw.some(q=>q.type===t && q.case_study))) continue;
            const lessons = new Map<string,number>();
            draw.forEach(q=>lessons.set(q.lesson,(lessons.get(q.lesson)||0)+1));
            if (lessons.size < 6 || [...lessons.values()].some(n=>n>4)) continue;
        }
        // Mix all question types, moving each case and its continuation together.
        const groups = draw.filter(q=>!q.parent_id).map(q=>[
            q, ...draw.filter(child=>child.parent_id===q.source_id)
        ]);
        if (groups.reduce((count,group)=>count+group.length,0)===20) return shuffle(groups,random).flat();
    }
    throw new Error('Unable to draw a valid paper from the configured bank. Please retry.');
}
