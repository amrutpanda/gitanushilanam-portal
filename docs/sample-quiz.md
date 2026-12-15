# Gitanushilanam 2026 Sample Quiz

The homepage Sample Quiz shortcut goes to `sample-quiz.html`. After login, eligible participants see a personal greeting and the quiz instructions. On the other participant pages, the Sample Quiz button opens the same instructions. Choosing Hindi switches the greeting, instructions, start controls, questions and options to Hindi. The timer starts only when the participant starts a new quiz. Eligible individual, institute and school registrations share one practice paper per language. The actual competition has no route or paper in this release.

## Private question import

Keep both source documents in the ignored `exam_questions/` directory of the portal. They contain the answer keys. Use the original filenames from the sample papers.

- `python3 scripts/import_sample_quiz.py check` validates both papers in memory.
- `npx wrangler d1 migrations apply QUIZ_DB --local` initializes local quiz storage.
- `python3 scripts/import_sample_quiz.py local` imports both papers and verifies the saved data.
- For the dedicated Cloudflare database, apply the same migration with `--remote`, then use `python3 scripts/import_sample_quiz.py remote`. The importer refuses to replace an existing paper with different content.

The importer keeps question text as supplied in the two Word files, including any selection hints. The internal exam identifier is `demo-v2`. Give every subsequent set of papers its own version to preserve grading for previously started attempts. Keep actual competition versions, eligibility rules and attempt limits separate.

## Timing and recovery

The Sample Quiz opens on 16 December 2026 at 12:00 AM IST (15 December at 18:30 UTC) with no closing date. Before opening, eligible participants can sign in and read instructions in either language. The Worker uses its own clock to block starts and submissions. The page checks availability again at opening without starting the timer or counting an attempt.

The Worker sets a fixed deadline 15 minutes after Start. The overall countdown always shows the time remaining until that deadline. For example, pressing Next 10 seconds into the quiz leaves 14 minutes 50 seconds on the overall clock. Each new question gets up to 60 seconds. Advancing is one-way and sends no network request.

Participants can submit early. The browser advances automatically when a question times out and submits directly when question 15 expires or the overall deadline arrives, whichever comes first. There is no review period. The five-second delivery allowance only covers the final request in transit. It adds no time to the clock.

The browser keeps an answer draft in tab storage under a random attempt ID. The school login token stays in memory. A refresh requires school login again. Resume returns the active attempt with its original language and deadline. The school inactivity check pauses while the quiz is running and while the final submission is in flight.

Answers stay in this browser tab until manual or automatic submission. There is no intermediate answer upload. Keep the tab open and stay connected. If submission does not reach the server before the delivery window closes, no result is available. The five-minute Worker schedule cleans up expired session metadata only.

## Scoring and verification

The Worker awards one point for an exact match and zero otherwise. It scores selections in memory at submission and returns totals once. The database stores no participant selections or scores. Starting an attempt creates a temporary timing record and increments a participant counter. Resuming keeps that count unchanged. Submission or expiry removes the timing record, leaving only the count.

Use `npx vitest run test/sample-quiz.spec.ts` for isolated tests. Test fixtures contain synthetic questions and credentials. For the first website and Worker rollout, include the school session migration and secret described in [School participant login](school-registration.md#first-release).
