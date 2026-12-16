import type { Question } from './quiz-questions';
import type { Attempt } from './quiz-support';

// Zero-based positions in the immutable demo-v2 paper. The option text and
// grading key stay in D1, including the intentionally unmatched meaning.
export const ORDER = 9;
export const MATCH = 11;
type Context = Pick<Attempt, 'id' | 'language'>;
const stages = (option: string) => option.split('→').map(s => s.trim());
const pairs = (question: Question) => question.options.map(option => option.split('—').map(s => s.trim()));

// A resumed attempt must get the same tile IDs, even on a different device.
// Sorting first makes the input order independent of the original pairings.
async function shuffle(values: string[], seed: string) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
    const result = values.slice().sort();
    for (let i = result.length - 1; i > 0; i--) {
        const j = bytes[i] % (i + 1);
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

export async function tileQuestion(question: Question, index: number, attempt: Context) {
    const hindi = attempt.language === 'hi';
    const seed = attempt.id + ':' + index;
    if (index === ORDER) {
        const choices = question.options.map(stages);
        const terms = new Set(choices[0]);
        if (terms.size !== 8 || terms.has('') ||
            choices.some(list => list.length !== 8 || new Set(list).size !== 8 || list.some(term => !terms.has(term)))) {
            throw new Error('Invalid sequence question');
        }
        return {
            kind: 'sequence' as const,
            text: hindi ? '‘पतन की श्रृंखला’ के आठ चरण सही क्रम में लगाएँ।' : 'Put the eight stages of the “chain of downfall” in order.',
            tiles: await shuffle([...terms], seed)
        };
    }
    if (index === MATCH) {
        const options = pairs(question);
        const terms = options.map(([term]) => term);
        const meanings = options.map(([, meaning]) => meaning);
        if (options.some(pair => pair.length !== 2 || !pair[0] || !pair[1]) ||
            new Set(terms).size !== 4 || new Set(meanings).size !== 4) throw new Error('Invalid matching question');
        return {
            kind: 'match' as const,
            text: hindi ? 'संस्कृत शब्दों का उनके सही अर्थों से मिलान करें।' : 'Match the Sanskrit words with their meanings.',
            terms, tiles: await shuffle(meanings, seed)
        };
    }
    throw new Error('Unknown tile question');
}

export function tilePaper(paper: Question[], attempt: Context) {
    return Promise.all(paper.map((q, i) => i === ORDER || i === MATCH ? tileQuestion(q, i, attempt) : q));
}

export async function correctTiles(question: Question, index: number, attempt: Context, mask: number, answer: number[]) {
    const { tiles } = await tileQuestion(question, index, attempt);
    const expected = index === ORDER
        ? stages(question.options[Math.log2(mask)])
        : pairs(question).map(([, meaning], i) => mask & (1 << i) ? meaning : undefined);
    // The wire uses one-based tile numbers and zero for an empty position.
    return answer.every((id, i) => (id ? tiles[id - 1] : undefined) === expected[i]);
}
