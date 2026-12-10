# Competition submission plan

Saved on 22 November 2026. Status: discussion saved for later implementation.

Create separate submission pages for Shloka Recitation, Gita Reel Making, and Treasure Hunt. Treasure Hunt must accept multiple video links per participant. This document preserves the requested scope, proposed implementation, and questions still to resolve; saving it does not authorize implementation or deployment.

## Requested scope

- Give each competition its own page, matching the existing website design and navigation back to the main website.
- Accept links to externally hosted videos.
- Allow a Treasure Hunt participant to submit multiple video links.
- Preserve the existing registration process and the Quiz-only scope of institute registrations.

## Proposed pages and published deadlines

| Competition | Proposed page filename | Proposed link structure | Published deadline |
| --- | --- | --- | --- |
| Shloka Recitation | `shloka-submission.html` | One current video link per participant | 6 December 2026; exact closing time to confirm |
| Gita Reel Making | `reel-submission.html` | One current video link per participant | 10 December 2026; exact closing time to confirm |
| Treasure Hunt | `treasure-hunt-submission.html` | Multiple video links, associated with riddle numbers | 6 December 2026 at 6:00 PM IST |

The separate pages supersede the earlier suggestion of a single page for both Shloka Recitation and Gita Reel Making. Filenames and the one-video limit for those two competitions are proposed details.

## Participant access and eligibility

Use the participant's registered email and phone number to locate their existing registration. Check the registered competition on the backend before permitting submissions or changes. Institute registrations remain eligible only for Quiz.

Email verification before allowing submission or replacement is recommended but has not been agreed. Decide the verification and session flow before implementing access to saved submissions. Do not require participants to know an internal registration ID.

## Submission and recovery flow

For Shloka Recitation and Gita Reel Making, show a video-link field, sharing instructions, and the saved submission when the participant returns. Their current guides specify Google Drive links. Explain how to grant viewing access; URL validation alone cannot prove that judges can open the video.

For Treasure Hunt, provide repeated entries containing a riddle number, video link, and an optional short answer where applicable. An **Add another video** button creates another entry. Follow the current guide's Unlisted YouTube requirement unless the competition rules are changed.

Save each entry independently so participants can submit as they complete tasks. Show saving, saved, or failed status beside the relevant entry. A failed save should preserve the entered data for retry. Retrying a request after a lost response must not create duplicates.

After refresh or a later visit, verified access should retrieve all saved entries from the backend. Allow corrections or link replacements until the relevant competition deadline. Keep a record of replacements for administrative review. Any removal action and whether a final submission button is required remain to be decided.

Enforce deadlines on the backend independently of registration closing dates. Confirm the exact closing times for Shloka Recitation and Gita Reel Making before implementation.

Show an on-screen receipt after saving. Confirmation emails were also proposed; their timing should be decided so adding multiple Treasure Hunt links does not produce unnecessary emails.

## Treasure Hunt rules that need reconciliation

The current Treasure Hunt guide specifies:

- The event runs on 6 December 2026 from 4:00 PM to 6:00 PM IST.
- There are 10 to 20 task-based riddles, shared through participant WhatsApp groups.
- Answers can include photos, videos, and short typed answers.
- Photos and short answers use a Google Form.
- Each video is uploaded to YouTube as Unlisted, with the participant's name and riddle number stated at the start.
- Videos are collected into one Unlisted playlist, whose link is submitted through the Google Form.
- Late entries are not scored; video upload time and playlist additions are also relevant under the published rules.
- One entry is counted per participant, with the last entry before the deadline taking precedence.

The proposed page accepts individual video links, so its relationship to the existing Google Form and playlist instructions must be settled. Multiple videos should belong to one participant's competition entry. Do not infer a fixed video limit from the guide's approximate riddle count.

## Backend and admin approach

Keep submission handling in a separate backend module with minimal route wiring in `src/index.ts`. Share validation and access logic across the three pages while enforcing each page's competition on the server.

Add submission storage linked to existing registration IDs through a new migration. A competition entry can contain one or more associated video records, including riddle numbers for Treasure Hunt and submission timestamps. Design duplicate-request protection and replacement history before finalizing the schema. Leave the already-applied `0010_institute_registration.sql` migration intact.

Extend the existing admin page with competition and participant-group filters, submitted links, timestamps, and review status. Show all Treasure Hunt links together under the participant, ordered by riddle number. Keep administrative access subject to existing authorization checks.

## Questions to resolve before implementation

1. Does the Treasure Hunt page replace the entire Google Form process, including photos and short answers, or handle only video links while photos remain in Google Forms?
2. Is email verification required before submitting or changing links?
3. What are the exact closing times for Shloka Recitation and Gita Reel Making?
4. How many videos are permitted per Treasure Hunt riddle, and is there an overall limit? Is a playlist still needed?
5. Does each successful save count as submitted, or should participants explicitly finalize their entry? When should confirmation emails be sent?
6. How should the published Treasure Hunt upload-time rule be checked when accepting individual links?

## Implementation and verification sequence

1. Resolve the questions above and align the competition guides with the chosen flow.
2. Add and test the new database migration and separate backend module locally.
3. Build the three pages with shared frontend logic and competition-specific fields.
4. Add admin submission views and link the pages from the relevant competition guides when ready to open submissions.
5. Verify eligibility, access control, deadline boundaries, multiple links, refresh recovery, replacements, and duplicate retries. Confirm existing normal and institute registration still work.
6. Back up production data before any database migration, then follow the agreed release process when implementation is requested.

## Repository context

- Backend: `/home/amrut/Files/NodeProjects/gitanushilanam-portal`.
- Website: `/home/amrut/Files/gswebsite2026/gitanushilanam2026`.
- Existing competition guides: `shloka-recitation.html`, `gita-reel-challenge.html`, and `treasure-hunt.html` in the website repository.
- Recheck the current code, migration sequence, and published rules when implementation resumes. Retrieve current Cloudflare documentation as required by `AGENTS.md` before Workers or D1 implementation work.
