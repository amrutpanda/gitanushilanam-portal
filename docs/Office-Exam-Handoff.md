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
20 December. Active attempts retain their original deadlines. The Allow exam starts
checkbox pauses new starts. Individual timer extensions have a known browser
synchronization issue and will not be used in actual exams, by organizer decision;
see the follow-up record below.

The dashboard's saved settings are the current authority. A temporary test opening
does not reset an account's used submissions. When the window is unavailable,
returning participants with allowance remaining now see that window status and a
separate note about their previous submission. Exhausted accounts see completion
with No submissions remaining. This frontend correction is live at `07e5ff1`.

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

The website repository also includes synthetic browser regression checks:

```bash
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node tests/exam-window-message.browser.cjs
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node tests/admin-dashboard.browser.cjs
node --test tests/admin-read-cache.test.cjs
```

These checks do not require real participant credentials or a production database.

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
- Original website release: `5cf7656`; GitHub Pages build succeeded.
- Latest verified website production/feature commit: `07e5ff1`. The subsequent
  frontend fixes required no Worker redeployment or database migration.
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

## Follow-up implementation and review — 18 December

- `8f1a83d`: short-lived dashboard read cache and Super Admin submission navigation.
- `c2c33f0`: automatic dashboard loading restored; read-only school POST requests
  no longer invalidate startup reads. Summary/registration loading is independent
  of auxiliary panels; Refresh is clearly visible on desktop and mobile.
- `07e5ff1`: distinguish an unavailable next attempt from a previous submission's
  confirmation. Update participant script versions and add a browser regression.
- Verification: 23 focused backend tests passed, plus window-message and dashboard
  browser checks. Additional Chrome mobile emulation covered 360x800, 390x844 and
  landscape 844x390, English/Hindi, scrolling, touch matching, submission retry and
  completion layout. Physical-device/Safari and production-load testing remain
  unverified. Ad hoc mobile screenshots/scripts are local in `/tmp/exam-review`,
  not part of an office clone.
- Known issue: the browser can auto-submit at an old deadline after an individual
  admin timer extension, before it learns the new deadline. The organizer explicitly
  will not use this feature in actual exams and chose to defer the fix. The existing
  control remains present; it is not fixed. Overall exam-window editing remains
  separate and applies to new starts.

The detailed behavior, affected files, verification scope and deferred issue are
recorded in sections 10–12 of [implementation status](Exam-Implementation-Status.txt).
Credentials in `review_accounts/` remain private and must not be included in this
documentation push.
