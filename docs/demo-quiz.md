# Gitanushilanam 2026 demo quiz

The homepage Demo Quiz shortcut goes to `demo-quiz.html`. All participant pages use the same logged-in session. Eligible individual, institute and school registrations share one practice paper per language. Only the question and option text change language. The actual competition has no route or paper in this release.

## Private question import

Keep both source documents in the ignored `exam_questions/` directory of the portal. They contain the answer keys. Use the original filenames from the sample papers.

- `python3 scripts/import_demo_quiz.py check` validates both papers in memory.
- `npx wrangler d1 migrations apply QUIZ_DB --local` initializes local quiz storage.
- `python3 scripts/import_demo_quiz.py local` imports both papers and verifies the saved data.
- For the dedicated Cloudflare database, apply the same migration with `--remote`, then use `python3 scripts/import_demo_quiz.py remote`. The importer refuses to replace an existing paper with different content.

The current exam identifier is `demo-v1`. Give every subsequent set of papers its own version to preserve grading for previously started attempts. Keep actual competition versions, eligibility rules and attempt limits separate.

## Timing and recovery

The Worker records a start and a 20-minute deadline. Each question advances after 60 seconds or on Next. After the first pass, all remaining time is available for review. The browser locks answers at submission or timeout. There is a five-second allowance for the final request to reach the Worker.

The browser keeps an answer draft in tab storage under a random attempt ID. The school login token stays in memory. A refresh requires school login again. Resume returns the active attempt with its original language and deadline. The school inactivity check pauses while the quiz is running and while the final submission is in flight.

The only answer uploads are a ten-minute checkpoint and the final submission. A failed checkpoint is retried. If a device is offline or closed at the deadline, only the last server backup can be graded. Without a backup the attempt is blank. The existing five-minute Worker schedule closes expired attempts, and a subsequent status request also closes them.

## Scoring and verification

Each of the four options corresponds to one bit of a selection mask. Each question earns one point only for an exact match. A checkpoint stores provisional totals privately for expiry recovery. Final submission recalculates the score and closes the attempt once. Results contain only totals. An active attempt can be resumed without increasing the stored attempt number.

Use `npx vitest run test/demo-quiz.spec.ts` for isolated tests. Test fixtures contain synthetic questions and credentials. For the first website and Worker rollout, include the school session migration and secret described in [School participant login](school-registration.md#first-release).
