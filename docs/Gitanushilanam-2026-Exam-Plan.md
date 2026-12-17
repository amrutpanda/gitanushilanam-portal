# Gitanushilanam 2026 exam and competition management plan

**Updated 18 December 2026 IST · Official exam and core Competition Management deployed after verification and organizer approval · See [office handoff](Office-Exam-Handoff.md)**

This is the handoff for the next work session. It incorporates the 15 December draft and the decisions through 17 December. The portal copy in `docs/Gitanushilanam-2026-Exam-Plan.md` is the maintained version. The original local location is `exports/Gitanushilanam-2026-Exam-Plan.md`.

## 1. Start here when the questions arrive

1. Read this plan and the new instructions. Use the confirmed decisions below. Ask only about missing rules that affect the supplied papers or conflicts with newer instructions.
2. Check the current branches and local edits in both the portal (`gitanushilanam-portal`) and website (`gitanushilanam2026`). Both used `feature/school-quiz` when this plan was written. Production uses the portal Worker and the website's `website` branch.
3. Inspect the new files in the portal's `exam_questions/` folder or supplied attachments. The organizer explicitly asked to make this folder Git-trackable temporarily; do not reverse that decision without instruction. On 18 December the organizer explicitly confirmed publishing the question banks and answer keys in the public backend repository; they are now pushed. Rosters, exports and credentials remain private and ignored. The two Sample Quiz documents are practice material.
4. Resume from the [current question-selection rules and prepared files](#4-question-banks-and-fair-paper-selection). The Junior, Senior and Youth/Adult banks and bilingual review sets are already prepared; do not restart from the old illustrative quotas or omit case studies. Preserve source wording and keys, and retain any wording-review notes. Check media links during the Treasure Hunt phase. See [the open decisions](#9-open-decisions-for-the-organizer) only when they affect the requested next step.
5. The organizer authorized and completed participant frontend/backend, core Competition Management and production deployment on 18 December after local verification and backups. Continue from [the office handoff](Office-Exam-Handoff.md) and [implementation status](Exam-Implementation-Status.txt); the [local verification guide](Official-Exam-Local-Verification.md) remains the isolated development setup.

### Confirmed scope

| Competition | What the portal handles | What happens elsewhere |
| --- | --- | --- |
| Bhagavad Gita Quiz, Round 1 | One official online attempt, grading, analytics and qualification. Record approved offline passes too. | Some participants already took an offline screening. |
| Bhagavad Gita Quiz, Round 2 | Export the approved list, import returned results and select finalists. | The planned external vendor runs the rapid quiz. |
| Bhagavad Gita Quiz, final | Record the result and publish approved information. | Organizers conduct the in-person interview. |
| Shloka Recitation | Review existing video submissions and record one score per student per round. Provide places for Round 1, Round 2 and final evaluation. | Confirm later-round format and score scales. |
| Gita Reel Making | Review existing video submissions, record one score per student and show final results. | Evaluators assign the marks. |
| Treasure Hunt | One online exam with optional linked pictures or videos, saved answers, analytics and standings. | No further round or interview. |
| Sample Quiz | Keep unlimited practice and attempt counts, with no permanent responses or marks. | Exclude practice from competition rankings and qualification. |

Use one shared exam implementation for the Main Quiz and Treasure Hunt. Use the existing `gitanushilanam-quiz` database and a dedicated **Competition Management** page for all four competitions. Keep the existing Gitanushilanam 2026 theme. The proposed table names, binary format and UI details below are implementation guidance. The examples do not set the official paper length, quotas, dates or marking scheme.

**Latest decisions, 17 December.** Participant implementation is authorized for local verification. Use interactive matching/ordering tiles and the Sample Quiz timer behavior. Main Quiz opens **18 December at 12:00 noon IST** and closes at the **end of 20 December**; `src/exam-config.ts` exposes `OFFICIAL_EXAM_DEADLINE`, also overridable by the same-named Worker environment variable. That earlier deferral was superseded by the 18 December approval and completed deployment. Retain five-minute saves, one active attempt and the previously agreed selection rules. Large-scale load testing remains deferred. Sub Junior is postponed. Treasure Hunt remains unavailable until its bank and media rules are supplied.

**Question order update, 18 December.** The organizer confirmed mixing all question types throughout each new official attempt, replacing the earlier fixed type blocks. Keep the exact 8/4/4/2/2 counts and all eligibility, difficulty, lesson and case rules. Shuffle each case with its continuation as a unit. Saved attempts retain their existing order on refresh; only new attempts use the new ordering. Scores remain hidden until publication.

**Reviewer accounts update, 18 December.** Before the wider Competition Management work, implement private reviewer accounts for Junior, Senior and Youth/Adult, with a postponed Sub Junior account. Use the same exam screen and completion controls as the Main Quiz: **no Try again button**. Another login after submission or expiry creates a fresh review attempt without Super Admin reset. An active attempt keeps its timer and original tab ownership. Super Admin can globally disable/re-enable reviews; disabling blocks new logins and further exam requests. Keep review records separate from official data and save private credentials in a Git-ignored, shareable local file. See [reviewer setup](Exam-Reviewer-Access.md). Production remains subject to local verification and explicit approval.

## 2. Separate HTML pages and Competition Management

**Confirmed page split.** Create dedicated HTML pages for the Main Quiz and Competition Management in `gitanushilanam2026`. Additional pages are welcome where they simplify navigation. The following filenames are proposed for implementation.

| Page | Audience and entry point | Responsibilities |
| --- | --- | --- |
| `main-quiz.html` | Eligible participants from the Main Quiz shortcut, quiz guide or participant dashboard | Round 1 login, greeting, group, language, instructions, Start or Resume, timed paper and submission confirmation. Keep practice separate. |
| `admin-competitions.html` | Super Admin from a single **Competition Management** link in `admin.html` after login | On-demand administration for all four competitions, including evaluation, selection, reporting and emergency controls. |
| `treasure-hunt-exam.html` | Eligible participants from the Treasure Hunt guide or dashboard | Proposed dedicated exam page using the shared exam components, with linked media and its own rules, session and results. |

Keep `quiz.html` and `treasure-hunt.html` as public guides, `sample-quiz.html` for practice, and `admin-login.html` and `admin.html` as the existing admin entry points. Keep registration, roster corrections, existing submission review and email tools accessible in their current locations. If needed, split grading, detailed analytics or vendor imports into additional protected pages linked from Competition Management. Fetch their data only when opened.

Keep reusable logic in shared JavaScript and stylesheets. Opening a participant page or following a direct link must never consume an attempt. Use the existing authentication flows and recheck eligibility on the Worker. Keep credentials, session tokens, private papers and keys out of page URLs and static HTML.

Reuse the signed-in admin session. Check Super Admin access on page entry and on every management request, including imports, exports and direct links. Show **Gitanushilanam 2026**, the signed-in administrator, **Back to dashboard** and **Log out**. Show the active competition, round and group. Load only the selected view and isolate drafts and actions when switching events.

### On-demand dashboard

The ordinary admin login and dashboard make **zero additional competition analytics requests**. When the Super Admin opens Competition Management, show the competition names and the selected event and round's window, status, registered count, started count, submitted count and last refresh time in IST. Changing the selection loads only its summary. For manually evaluated rounds, omit inapplicable exam counters.

**Refresh is manual.** Show the time of the last successful fetch. Keep the last snapshot visibly dated if a refresh fails. No polling, prefetch of unopened reports, background session scans or monitoring writes. Derive open and expired attempts from the stored status and deadline when requested. An open attempt does not prove the participant is currently online.

Load each of the following views only when the administrator requests it.

| View | What the Super Admin can do |
| --- | --- |
| Participation and school statistics | Compare group, school and registration-source totals, including daily counts in IST. Open a participant's competition history with each round, score, maximum, status and qualification. |
| Exam setup | Import and validate papers, configure group and language, question mix, marking, timers and window. Preview the exact instructions, shuffled questions, tiles and media without consuming an attempt. |
| Active sessions and incomplete exams | Find students by name, school or registration reference. Show starts, deadlines, last confirmed saves and submissions. Open the list needing review separately. |
| Evaluation | Open a submitted video, enter or revise a score, filter pending and evaluated rows and inspect the change history. Provide an evaluation view for each round even before its format is finalized. |
| Results and selection | Request individual results, score distribution, question analysis or cutoff simulation separately. Inspect ties and the resulting list before confirming. Manage approved offline and manual qualifications for the Quiz. |
| Emergency controls | Open the authorized actions for the selected exam or participant. Preview their impact before confirming a change. |
| Import, export and publication | Preview offline and vendor files, resolve conflicts, export approved lists, show decision history and publish approved results separately. |

Combine summary counts in one aggregate query where practical. Fetch registration counts from the appropriate source. Page through lists and keep requested reports in browser memory for the signed-in admin, scoped to the competition, round, group and filters. Clear them on logout and invalidate affected reports on changes. Use preloaded counts for cutoff previews. Fetch response BLOBs for detailed question analysis only when requested. Generate Excel files only on explicit export.

### Emergency controls

Every emergency action requires a Super Admin check on the Worker, an impact preview, a reason and explicit confirmation. Record the actor, time, scope, reason and previous and new values. Make a repeated request safe to retry. Preserve earlier results and decisions.

| Action | Effect |
| --- | --- |
| Suspend or resume starts | Pause new starts while active attempts continue. Reopen starts within the authorized window. |
| Extend the examination window | Allow later starts. Preserve existing individual deadlines. |
| Extend an individual timer | Change the authorized deadline for one verified case and show the revised time to that student at the next server interaction. |
| Transfer an active session | Allow recovery on a replacement device using the existing paper, saved progress and deadline. Revoke the old session's write access. |
| Authorize a replacement attempt | Grant one exceptional new start after preserving the previous attempt and result. A transfer alone never grants a new start. |
| Cancel a defective question or correct a key | Version the correction. Preview affected papers, maximum marks, scores, ties and qualifications. Only students assigned the affected item can be affected by its regrading. |
| Recalculate scores | Regrade the affected submissions against their original assignments and approved correction. Retain prior marks and flag affected cutoffs for review. |
| Withhold results | Keep participant results and selections unpublished until explicitly released. Regrading never automatically publishes results or sends messages. |

### Scoring Shloka Recitation and Gita Reel

Reuse the existing submission reference and review links. Identify the submission revision being evaluated. If a video changes, flag the previous evaluation for review. Keep one current score and maximum per participant per round, with evaluator, time and edit history. A blank score means pending. A recorded zero is a completed evaluation. Preserve earlier rounds when advancing a participant. Filter by group, name, school and evaluation status. Allow selection for later Shloka rounds once rules are confirmed.

### Agreed theme

Use the existing **Gitanushilanam 2026 Bhagavad Gita Quiz and Sample Quiz** as the visual reference for the official exams and Competition Management. Keep the open-book mark, cream background, warm gold accents, indigo headings and primary buttons, rounded panels and readable English and Hindi typography. Reuse the website palette from `css/styles.css` and the quiz layouts from `css/competition.css` and `css/sample-quiz.css`.

Keep the participant greeting, instructions, question view, timers and submission confirmation visually consistent. The completion screen shows “Submission received”, a pending-publication message and a centered Close button, without a receipt number. On phones, keep the timer and actions visible while questions and pictures scroll. On the management page, keep the familiar admin navigation, filters and tables, with the quiz palette applied only to this page. Use text labels alongside status colours. Review desktop and phone previews against the Sample Quiz before release.

## 3. What to reuse

The website files below live in `gitanushilanam2026`. The Worker, import scripts and tests live in `gitanushilanam-portal`.

| Existing feature and source | How to use it for the official exams |
| --- | --- |
| Participant login and competition cards in `js/submissions.js`, `src/participant-submission-auth.ts` and `src/school-participant-auth.ts` | Reuse email and phone login, 16-digit school IDs, shared-computer logout and the registered competition list. Show each official exam only to eligible participants and check eligibility again on the Worker. |
| Bilingual instructions and question controls in `sample-quiz.html` and `js/sample-quiz.js` | Share the named greeting, language switch, Start button, single and multiple selections, forward-only Next, Submit and timeout handling. Fix the overall deadline when the attempt starts. Add picture zoom for Treasure Hunt. |
| Drag and tap controls in `js/quiz-tiles.js` and `src/quiz-tiles.ts` | Keep touch, mouse, keyboard, undo by removing or swapping tiles, Reset, incomplete slots and repeatable shuffling. Drive official questions by type and stable item IDs. The practice code assumes positions 10 and 12 and parses arrows and dashes. |
| Video review in `js/admin-submissions.js`, `src/submission-admin.ts` and `src/competition-submissions.ts` | Reuse existing submission records and the controls for opening links. Store scores in the competition results tables. |
| Private paper import in `scripts/import_sample_quiz.py` and question delivery in `src/quiz-questions.ts` | Reuse the source wording checks, paper versions and separation of questions from answer keys. Support the supplied groups, languages, question counts and picture references. The existing importer expects a fixed sample paper. |
| Session and grading logic in `src/quiz-routes.ts`, `src/quiz-session.ts`, `src/quiz-support.ts` and `src/quiz-evaluation.ts` | Reuse attempt ownership, server deadlines, resume checks, option bit masks and exact-match grading. Add separate official routes and tables for attempt limits, five-minute saves, packed responses, retained marks and submission receipts. Keep practice cleanup away from official results. |
| Admin session, charts and permissions in `js/admin.js` and `src/index.ts` | Extract the small session, authenticated request, logout and chart helpers needed by both pages. Keep dashboard initialization on the original page. Reuse the Worker’s existing Super Admin check. |
| School roster, filters and Excel downloads in `js/admin-school-registrations.js`, `src/admin-school-registrations.ts` and `src/school-roster-workbook.ts` | Reuse the current school names, corrected profiles, filters, pagination and Excel formatting. Build the exam-specific offline import, matching, selection history and exports separately. Keep Login IDs out of exports. |

Build the official Worker routes, grading, binary encoding, import and management functions in separate TypeScript modules. Keep the new page scripts separate from the main admin dashboard. Preserve the practice API and its existing records. See [Sample Quiz](sample-quiz.md) and [school registration](school-registration.md).

## 4. Question banks and fair paper selection

Store questions by exam, category, version and language. The four groups are Sub Junior, Junior, Senior and Youth/Adult. A group may have its own bank or use a shared one if the organizer supplies identical material. Resolve the group from the authenticated registration. Never silently substitute another group's questions.

### Received banks and current paper-selection rules — 17 December

The organizer supplied `QuestionBank.xlsx` and the Chapter 2 Youth/Adult workbook. They are now clearly named `exam_questions/Gitanushilanam_2026_Junior_Senior_Source_EN.xlsx` and `exam_questions/Gitanushilanam_2026_Youth_Adult_Source_EN.xlsx`, with original contents preserved. See the [question-file inventory](../exam_questions/README.md) and [prepared-set notes](../exam_questions/question_sets/README.md).

The organizer requested Hindi translations of these English banks. Preserve the English originals, stable question IDs, options and source keys. English/Hindi versions of a selected set must contain the same logical questions in the same order. Exclude answer explanations from prepared papers. The later selection instructions explicitly require case studies, superseding the earlier request to omit them. The complete category banks now contain 74 Junior, 84 Senior and 50 Youth/Adult questions per language. The 57 questions marked `Both` are eligible for both school groups.

Prepare **20 questions per group** with the following exact counts. Junior, Senior and Youth/Adult all use these ratios. New official attempts mix the types throughout the paper; the original saved review sets retain their earlier block order.

| Source type | Count |
| --- | ---: |
| MCQ-S / single answer | 8 |
| TF / True-False | 4 |
| MCQ-M / multiple answers | 4 |
| Match | 2 |
| Arrange | 2 |

- **Eligibility:** Junior (Grades 6–8) takes `Group = Junior` or `Both`; Senior (Grades 9–12) takes `Senior` or `Both`. Youth/Adult uses its separate source bank. No Sub-junior set at present.
- **Difficulty:** aim within each type for 30% Easy, 50% Medium and 20% Hard. The organizer explicitly accepted the closest available mix when a bucket is missing or too small. Keep the type quotas exact and record the actual mix. Do not relabel source questions to conceal shortages. The local preparation minimizes squared count deviations from these percentages among available integer counts. For Youth/Adult only, the additional source label `Complex / Verse-based` is grouped with Hard for selection, with its original label retained in organizer records.
- **Junior/Senior lessons:** at most four questions from one lesson and at least six distinct lessons per set. Retain the source `Bridge` lesson as its own lesson.
- **Junior/Senior case studies:** at least one. Prefer both an MCQ-S and an MCQ-M case study if the eligible bank supplies both. The present Junior bank has only MCQ-S cases and Senior only MCQ-M cases. A continuation must follow its opening case; never select a continuation alone.
- **Youth/Adult scope:** the later instruction extends the type/difficulty ratios. This bank supplies only Chapter 2 labels and no marked case studies, so the six-lesson rule and case quota are not applied to it. A lesson mapping or additional case questions would be needed to extend those constraints.
- **Randomization:** randomly select within the available type/difficulty buckets, without repeated question IDs, then mix all types across the paper. A case opening and its continuation move together, with the opening first. Local review sets record their seed and source hashes and preserve the earlier review layout. Official attempts freeze their draw, question order, language and choice/tile mapping at Start; refreshing must not draw again.
- **Participant copies:** include question number, text and options only, with section instructions. Keep keys in a separate organizer file. Junior/Senior TF items have A/B only. Youth/Adult TF items are paired statements with four combined choices; preserve A–D, including valid C/D answers. Converting these into two-option items requires new question/key review.
- **Question controls:** the source/review files preserve their original A–D matching/ordering items. The organizer has now chosen interactive tiles like Sample Quiz. `scripts/prepare_official_exams.py` derives bilingual tile content and private mappings/orders from the source keys, validates them and creates separate versioned import data. The original files stay unchanged.

Bank constraints matter for future randomization: Junior has only one Hard single-answer question and no Easy/Hard multi-answer questions; Senior has no Easy multi-answer questions and only one Medium one. Neither school group has Easy ordering questions. Youth/Adult has exactly four TF items and two ordering items, so all of those must appear in every 20-question set. Do not promise independent random variation in buckets with no spare questions.

The local preparation scripts under `exam_questions/preparation/` generate review documents only. The newly authorized official implementation uses separate `src/exam-*` modules and an additive migration. Do not load official banks into `demo-v2`. Production deployment completed on 18 December after organizer approval and backups.

### Selection handoff for the next session

- **Keep exact rules separate from the approximation:** the 20-question total, 8/4/4/2/2 type counts, category eligibility and distinct question IDs are exact. Question types are mixed, with dependent case questions kept together. Junior/Senior also retain the lesson and case-study constraints above. Only the difficulty percentages have the organizer-approved closest-available fallback. If an exact constraint cannot be met, report the shortage; do not silently duplicate questions, borrow another group's questions or change a type quota.
- **Use the full banks for subsequent draws:** `exam_questions/prepared/` contains the complete bilingual Excel banks and paired `Gitanushilanam_2026_<category>_Bilingual_Questions.json` / `Gitanushilanam_2026_<category>_Answer_Keys.json` files (`Junior`, `Senior`, `Youth_Adult`). The JSON pairs share a bank version and source hashes. Preserve question IDs, option IDs, language mapping, source file/row and case-study dependencies. Question JSON contains no correct-answer fields; organizer keys hold answer letters and answer text.
- **Treat the saved 20-question sets as review draws:** `exam_questions/question_sets/participants/` contains answer-free English/Hindi papers and bilingual Excel copies. `exam_questions/question_sets/organizer/` contains the separate keys and `selection_manifest.json`, which records the seed, bank versions, source hashes, selected IDs and actual difficulty/lesson counts. These samples do not replace the full banks or decide that all participants receive the same fixed set.
- **Preserve reproducibility:** run `exam_questions/preparation/build_workbooks.py` after changing source preparation data, then `exam_questions/preparation/prepare_sets.py`. Both need Python with `openpyxl`; the existing environment is `.backups/export-venv/bin/python`. The set builder reuses its saved seed. Use `--new-draw` only when another review draw is requested; it replaces the current sample files and manifest.
- **Keep preparation focused:** retain questions, options and correct answers, with case passages where needed; omit answer explanations. Use Vedabase for verse-reference checks when needed. Keep the existing `YA-048` wording flag in the [bank notes](../exam_questions/README.md#wording-to-review) until reviewed, without silently changing its key. Sub-junior stays postponed. No backend, database import or deployment work is authorized by a question-preparation request.

### Agreed order of difficulty

| Level | Type | Response to retain |
| --- | --- | --- |
| 1, easiest | Single correct answer, including True/False | Selected option ID or blank |
| 2 | Multiple correct answers | Set of selected option IDs |
| 3 | Match the following | One chosen right-hand ID per left-hand item, including empty positions |
| 4, hardest | Arrange tiles in sequence | Ordered tile IDs for every slot, including empty positions |

- Use the question types above to balance difficulty, with a separate True/False quota in the current 20-question sets. Use supplied item ratings for the current draws. Preserve each setter's source; the Hindi translations explicitly requested on 17 December are linked to their English originals by stable question ID. For other independently supplied papers, link equivalent items only where the setters supply or confirm the mapping. Preserve each paper's own options, tiles, key and version. Never infer equivalence from question position alone.
- Keep the original question and answer text. Use clear bilingual instructions. Identify multiple-answer items without revealing how many choices are correct. Allow dragging, tapping a tile then its destination, keyboard placement, swaps, removal and resetting the current arrangement. Never reveal the solution.
- Support fixed papers and random draws from larger pools. For the current Junior, Senior and Youth/Adult papers, use the confirmed **8 single + 4 True/False + 4 multiple + 2 matching + 2 ordering** distribution above; the earlier illustrative 10/5/3/2 mix is superseded. Block publication if an exact type quota cannot be met without repetition. Apply the approved availability fallback only to the difficulty mix.
- At Start the Worker draws distinct questions from the eligible bank, shuffles permitted options and tiles, fixes the order and persists the assignment once. Deliver only the assigned content. Reconnection and retries reproduce the same language, questions and shuffles. No fresh draw on refresh or device change.
- During import, check each supplied paper for missing or duplicate questions, absent or invalid keys, option references, tile counts, sequence and matching mappings, configured quotas and total possible marks. Flag ambiguous items for the setter. Keep the correct order, mappings and intentional blanks in the private key. Freeze the bank and grading key used by an attempt. Corrections require a new version and an auditable regrading decision for existing results.

### Treasure Hunt media

Treat a small image or video link as an optional property of any question. Keep the URL, media type, language and neutral description with the question version. Use organizer-provided links first. No separate media service is planned. Confirm that links embed, play on phones and school networks, work without a personal sign-in and reveal no answers. Keep unpublished links out of the public site. Public host links may be shareable independently of the exam.

Support image zoom, video playback and retry without losing selections. Confirm whether media loading or playback affects the timer and how failures are handled. If written or numeric questions arrive, agree on grading, accepted variants and manual review before extending the answer format.

## 5. One database for examinations and evaluation

Use the existing Cloudflare D1 database **`gitanushilanam-quiz`** through **`QUIZ_DB`** in `wrangler.jsonc`. No new database or binding is needed. Put future additive migrations in `migrations-quiz/`. The current `quiz_papers`, `quiz_attempts` and `quiz_attempt_counts` tables continue to serve `demo-v2`. Practice removes submitted or expired sessions. Keep that cleanup away from permanent official attempts.

Keep the existing regular and school registration databases as the sources of identity, eligibility and contact details. Video submissions stay in their existing database. Resolve references through the Worker. Use a stable, source-qualified participant reference such as `registration:<id>`, `school:<registration_no>` or a reviewed offline reference. Never use the 16-digit Login ID, a shared email or a name as the join key.

### Proposed records in QUIZ_DB

| Table | Purpose |
| --- | --- |
| `competitions`, `competition_rounds` | Competition, round, evaluation method, window, duration, group rules, question mix, status and maximum marks. Assign a stable exam ID to each online round. |
| `question_bank` | A shared bank with an `exam_id` column identifying Main Quiz Round 1 or Treasure Hunt, plus group, version, logical question ID, language, type, difficulty, chapter, wording, options, tiles and optional linked media. |
| `answer_keys` | Private, versioned correct responses and marking rules. Exclude keys from participant-facing API responses, public assets and exports. |
| `exam_attempts` | One current row per exam and participant across all languages, paper versions and devices. Include registration source, group, language, paper and key versions, two BLOBs, position, timing, attempt number, active session version, save revision, participation, submission status and receipt. |
| `competition_results` | One current record per participant, competition and round. Include attendance mode, grading method, actual and maximum marks, evaluation status and the source attempt, submission or import reference. Use this record for score analytics. |
| `competition_cutoffs`, `competition_qualifications` | Versioned thresholds per round and group, draft or published state, score-based qualification, verified offline passes and independent manual approvals. |
| `competition_audit_log` | Who changed a score, reviewed an import, granted or revoked an exception, approved a cutoff or published a result, with time, reason and prior values. |

Store timestamps in UTC and display calendar days in IST. Keep start, last confirmed save, submission, evaluation and publication times separately. Distinguish daily first starts, submissions and currently open sessions. The Sample Quiz only retains cumulative counts, so it cannot supply historical daily breakdowns. Index ordinary columns used in dashboards. Score distributions and attendance should be available without decoding every response.

### Proposed binary format, version 1

Maintain two independent BLOBs per official online attempt. Keep the question text, correct answers, media files and contact details outside both.

1. **Assigned paper.** Write once at Start. Keep the format version, ordered question IDs and the exact mapping of displayed choices and tiles to stable IDs, including both sides of matching questions if shuffled. Resolve it against the pinned paper version. Keep this mapping authoritative on the Worker.
2. **Participant responses.** Replace at each confirmed save and on submission. Use a byte-aligned format with a length prefix for each record so different question types can coexist and be decoded in sequence. Store stable IDs after resolving the displayed choices.

| Response BLOB field | Size | Meaning |
| --- | --- | --- |
| Format version | 1 byte once | Select the decoder |
| Question count | 2 bytes once | Include every assigned question, even unanswered ones |
| Record length | 1 byte per question | Number of bytes after this length field in this record |
| Question ID | 2 bytes | Unique within the pinned paper bank and version |
| Question type | 1 byte | 1 single, 2 multiple, 3 matching, 4 ordering |
| Response | Variable | Option mask or packed slot IDs |

Use a consistent byte order, proposed as most significant byte first. A record can have up to 255 bytes after the length byte, including the ID and type. Reject sizes outside the supported format during import. Version the format before supporting longer records.

| Response example | Payload | Complete record |
| --- | ---: | ---: |
| Single or multiple choice, up to eight options. Bit 0 represents A. A and C give `00000101`. | 1 byte | 5 bytes |
| Four matches, e.g. `[3,1,0,2]` stored as `31 02` in hexadecimal | 2 bytes | 6 bytes |
| Eight ordered tiles, e.g. `[3,5,2,8,1,4,7,6]` stored as `35 28 14 76` in hexadecimal | 4 bytes | 8 bytes |

Use zero for an empty slot and IDs starting at 1 for tiles. Pack two four-bit IDs per byte, earlier slot first, with zero padding for an odd final slot. For more than 15 tile choices use a byte per tile ID, within the format bounds. For more than eight MCQ options extend the mask by whole bytes. Preserve partial arrangements and distinguish an intentionally unmatched pair using the answer key.

The illustrative 20-question mix occupies **112 bytes** for responses. This includes the three-byte header, 15 choice records, three matching records and two ordering records (3 + 15 × 5 + 3 × 6 + 2 × 8). The assigned paper occupies additional space.

Validate the version, lengths, question count, ordered IDs, types, options, number of slots and duplicate tiles against the assigned paper. Reject invalid or truncated data. Always grade the original assignment on the Worker. Test exact encoding and decoding with synthetic fixtures, including translations, empty slots, odd counts and shuffled options.

## 6. Participant experience, timing and recovery

- Reuse the registered email and phone login or email and 16-digit school Login ID. Keep shared-computer protections, failed-login limits, blank credential fields for the next student and inactivity logout outside an active examination. Check competition eligibility on the Worker on each request. School roster and institute registrations currently have Quiz access only. Confirm any Treasure Hunt exceptions.
- Show each eligible event, participant greeting, category, language choice and instructions before Start. Instructions and Super Admin previews consume zero attempts. The Main Quiz permits **one official attempt** by default. Only an explicit Super Admin authorization can grant a replacement.
- The Worker fixes the overall deadline on Start. Keep Next and Submit visible. Moving early costs only elapsed time. Advance automatically when the question timer expires. No backward navigation or review period. Accept early submission and auto-submit when the last question or total time expires, whichever comes first.
- Keep the per-question limit configurable. The Sample Quiz uses 60 seconds per question and 15 minutes overall. Reuse its timer behavior. Following organizer verification, the official quiz uses **20 minutes for 20 questions**, with **60 seconds per question**. This supersedes the earlier 10-minute setting. Login/instructions consume no exam time; the countdown begins at Start. The confirmed official window runs from 18 December 2026 noon through the end of 20 December IST; public guide wording must be reconciled before publication.
- Save position and the current question deadline as well as the absolute deadline. Refresh or login on another device must never restart time or redraw a paper. Five-minute saves can leave up to five minutes of unsynced changes during normal operation. A failed save can lengthen that gap. If strict server enforcement of every question transition is required, review the request frequency before launch.
- Track **Participated** and **Submitted** separately. Starting the official paper or verified offline attendance counts as participation. Only a confirmed submission counts as submitted. Preserve incomplete attempts separately from absence. Proposed scoring is one point for a fully correct response, zero otherwise, with no negative marking. Confirm any alternate rules for partial or unmatched items.
- Grade on the Worker using the pinned key. Commit the final responses, result, status and receipt together. A repeated submission returns the same internal receipt. Preserve a history of authorized corrections. Show a submission confirmation and pending status until publication; do not display the receipt number. Keep solutions private even after publication.

### One current attempt and one active session

Use one current database record per exam and participant as the authority for Start, Resume and Submit. Enforce uniqueness on the Worker and in D1. Check the current state and apply each transition atomically so two simultaneous starts or submissions cannot both succeed.

| Current state | Worker action |
| --- | --- |
| No attempt | Check eligibility and the start window, then create the assignment and bind the attempt to one exam session. |
| In progress | Resume the same authenticated session following a refresh or brief disconnection. Preserve the paper, progress and original deadline. Block a competing tab or device. If ownership cannot be restored, use a controlled session transfer. |
| Submitted | Return the original receipt to an authenticated retry. Block further changes and fresh starts. |
| Expired without submission | Preserve the last confirmed save and show the case for Super Admin review. No automatic restart. |
| Replacement authorized | Consume the one-time permission on the next eligible start. Preserve the previous attempt, responses, score and receipt in history before replacing the current record. Count this person once in attendance and use only the reviewed current result in rankings. |

Bind the active exam session to an unpredictable credential. Verify the owner, attempt number, session version, save revision, submission flag and server deadline on each existing save or submit. A transfer changes the session version, invalidating the previous device's permission to save or submit even if it still displays a question. A replacement also invalidates old drafts and delayed requests. Do not add session polling or heartbeat writes.

### Save progress every five minutes

Apply this schedule to **official online Quiz Round 1 and Treasure Hunt**. Leave Sample Quiz practice and offline records unchanged.

| When | What the system saves |
| --- | --- |
| On Start | Create the attempt, record participation and fix the paper, server start time and deadline. |
| After each answer or navigation change | Update a private draft in the current browser tab. No per-question database write. |
| Every five minutes from Start until submission | Replace the attempt’s last recovery copy in the database with the current responses, question position, question deadline, fixed exam deadline, revision and server save time. Include written answers if used. Question images stay separate. |
| On early submission or timeout | Send the latest full responses immediately. If a scheduled save is due at the same time, final submission takes priority. Stop periodic saves. |

For the 20-minute Quiz, save progress at minutes 5, 10 and 15, then submit at minute 20 unless the participant finishes earlier. A 30-minute exam would save at minutes 5, 10, 15, 20 and 25, then submit at minute 30. There is **no extra near-end checkpoint**. This is the agreed trade-off on the Cloudflare Free plan. Transfers, approved exceptions and final grading may require separate writes.

- Show the last confirmed save time. If a save fails, keep the local draft, show a connection warning and retry the latest changes when connectivity returns within the deadline. After login, restore only that participant’s attempt. Reconcile a newer same-tab draft with the latest confirmed revision. The original timer continues.
- Check ownership, revision and server deadlines on every save. Reject stale or late updates. A delayed save must never overwrite a submitted result. Retry a lost submission receipt safely without scoring twice.
- A progress save leaves the attempt unsubmitted. If no final submission reaches the server by the allowed deadline, preserve the last confirmed save, mark the attempt incomplete and flag it for Super Admin review. Leave marks pending and exclude it from cutoff calculations until resolved. Agree on a recovery policy before opening either exam.
- Show in-progress attempts, last confirmed save time and submission status only on request. A stale save may indicate a connection problem. It does not establish absence.

## 7. Analytics, selection and publication

### Review the results

Open **Competition Management → Results** for either the Main Quiz or Treasure Hunt. Start with a separate view for Sub Junior, Junior, Senior and Youth/Adult. Allow filtering by school, registration source, JNV or other institution, online or offline participation, language, paper and submission status. Resolve missing groups before selection. Keep the school registration source separate from JNV membership. Use the institution rules in `src/navodaya.ts` for online registrations and distinguish missing institutions.

- Show registered, attended online, attended offline, absent, incomplete, graded and awaiting review. Count each person once in combined totals. Mark attendance unknown if an offline roster is still outstanding.
- Plot a score histogram and a table with the number at each mark and the cumulative number at or above it. Show the maximum possible score, highest score, average, median, attendance rate and number of graded papers behind each chart.
- Keep ungraded entries and manual decisions out of score statistics. A genuine score of zero belongs in the distribution. Keep different papers separate unless their scoring is comparable.
- Offer question-level assignment, correct, incorrect and unanswered counts to help identify possible grading problems before approving a cutoff. Calculate question rates using only papers that included that question.

### Interactive cutoff preview for both exams

When **Cutoff simulator** is opened, load the score distribution and the summary data needed to count distinct schools and overlapping approvals. Recalculate locally as the slider moves, with no database calls per change. Show how the threshold changes the selected population, number of distinct schools, ties, online and offline counts and JNV representation. Recheck the approved population on the Worker before saving. For the Quiz, preview eligibility for the next round. For Treasure Hunt, preview a merit or award list and tied ranks within its single exam.

1. Select a group and move a cutoff slider or enter an exact mark. Show a live preview with the qualifying percentage, number exactly on the boundary, number qualifying by marks, additional offline approvals, additional manual approvals and final unique total.
2. The proposed rule includes **everyone scoring at or above the cutoff**, including ties. If the rapid quiz has limited seats, show a capacity warning and the next higher threshold. Agree on a tie policy before applying a hard cap.
3. Set a separate cutoff for each group. Ordinary filters help inspect the data. They should never silently narrow the population affected by a cutoff. Show the group, paper, score scale and eligible population next to **Save draft**.
4. Preview and download the draft. Use **Confirm cutoff** to freeze the reviewed threshold and counts. **Publish** is a separate action after checking offline entries, unresolved conflicts and manual additions. No automatic publication or email.

Illustrative figures for one group, assuming 100 comparable graded papers out of 30. These are examples only.

| Cutoff | Exactly at cutoff | At or above | Additional offline | Additional manual | Unique invitations |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20 | 8 | 42 | 5 | 2 | 49 |
| 21 | 6 | 34 | 5 | 2 | 41 |
| 22 | 4 | 28 | 5 | 2 | 35 |

Recalculate the additional counts at every threshold. A person already selected by marks contributes zero additional invitations.

### Quiz Round 1 offline participants and individual exceptions

- Provide **Add offline participant** and **Import offline Excel**. Accept a source and registration number, group, attendance, school or centre, optional marks and maximum, and an explicit Round 2 approval. Preview matched, unmatched, duplicate and conflicting rows before applying the import.
- Match by registration source and stable registration number. Shared school emails and names alone cannot identify students reliably. For someone without an existing registration, create a separate offline record with a persistent reference after review. Link it to an existing registration if one is later found.
- Allow a verified offline attendee to qualify with no online attempt or recorded mark. Let the Super Admin approve a reviewed batch of offline qualifiers in one action. Keep unknown scores blank. Include offline marks in the cutoff calculation only when the paper and marking rules are confirmed equivalent.
- If an online attempt and an offline entry refer to the same person, flag the conflict. Resolve which score applies before publication. Preserve both source records and invite the person only once.
- Provide **Make eligible for Round 2** inside Competition Management for an individual result or a participant found through the school filter, including someone without an online attempt. Require a reason and confirmation. Support undoing a manual approval with a reason. Preserve original marks, attendance and submission history.

A participant qualifies by meeting the approved cutoff, receiving offline approval or receiving a manual approval. Changing a draft cutoff preserves the two types of approval. Undoing one approval leaves any other valid qualification in place.

Save who changed each decision, when, the reason and the previous and new values. Freeze a dated version of the published list with the cutoff, grading version and qualification reasons. Corrections create a new draft with a comparison against the published list.

## 8. Quiz Round 2 vendor exchange and final selection

Export one row per qualified person, grouped by category or external session. Include the participant reference, name, group, school and only the contact details needed by the organizer. Keep marks, qualification reasons and audit notes in a separate internal export. Exclude Login IDs, answer keys and individual responses from the handoff.

Keep the reference stable and unique across online, school and offline records. Keep the exported list version so the returned file can be checked against the actual invitations. Send the approved file to the vendor only when explicitly authorized.

1. Import the vendor's Excel result file with participant reference, attendance, marks, maximum marks and any vendor qualification decision. Confirm the vendor's column names and who makes the final selection.
2. Preview missing and duplicate references, uninvited participants, wrong rounds or groups, out-of-range scores, absent participants with scores and changes to existing records. Resolve discrepancies before acceptance. Re-importing the same file must never duplicate results.
3. Store approved scores under Round 2 with import history. Retain Round 1 marks and qualification reasons. Reuse the cutoff preview and manual approval controls for final selection. Record the interview outcome in its own round.

Before publication, show participants a submission confirmation and a pending result, without the internal receipt number. After publication, each signed-in participant sees only their own eligibility and any approved joining instructions. An offline participant without a portal account can receive the invitation through their coordinator.

## 9. Open decisions for the organizer

Check the official instructions first. Only request details still missing for the task at hand.

| Area | Still to confirm |
| --- | --- |
| Question papers | Inventory, quotas, mixed type order, difficulty fallback and lesson/case rules are recorded above. Interactive tiles are confirmed; local delivery shuffles questions and choices/tiles and pins their maps. Final Hindi/key review, including the existing YA-048 wording flag, remains. Youth/Adult paired-statement TF items retain four options. |
| Timing | Opening and closing are confirmed: 18 December noon through the end of 20 December IST. The quiz now allows 20 minutes total with 60 seconds per question. Verify the five-second delivery allowance, shortened duration near closing, and incomplete-attempt recovery policy before production. |
| Scoring | Points, partial credit, treatment of blanks and deliberate unmatched items, negative marks if any, grading of any new response types and what results participants may see. |
| Selection | Seats, tie rules, any group-specific exceptions, offline evidence and comparability of marks, vendor file layout and final selection authority. Cutoff values can wait for actual distributions. |
| Treasure Hunt | Eligible groups, attempt policy, actual media URLs, playback and loading rules, response types, judging, ties and awards. |
| Manual evaluation | Number of Shloka stages, format of later rounds, evaluation scales, any weighting between rounds, Gita Reel score range and final publication rules. |

## 10. Implementation and verification order

1. Compare the approved rules with the website's `quiz.html`, `treasure-hunt.html` and `index.html`. Flag any outdated language, schedule, Kahoot, Zoom, Google Forms or weighting claims for reconciliation before publication.
2. Begin with one synthetic Main Quiz Round 1 paper in both languages. Implement the private import and preview, group checks, one-attempt start, reproducible paper, question controls, checkpoint, resume, grading and receipt. Verify the result in Competition Management. Keep the Sample Quiz running independently.
3. Add analytics, cutoff simulation, offline import and approvals, manual evaluation for Shloka and Gita Reel, vendor export and re-import, and participant history. Exercise the full selection workflow with a mock shortlist.
4. Reuse the shared components for a Treasure Hunt example with linked media. Check constrained connections, failed playback and retry, zoom, mobile layout and standings. Verify that changing event or round never carries over a paper, cutoff or draft.
5. Run focused functional checks using synthetic accounts. Prioritize simultaneous starts, session transfer and rejection of the old device, shared computers, duplicate submissions, incomplete attempts, a single authorized replacement and preservation of the old result. Test stale saves, malformed answers, expiry, access checks, ties, emergency controls and duplicate vendor rows as each feature is built.
   - Verify that ordinary admin login fetches no competition analytics, the summary loads once, unopened reports issue no queries, and the idle dashboard and cutoff slider generate no requests. Check manual refresh, pagination and failed refresh behavior. Inspect D1 query metadata for rows read and written. Avoid storing telemetry in D1.
   - Large-scale load testing is deferred. The organizer expects roughly 100 simultaneous participants during the two-day window based on practice activity. This is a planning estimate. Actual demand and school start times may vary.
6. Review the final papers, timing, mobile and desktop previews, score calculations, export totals and mock results with organizers. Keep launching an exam, confirming a cutoff and publishing results as distinct decisions. No live attempts, emails or result releases are needed to verify a preview.

### Implementation references

- Portal sources include `migrations-quiz/`, `src/quiz-routes.ts`, `src/quiz-tiles.ts`, `src/quiz-evaluation.ts`, `src/admin-school-registrations.ts` and `test/sample-quiz.spec.ts`.
- Website tests include `tests/sample-quiz.test.cjs`, `tests/quiz-tiles.test.cjs` and `tests/participant-login.test.cjs`.
- Follow the portal's `AGENTS.md` when implementation begins. Check Cloudflare's current [D1 binary type mapping](https://developers.cloudflare.com/d1/worker-api/) and [transactional batches](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).
- Check the [D1 usage rules](https://developers.cloudflare.com/d1/platform/pricing/) and [query metadata](https://developers.cloudflare.com/d1/worker-api/return-object/) when measuring costs. A single summary row can require scanning many rows. Include index updates and authentication activity in estimates.

## 11. Normal test accounts and Competition Management — 18 December 2026

The following decisions supersede the earlier separate reviewer-page approach.
The current implementation checklist is [Exam-Implementation-Status.txt](Exam-Implementation-Status.txt).

- **Normal login:** four synthetic registrations use the ordinary `main-quiz.html` email/phone login, with India +91 numbers. Junior, Senior and Youth/Adult can take the quiz; Sub Junior remains postponed. No separate reviewer page, Review ID/access code or review database binding remains.
- **Submission allowances:** default one remaining submission per participant per exam. Super Admin may set an explicit remaining count, such as ten. Final submission deducts exactly once; saves and retries do not deduct. A subsequent permitted Start selects a fresh paper. The latest successful result counts; earlier successful/incomplete attempts stay in private history. Starting a new attempt does not erase the previous result.
- **Recovery:** refreshing or another tab login does not redraw or restart an active exam. Expired incomplete attempts require explicit organizer reopening. Timer extension and session transfer preserve the existing paper. Zero allowance prevents new starts and successful submission, while retaining all data.
- **Testing:** the four accounts initially receive ten submissions and are marked as tests. Exclude them from official attendance, selection and default exports. Allow Super Admin to include them when managing allowances. The private handout is `review_accounts/Reviewer_Access.txt`; local administrator access is separately recorded in `Organizer_Only.txt`.
- **Management:** a dedicated Super Admin page now implements the deployed core workflow: on-demand summaries, participants, allowances/recovery, Shloka/Gita Reel submissions and video history, manual evaluations, results/distribution, cutoff draft/confirmation/publication, individual approvals, canonical score-file imports, exports, settings, shared interactive paper preview and audit history. Every mutation uses a server-checked preview, reason, confirmation and idempotent request ID.
- **Video submissions retained:** Shloka and Gita Reel each retain their existing participant submission pages/API and current video link. Management includes submitted/missing/removed filters, viewing links and previous revisions. Store the revision evaluated and flag scores when a participant replaces or removes the video. Blank scores are pending; zero is a completed evaluation.
- **Homepage:** after the management work, add a Main Quiz shortcut beside the Sample Quiz and submission shortcuts. It opens the normal Main Quiz login directly.
- **Local status:** the latest focused run passes all 23 backend exam/management tests. The local management browser workflow also passed. Production-size/load testing is pending. The broader bank-edit/regrading, batch approval and vendor-specific/reporting items remain explicitly tracked in the status file.
- **Deployment:** released on 18 December after organizer approval and verified backups of all five D1 databases. Existing QUIZ_DB migrations 0003–0006, three banks and four correctly resolved production test registrations are loaded. Worker and website are live; both feature branches are pushed. See [office handoff](Office-Exam-Handoff.md). Never deploy the local dev harness or its token.
- **Dashboard window controls:** Quiz · Round 1 → Exam setup & preview exposes Start date and time (IST) and End date and time (IST). Preview, reason and confirmation save a database override used immediately for new starts. No code deployment is required. The end time is exclusive; active attempts keep their original timer. Focused backend and browser tests passed, including another browser timezone and persistence after refresh.

## 12. Deployed follow-up fixes and review decisions — 18 December 2026

The detailed record is in sections 10–12 of [implementation status](Exam-Implementation-Status.txt).
These website changes are pushed to `feature/school-quiz` and the production
`website` branch. They did not require a Worker redeployment or database migration.

- **Admin read cache and automatic loading:** commits `8f1a83d` and `c2c33f0` keep successful dashboard summary/filter/registration reads in tab memory for 45 seconds (up to 20 entries), reuse concurrent identical reads and expose an explicit Refresh button with IST fetch timestamps. Expiration itself does not poll. School-list/export POSTs are read-only and must not clear pending dashboard reads. Initial data loads automatically even when an auxiliary admin panel fails. Super Admin uses Competition Management for video submissions; regular admins retain the old read-only viewer.
- **Window versus previous submission:** commit `07e5ff1` fixes `js/official-exam.js`. With allowance remaining, a returning participant sees the current window/pause message and a separate previous-submission note. Before opening, Start is disabled; the scheduled opening triggers a status recheck without consuming an attempt. Zero allowance displays completion with No submissions remaining. Active resume and incomplete-attempt rules remain. The overall window applies equally to normal test registrations and real participants; changing dates never restores allowances.
- **Analytics scope:** Competition Management has a score histogram, mean/median/highest, participation counters, cutoff estimates, daily participation tables and question-level analysis tables. State/school comparison charts and a participation-trend graph in that page remain future work; do not mark them implemented.
- **Verification scope:** 23 focused backend tests and the affected synthetic browser checks pass. Chrome phone emulation at 360x800, 390x844 and 844x390 covers English/Hindi, welcome positioning, scrolling, horizontal fit, touch matching, submission-response retry and centered completion. Screenshots were inspected. Physical phones, Safari, mobile-keyboard behavior and production-load testing are not established by these checks.
- **Known issue explicitly deferred:** extending an active participant's timer updates the server, but the browser can submit at its old deadline before learning the extension. A synthetic short-deadline case reproduced this. The organizer stated that individual timer extensions will never be used in the actual exam flow and instructed leaving this behavior unchanged for now. The control remains present; the issue is not fixed. Revisit and test deadline synchronization before ever using that feature. This decision does not disable overall start/end-window editing.

Keep private review credentials, real participant exports and backups out of
documentation commits. Follow [the office handoff](Office-Exam-Handoff.md) to pull
both repositories safely and resume from this deployed state.
