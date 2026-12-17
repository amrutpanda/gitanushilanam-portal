import { Answer, Assigned, Assignment, isTiles } from './exam-model';
import { ValidationError } from './registration-support';

const bytes = (value: ArrayBuffer | number[]) => new Uint8Array(value);
export const packAssignment = (value: Assignment): number[] => [...new TextEncoder().encode(JSON.stringify(value))];
export function unpackAssignment(blob: ArrayBuffer | number[]): Assignment {
    const value = JSON.parse(new TextDecoder().decode(bytes(blob))) as Assignment;
    if (value.version!==1 || value.questions.length!==20) throw new Error('Unsupported assigned paper.');
    return value;
}
export function validateAnswer(value: unknown, q: Assigned): value is Answer {
    if (isTiles(q)) return value===0 || Array.isArray(value) && value.length===q.size &&
        value.every((id,i)=>Number.isInteger(id) && id>=0 && id<=q.size && (!id || value.indexOf(id)===i));
    return typeof value==='number' && Number.isInteger(value) && value>=0 && value < 2**q.size &&
        (q.type==='MCQ-M' || !(value & (value-1)));
}
function remap(answer: Answer, order: number[]): Answer {
    if (Array.isArray(answer)) return answer.map(id=>id ? order[id-1] : 0);
    return order.reduce((mask,id,i)=>mask | (answer & (1<<i) ? 1<<(id-1) : 0),0);
}
export function stableAnswer(answer: Answer, q: Assigned): Answer { return remap(answer,q.order); }
export function displayedAnswer(answer: Answer, q: Assigned): Answer {
    return remap(answer,Array.from({length:q.size},(_,i)=>q.order.indexOf(i+1)+1));
}
export function encodeResponses(assignment: Assignment, input: unknown): number[] {
    if (!Array.isArray(input) || input.length!==assignment.questions.length) throw new ValidationError('Incomplete response format.');
    const result = [1,0,input.length];
    assignment.questions.forEach((q,i)=>{
        if (!validateAnswer(input[i],q)) throw new ValidationError('Invalid answer at question '+(i+1)+'.');
        const answer = stableAnswer(input[i],q);
        let payload: number[];
        if (isTiles(q)) {
            const ids = Array.isArray(answer) ? answer : Array(q.size).fill(0);
            payload = [];
            if (q.size>15) payload=ids;
            else for (let j=0;j<ids.length;j+=2) payload.push((ids[j]<<4)|(ids[j+1]||0));
        } else payload=[answer as number];
        const type = q.type==='Arrange'?4:q.type==='Match'?3:q.type==='MCQ-M'?2:1;
        result.push(3+payload.length,q.id>>8,q.id&255,type,...payload);
    });
    return result;
}
export function decodeResponses(assignment: Assignment, blob: ArrayBuffer | number[]): Answer[] {
    const data=bytes(blob); let offset=3;
    if (data[0]!==1 || ((data[1]<<8)|data[2])!==assignment.questions.length) throw new Error('Invalid response header.');
    const result = assignment.questions.map(q=>{
        const size=data[offset++], end=offset+size;
        const type=q.type==='Arrange'?4:q.type==='Match'?3:q.type==='MCQ-M'?2:1;
        const expected=3+(isTiles(q)?q.size>15?q.size:Math.ceil(q.size/2):1);
        if (size!==expected || end>data.length || ((data[offset]<<8)|data[offset+1])!==q.id || data[offset+2]!==type) throw new Error('Invalid response record.');
        offset+=3;
        const answer: Answer = isTiles(q) ? Array.from({length:q.size},(_,i)=>q.size>15?data[offset+i]:(data[offset+(i>>1)]>>(i%2?0:4))&15) : data[offset];
        offset=end;
        if (!validateAnswer(answer,q)) throw new Error('Invalid stored response.');
        return displayedAnswer(answer,q);
    });
    if (offset!==data.length) throw new Error('Unexpected trailing response data.');
    return result;
}
