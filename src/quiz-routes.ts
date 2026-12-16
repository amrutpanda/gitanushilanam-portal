import { type Env, isAllowedOrigin, jsonResponse, ValidationError } from './registration-support';
import { submissionParticipant } from './participant-submission-auth';
import { readSubmissionJson, requestId } from './submission-support';
import { readLanguage, summary, SAMPLE_OPENS_AT, STEP_MS } from './quiz-support';
import { questions } from './quiz-questions';
import { tilePaper } from './quiz-tiles';
import { status, findAttempt, submitAttempt, startAttempt } from './quiz-session';

export async function handleQuiz(request: Request, env: Env): Promise<Response> {
    const reply = (data: object, status = 200) => jsonResponse(request, {
        success: status === 200, server_time: Date.now(), ...data,
    }, status);
    try {
        const route = new URL(request.url).pathname.match(/^\/api\/quiz\/sample\/(status|start|submit)$/u);
        if (!route) return reply({message: 'Quiz not found.'}, 404);
        if (request.method !== 'POST') return reply({message: 'Use POST.'}, 405);
        if (!isAllowedOrigin(request)) return reply({message: 'Request origin is not allowed.'}, 403);
        const received = Date.now();
        const user = await submissionParticipant(request, env);
        if (!user) return reply({message: 'Please log in again.'}, 401);
        if (user.registration_type !== 'school' && user.bhagavad_gita_quiz !== 1) {
            return reply({message: 'You are not registered for the Bhagavad Gita Quiz.'}, 403);
        }
        // Let signed-in participants read the instructions before opening, without creating an attempt.
        if (received < SAMPLE_OPENS_AT) {
            if (route[1] === 'status') return reply({attempt: null, opens_at: SAMPLE_OPENS_AT});
            return reply({message: 'The Sample Quiz opens on 16 December 2026 at 12:00 AM IST.'}, 403);
        }
        const owner = user.registration_type === 'school' ? 'school:' + user.registration_no : 'registration:' + user.id;
        const data = await readSubmissionJson(request);
        const db = env.QUIZ_DB;
        switch (route[1]) {
            case 'status': {
                return reply({attempt: await status(db, owner)});
            }
            case 'start': {
                const language = readLanguage(data.language);
                const paper = await questions(db, language);
                const row = await startAttempt(db, owner, requestId(data.id), language, data.previous);
                if (!row) return reply({message: 'Attempt closed. Please reopen the quiz.'}, 409);
                const current = row.language === language ? paper : await questions(db, row.language);
                // Cached clients still render the original multiple-choice paper.
                return reply({attempt: summary(row), started_at: row.started_at, step_ms: STEP_MS, review_ms: 0,
                    questions: data.tiles === true ? await tilePaper(current, row) : current});
            }
            default: {
                const row = await findAttempt(db, owner);
                if (!row || row.id !== requestId(data.id)) return reply({message: 'Attempt closed or unavailable.'}, 404);
                const result = await submitAttempt(db, owner, row, data.answers, received);
                return result ? reply(result) : reply({message: 'Attempt closed or unavailable.'}, 404);
            }
        }
    } catch (error) {
        if (error instanceof ValidationError) return reply({message: error.message}, 400);
        return reply({message: 'The quiz is temporarily unavailable. Please retry.'}, 503);
    }
}
