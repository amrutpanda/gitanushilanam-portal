# Test accounts through the normal Main Quiz page

The separate reviewer page, Review ID/access-code login, dedicated review database binding and review toggle have been retired at the organizer's request. Four synthetic registrations now use **email plus an Indian +91 phone number**, through the same `main-quiz.html` page as participants.

- Local Main Quiz: http://127.0.0.1:5500/main-quiz.html
- Local Competition Management: http://127.0.0.1:5500/admin-competitions.html
- Copy/share the private `review_accounts/Reviewer_Access.txt` handout. It contains one account for Junior, Senior, Youth/Adult and postponed Sub Junior.
- `review_accounts/Organizer_Only.txt` contains the LOCAL administrator token. Never share that file with reviewers.
- These identities are for testing login only. Do not call, message or email their synthetic contact details.

Normal participants default to one remaining submission. The four test registrations initially receive ten. A confirmed submission deducts one exactly once, including retries. A subsequent exam starts a fresh paper if allowance remains. The latest successful result counts; earlier submissions remain in private history. Starting another exam does not erase a previous result. A refresh preserves the current paper and deadline. Incomplete/expired attempts need explicit organizer reopening.

Competition Management → Participants & allowances → Include test accounts → Find → View / manage lets the organizer set the remaining allowance, including zero, or reopen an incomplete exam. Each change needs an impact preview, reason and confirmation. Tests are excluded from official summaries, selections and exports by default. Setting zero prevents new starts and successful submissions; it does not erase the participant's existing data.

## Local preparation

```bash
python3 scripts/seed_exam_preview.py
python3 scripts/prepare_exam_test_accounts.py
python3 scripts/seed_competition_preview.py
npx wrangler dev --config dev/wrangler.exam.jsonc --local --persist-to .wrangler/exam-preview
```

Serve the website as described in [local verification](Official-Exam-Local-Verification.md). The test-account script preserves existing attempts and allowances when rerun. The management fixture script adds two local video participants with placeholder Drive URLs, so the tables and evaluation workflow can be reviewed without real student data.

## Production deployment

Production is live as of 18 December 2026 IST. Open https://gitanushilanam.net/main-quiz.html and use the private production handout. Four production registrations have ten submissions each and actual resolved IDs. Production emails differ from the public local fixtures. Test accounts obey the official opening/closing window; Sub Junior remains postponed.

QUIZ_DB migrations `0003`–`0006` and the three prepared banks are loaded. The ordinary registration/submission database schema is unchanged. All five production databases were backed up and verified before deployment. No registration emails or result publication were triggered.

Production management uses the existing Super Admin session. Choose Quiz · Round 1 → Exam setup & preview to change start/end through the IST date/time pickers, preview and confirm. No redeployment is required; existing active timers remain unchanged. See [office handoff](Office-Exam-Handoff.md) for production versions and repository synchronization.

Local setup on a fresh computer generates local credentials only. Where the private manifest already contains production IDs, rerunning the local setup writes `Local_Test_Access.txt` and preserves the production `Reviewer_Access.txt` handout.

## Repeat the browser checks

With the local servers running and Playwright Core installed:

```bash
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test_competition_browser.cjs
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test_test_accounts_browser.cjs
```

These scripts use synthetic fixtures. The second starts with ten remaining submissions and restores that synthetic allowance to ten after its two submissions. It retains their history.
