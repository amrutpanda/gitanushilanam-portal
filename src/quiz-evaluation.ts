import { ValidationError } from './registration-support';
import { COUNT, SAMPLE, type Attempt } from './quiz-support';
import { correctTiles, MATCH, ORDER } from './quiz-tiles';
import type { Question } from './quiz-questions';

type Answer = number | number[];
function validSelection(value: unknown, index: number) {
    // Keep four-bit A–D masks for ordinary questions and in-flight legacy attempts.
    if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 15;
    const size = index === ORDER ? 8 : index === MATCH ? 4 : 0;
    if (!size || !Array.isArray(value) || value.length !== size ||
        !value.every(id => Number.isInteger(id) && id >= 0 && id <= size)) return false;
    const placed = value.filter(Boolean);
    return new Set(placed).size === placed.length;
}
export function selections(answers: unknown): Answer[] {
    if (!Array.isArray(answers) || answers.length !== COUNT || !answers.every(validSelection)) {
        throw new ValidationError('Invalid quiz selections. Please reload your attempt.');
    }
    return answers;
}

export async function evaluate(db: D1Database, attempt: Attempt, answers: Answer[]) {
    const paper = await db.prepare('SELECT answer_key, questions FROM quiz_papers WHERE exam = ? AND language = ?')
        .bind(SAMPLE, attempt.language).first<{answer_key: string; questions: string}>();
    if (!paper) throw new Error('Missing grading key');
    const key: number[] = JSON.parse(paper.answer_key);
    const questions: Question[] = JSON.parse(paper.questions);
    if (key.length !== COUNT || !key.every(mask => Number.isInteger(mask) && mask > 0 && mask <= 15)) {
        throw new Error('Invalid grading key');
    }
    let score = 0, answered = 0;
    for (const [i, mask] of answers.entries()) {
        if (Array.isArray(mask)) {
            if (mask.some(Boolean)) {
                answered++;
                if (await correctTiles(questions[i], i, attempt, key[i], mask)) score++;
            }
            continue;
        }
        if ((key[i] & (key[i] - 1)) === 0 && (mask & (mask - 1)) !== 0) {
            throw new ValidationError('Select only one option for single-answer questions.');
        }
        if (mask) answered++;
        if (mask === key[i]) score++;
    }
    return { score, total: COUNT, incorrect: answered - score, unanswered: COUNT - answered };
}
