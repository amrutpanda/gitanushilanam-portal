import { type Env, isAllowedOrigin, jsonResponse, ValidationError } from './registration-support';
import { submissionParticipant } from './participant-submission-auth';
import { readSubmissionJson, requestId } from './submission-support';
import { readLanguage, summary, STEP_MS, SAVE_MS } from './quiz-support';
import { questions } from './quiz-questions';
import { closeExpired, findAttempt, saveAttempt, startAttempt } from './quiz-session';

export async function handleQuiz(request: Request, env: Env): Promise<Response> {
    const reply = (data: object, status = 200) => jsonResponse(request, {
        success: status === 200, server_time: Date.now(), ...data,
    }, status);
    try {
        const route = new URL(request.url).pathname.match(/^\/api\/quiz\/demo\/(status|start|checkpoint|submit)$/u);
        if (!route) return reply({message: 'Quiz not found.'}, 404);
        if (request.method !== 'POST') return reply({message: 'Use POST.'}, 405);
        if (!isAllowedOrigin(request)) return reply({message: 'Request origin is not allowed.'}, 403);
        const user = await submissionParticipant(request, env);
        if (!user) return reply({message: 'Please log in again.'}, 401);
        if (user.registration_type !== 'school' && user.bhagavad_gita_quiz !== 1) {
            return reply({message: 'You are not registered for the Bhagavad Gita Quiz.'}, 403);
        }
        const owner = user.registration_type === 'school' ? 'school:' + user.registration_no : 'registration:' + user.id;
        const data = await readSubmissionJson(request);
        const received = Date.now(), db = env.QUIZ_DB;
        switch (route[1]) {
            case 'status': {
                const row = await findAttempt(db, owner);
                return reply({attempt: row ? summary(await closeExpired(db, row)) : null});
            }
            case 'start': {
                const language = readLanguage(data.language);
                const paper = await questions(db, language);
                const row = await startAttempt(db, owner, requestId(data.id), language);
                if (row.submitted_at !== null) return reply({attempt: summary(row)});
                return reply({attempt: summary(row), started_at: row.started_at, step_ms: STEP_MS,
                    checkpoint_at: row.started_at + SAVE_MS, saved_at: row.saved_at, next_at: row.next_at,
                    position: row.position, answers: JSON.parse(row.answers),
                    questions: row.language === language ? paper : await questions(db, row.language)});
            }
            default: {
                const row = await findAttempt(db, owner, requestId(data.id));
                if (!row) return reply({message: 'Attempt not found.'}, 404);
                const saved = await saveAttempt(db, owner, row, data, route[1] === 'submit', received);
                return reply({attempt: summary(saved), saved_at: saved.saved_at});
            }
        }
    } catch (error) {
        if (error instanceof ValidationError) return reply({message: error.message}, 400);
        return reply({message: 'The quiz is temporarily unavailable. Please retry.'}, 503);
    }
}
