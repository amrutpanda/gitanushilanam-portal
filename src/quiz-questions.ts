import { COUNT, DEMO, type Attempt } from './quiz-support';

export interface Question { text: string; options: string[]; multiple: boolean }

// The delivery query never reads the grading key. Allow only these three fields on the wire.
export async function questions(db: D1Database, language: Attempt['language']): Promise<Question[]> {
    const encoded = await db.prepare('SELECT questions FROM quiz_papers WHERE exam = ? AND language = ?')
        .bind(DEMO, language).first<string>('questions');
    if (!encoded) throw new Error('Demo paper unavailable');
    const rows: Question[] = JSON.parse(encoded);
    if (rows.length !== COUNT) throw new Error('Incomplete demo paper');
    return rows.map(({text, options, multiple}) => ({text, options, multiple}));
}
