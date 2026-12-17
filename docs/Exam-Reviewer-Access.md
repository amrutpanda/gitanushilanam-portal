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

## Deployment boundary

No production registrations, migrations, deployment or emails were performed. After local approval, deploy the production entry point with migrations `0003`–`0006` in the existing `QUIZ_DB`, prepared banks and website changes. The ordinary registration/submission database keeps its existing schema. Create the four test registrations using the normal production schema, resolve their actual new IDs, then insert those references in `official_test_participants` and give them allowances. Fixed local IDs must never be copied over production registrations.

Production management uses the existing Super Admin session, never the local token. The website and Worker must be deployed together after verification. Update the handout with the verified live Main Quiz URL only afterwards. No new review database is needed.

## Repeat the browser checks

With the local servers running and Playwright Core installed:

```bash
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test_competition_browser.cjs
EXAM_PLAYWRIGHT_MODULE=/path/to/playwright-core node scripts/test_test_accounts_browser.cjs
```

These scripts use synthetic fixtures. The second starts with ten remaining submissions and restores that synthetic allowance to ten after its two submissions. It retains their history.
