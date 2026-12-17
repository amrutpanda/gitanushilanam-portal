# Official exam local verification

The organizer approved production deployment on 18 December 2026 IST after local verification and complete database backups. The release is live; see [office handoff](Office-Exam-Handoff.md). The commands below remain an isolated local preview and must never be used as the production entry point.

## Open the preview

- Main Quiz: <http://127.0.0.1:5500/main-quiz.html>
- Treasure Hunt: <http://127.0.0.1:5500/treasure-hunt-exam.html> (page and shared routes available; no Treasure Hunt bank supplied, so Start is unavailable).
- Local Worker: <http://127.0.0.1:8787>.
- Test accounts use the normal Main Quiz page. See `review_accounts/Reviewer_Access.txt` and [test account setup](Exam-Reviewer-Access.md).
- Competition Management: <http://127.0.0.1:5500/admin-competitions.html>; local administrator access is in `review_accounts/Organizer_Only.txt`.

These accounts are synthetic and work only with the local preview harness:

| Category | Email | Phone / school Login ID |
| --- | --- | --- |
| Junior | `junior@example.test` | `9876543210`, India +91 |
| Senior | `senior@example.test` | `9876543210`, India +91 |
| Youth / Adult | `adult@example.test` | `9876543210`, India +91 |
| School student, Senior | `school@example.test` | `1000000000000001` |
| Postponed Sub Junior | `subjunior@example.test` | `9876543210`, India +91 |

The local preview accepts these accounts without Turnstile. The production entry point never imports that harness and continues using the existing verified participant login. School IDs remain 16-digit strings; the 10-digit internal registration number is not a login credential. No real participant data or production secrets are copied into the preview.

## Start or restart locally

From the portal repository:

```bash
python3 scripts/seed_exam_preview.py
python3 scripts/prepare_exam_test_accounts.py
python3 scripts/seed_competition_preview.py
npx wrangler dev --config dev/wrangler.exam.jsonc --local --persist-to .wrangler/exam-preview
```

In another terminal, serve the website repository:

```bash
python3 -m http.server 5500 --bind 127.0.0.1 --directory /home/amrut/Files/gswebsite2026/gitanushilanam2026
```

Adjust only the website directory on another computer. Use `127.0.0.1` consistently when testing refresh or tab ownership. The local configuration uses synthetic database IDs and a separate `.wrangler/exam-preview` directory. It has no production routes, credentials, queues or scheduled tasks. Never deploy `dev/exam-worker.ts` or its configuration.

A normal candidate has one submission by default; the four test accounts start with ten. Change individual allowances through Competition Management. To deliberately erase all isolated local attempt history:

```bash
python3 scripts/seed_exam_preview.py --reset-attempts
```

This deletes attempts, submission history, allowances and results only in the isolated preview database. It does not reset production or existing practice data. Close old preview tabs and log in again afterwards.

## Opening and deadline

`src/exam-config.ts` contains the settings at the beginning of the file:

```ts
export const OFFICIAL_EXAM_DEADLINE = '2026-12-20T23:59:59+05:30';
export const OFFICIAL_EXAM_OPENS_AT = '2026-12-18T12:00:00+05:30';
```

The confirmed window means **18 December 2026, noon IST through the end of 20 December 2026**. Closing is exclusive at 21 December, 00:00 IST. A Cloudflare environment variable named `OFFICIAL_EXAM_DEADLINE` can override the code default. Include the timezone when editing it. Code changes require deploying the updated Worker; a local edit alone does not change a live deployment.

The loopback preview deliberately uses a separate open window so verification can happen before the official start. Normal participant routes always enforce the official window; no request parameter enables preview mode.

Local exam configuration uses **20 minutes total for 20 questions**, **60 seconds per question**, one point for an exactly correct answer, zero otherwise, no negative marks, and five seconds for submission delivery. The earlier 10-minute configuration was corrected after organizer verification. The duration displayed after login is an instruction, not a running countdown: time starts only on **Start exam**. These values are stored per examination in `official_exams`; an attempt pins its duration/deadline at Start. A start close to the closing time receives only the remaining window. Changing configuration never restarts an existing attempt.

