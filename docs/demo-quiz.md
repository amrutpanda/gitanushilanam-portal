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

Answers stay in this browser tab until manual or automatic submission. There is no intermediate answer upload. Keep the tab open and stay connected. If submission does not reach the server before the delivery window closes, no result is available. The five-minute Worker schedule cleans up expired session metadata only.

## Scoring and verification

The Worker awards one point for an exact match and zero otherwise. It scores selections in memory at submission and returns totals once. The database stores no participant selections or scores. Starting an attempt creates a temporary timing record and increments a participant counter. Resuming keeps that count unchanged. Submission or expiry removes the timing record, leaving only the count.

Use `npx vitest run test/demo-quiz.spec.ts` for isolated tests. Test fixtures contain synthetic questions and credentials. For the first website and Worker rollout, include the school session migration and secret described in [School participant login](school-registration.md#first-release).
