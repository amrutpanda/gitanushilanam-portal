import { ValidationError } from './registration-support';
import { COUNT, SAMPLE, type Attempt } from './quiz-support';

// Four bits represent options A through D. Zero is unanswered. Exact matches earn one point.
export function selections(answers: unknown): number[] {
    if (!Array.isArray(answers) || answers.length !== COUNT ||
        !answers.every(mask => Number.isInteger(mask) && mask >= 0 && mask <= 15)) {
        throw new ValidationError('Invalid quiz selections. Please reload your attempt.');
    }
    return answers;
}

export async function evaluate(db: D1Database, language: Attempt['language'], answers: number[]) {
    const encoded = await db.prepare('SELECT answer_key FROM quiz_papers WHERE exam = ? AND language = ?')
        .bind(SAMPLE, language).first<string>('answer_key');
    if (!encoded) throw new Error('Missing grading key');
    const key: number[] = JSON.parse(encoded);
    if (key.length !== COUNT || !key.every(mask => Number.isInteger(mask) && mask > 0 && mask <= 15)) {
        throw new Error('Invalid grading key');
    }
    let score = 0, answered = 0;
    for (const [i, mask] of answers.entries()) {
        if ((key[i] & (key[i] - 1)) === 0 && (mask & (mask - 1)) !== 0) {
            throw new ValidationError('Select only one option for single-answer questions.');
        }
        if (mask) answered++;
        if (mask === key[i]) score++;
    }
    return { score, total: COUNT, incorrect: answered - score, unanswered: COUNT - answered };
}