## What to verify

1. Log in and choose English or Hindi. Instructions do not create an attempt. Sub Junior is postponed. Only registered events appear; school/institute participants have Quiz access.
2. Start a new 20-question paper. All types are mixed while retaining 8 single, 4 true/false, 4 multiple, 2 matching and 2 ordering questions. Linked case questions stay together with the opening first. Attempts started before this change retain their original order. Youth/Adult paired-statement true/false questions retain four choices.
3. Choose answers, move forward, and try dragging, tapping, keyboard placement, removing and resetting tiles. There is no back button. No answers or explanations are sent to the browser.
4. Refresh, log in again in the same tab, and resume. The paper, language, shuffles, draft and deadline remain. Opening a competing tab/device is blocked. Modern browsers with Web Locks are required.
5. Let a question time out. It advances automatically. Next restarts only the question timer; the overall deadline stays fixed. Background/sleep catch-up follows the Sample Quiz timer logic.
6. At five minutes the server saves a recovery copy. Normal answer changes stay in this tab between checkpoints. A checkpoint missed during a refresh is attempted on resume. A failed save shows a notice; the draft remains local. There is no heartbeat or extra near-end checkpoint.
7. Submit early, or wait for total/last-question timeout. A successful submission shows “Submission received”, a pending-publication message and a centered Close button. No receipt number, score or solutions appear. The backend retains its internal receipt so retrying a lost submission response remains idempotent.
8. If no submission arrives within the delivery allowance, the attempt becomes incomplete. Its last confirmed server save remains and its score stays pending. No automatic replacement or late grading is granted. Use Competition Management to preview and authorize reopening.

Per-question navigation is enforced by the browser, with server checks against confirmed progress. Five-minute saving does not provide strict server verification of every intervening transition. The authoritative overall deadline and attempt/session ownership are enforced by the Worker.

## Files and storage

- `src/exam-config.ts`: official window and deadline override.
- `src/exam-model.ts`, `exam-selection.ts`, `exam-codec.ts`, `exam-routes.ts`: participant API, random selection, versioned response BLOBs and exact grading.
- `migrations-quiz/0003_official_exams.sql`: additive official tables in `QUIZ_DB`. Practice tables are unchanged. The result is committed by the same SQLite statement/trigger as the receipt and final responses.
- `scripts/prepare_official_exams.py`: validates all prepared bilingual banks and converts Match/Arrange into interactive data. Generates private import SQL/JSON under `.wrangler/exam-preview-seed`; it has no network or deployment actions. Source files remain unchanged.
- Website: `main-quiz.html`, `treasure-hunt-exam.html`, `js/official-exam.js`, `js/official-exam-login.js`. Existing styles and tile controls are reused. The shared tile renderer only gains optional help/column labels; practice defaults remain unchanged.

The assigned-paper BLOB is versioned UTF-8 JSON containing numeric question IDs, types, sizes and fixed shuffle maps. It is written once. The response BLOB follows the version-1 byte format in the exam plan, stores stable IDs, and preserves partially filled tile slots. Text and private grading keys are stored separately and pinned to the bank version.

The importer preserves the existing `YA-048` wording flag from `exam_questions/README.md`; review it before production use. Treasure Hunt questions/media and production load testing remain pending. See the implementation status for management controls and remaining plan items.

## Focused checks

```bash
python3 scripts/prepare_official_exams.py
npx vitest run test/official-exam.spec.ts
npx tsc --noEmit
```

The browser check uses Chrome and Playwright Core, with the local servers running and fresh synthetic attempts:

```bash
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test_exam_browser.cjs
```

It exercises real login/start/refresh/submit endpoints, desktop/mobile Hindi tiles, tab ownership and lost-receipt retry. Browser-clock tests verify question timeout, five-minute saving and total-time submission with intercepted save/submit responses; they do not change the server clock. Screenshots are kept under `.wrangler/exam-preview-screenshots/`. Large-scale production capacity is not established by these checks.
