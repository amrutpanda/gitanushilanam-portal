# Office handoff — official exams and Competition Management

Production release: **18 December 2026 IST**. Both working repositories use
`feature/school-quiz`. The website also publishes from the `website` branch.
`main` was not changed by this release.

## Live links and schedule

- Main Quiz: https://gitanushilanam.net/main-quiz.html
- Super Admin login: https://gitanushilanam.net/admin-login.html
- Competition Management: https://gitanushilanam.net/admin-competitions.html
- Worker: https://gitanushilanam-portal.panda2amrut.workers.dev

The official window is 18 December 2026 at 12:00 noon IST through the end of
20 December (exclusive end: 21 December at 00:00 IST). The normal test accounts
follow the same window. Sub Junior is postponed; Treasure Hunt remains disabled.

To change the window, log in as Super Admin, open Competition Management, choose
**Quiz · Round 1 → Exam setup & preview**, and edit **Start date and time (IST)**
and **End date and time (IST)**. Choose Preview change, enter a reason, confirm the
preview, then Confirm change. The saved database setting overrides the code/env
default immediately for new starts, without a Worker deployment. Closing must be
after opening. The end is exclusive: choose 21 December 00:00 to allow all of
20 December. Active attempts retain their original deadlines; extend an individual
timer separately when needed. The Allow exam starts checkbox pauses new starts.

## Pull the same work on the office computer

Run the following **inside each existing repository**, after committing or safely
stashing any office-only edits. Do not discard changes or force/reset a branch.

```bash
git status --short
git fetch origin
git switch feature/school-quiz
git pull --ff-only origin feature/school-quiz
```

If the local branch does not exist, use `git switch --track origin/feature/school-quiz`.
If fast-forward fails because office work diverged, stop and compare the commits;
do not force-push over either computer's work.

For a fresh clone:

```bash
git clone --branch feature/school-quiz git@github.com:amrutpanda/gitanushilanam-portal.git
git clone --branch feature/school-quiz git@github.com:amrutpanda/gitanushilanam2026.git
```

The question banks, English/Hindi preparation sources and answer keys are included
in the public backend repository at the organizer's explicit request on 18 December.
Real participant data, exports, backups and production login credentials are not
in Git. Cloning does not copy the live databases. Using the live website accesses
the existing production service; local development below uses synthetic fixtures.

## Local development

In the backend repository:

```bash
npm ci
python3 scripts/seed_exam_preview.py
python3 scripts/prepare_exam_test_accounts.py
python3 scripts/seed_competition_preview.py
npx wrangler dev --config dev/wrangler.exam.jsonc --local --persist-to .wrangler/exam-preview
```

In a second terminal, from the website repository:

```bash
python3 -m http.server 5500 --bind 127.0.0.1
```

Open http://127.0.0.1:5500/main-quiz.html or
http://127.0.0.1:5500/admin-competitions.html. Use the newly generated **local**
account/token files in `review_accounts/`. Never deploy `dev/wrangler.exam.jsonc`.
The local seed scripts do not change production or send emails.

For the affected backend tests only:

```bash
python3 scripts/prepare_official_exams.py
npx vitest run test/official-exam.spec.ts
```

Browser checks use Playwright Core and Chrome; their paths can be set with
`EXAM_PLAYWRIGHT_MODULE` and `CHROME_PATH`. The new
`scripts/test_exam_window_browser.cjs` verifies IST date editing and restores the
local schedule after its check. It never targets production.

## Test accounts and private files

Four normal production registrations were created with new production IDs and
marked in `official_test_participants`; each initially has ten submissions. The
production copy/share handout is `review_accounts/Reviewer_Access.txt` on the
personal computer. Transfer that file privately to the office if needed; Git will
not carry it. Production emails differ from the public local fixture emails.
The phone country code is India +91. These identities are for exam testing only;
do not call, message or email their synthetic contact details.

To change a test allowance, open Participants & allowances, include test accounts,
find the person and choose View / manage. A confirmed submission decrements once.
Setting zero blocks further starts/submissions without deleting history. Tests are
excluded from official summaries, qualification and default exports.

`Organizer_Only.txt` contains a local development token: do not share it with
reviewers. Production management always uses the existing Super Admin login.

## Release and backup record

- Backend application commit: `251e739` (later commits may update handoff docs).
- Worker version: `cf0384d6-6f4c-4326-b4a9-5ee38e1536c7`.
- Previous Worker version: `a15c559f-1118-4069-93db-81d9e105bccc`.
- Website production/feature commit: `5cf7656`; GitHub Pages build succeeded.
- QUIZ_DB migrations `0003`–`0006` applied; three category banks loaded.
- Four synthetic production registrations created; no real registration changed.
- No result publication or registration email was triggered by deployment.
- All five production D1 databases were exported before migrations into the visible,
  Git-ignored personal-computer folder
  `production_backups/2026-12-18_01-51-27_IST/`.
- Every export was restored to in-memory SQLite: integrity passed, zero foreign-key
  violations. `manifest.json` contains row counts/times and `SHA256SUMS.txt` hashes.
  These are separate per-database snapshots, not a single cross-database transaction.
- Migration/seed rehearsals preserved all pre-existing registration and practice rows.

Local backend/browser checks and live API/page checks cover the release paths.
Live API checks used temporary synthetic sessions, then removed them, without
starting/submitting an exam. Production browser Turnstile login requires the normal
security verification. Full production-load testing remains pending. Broader
unimplemented plan items are tracked in `Exam-Implementation-Status.txt`.
