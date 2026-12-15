# School quiz registration

The importer adds a **Login Details** worksheet to each reviewed working copy and verifies the corresponding records in `SCHOOL_STUDENTS_DB`. It does not activate website login, send emails or update individual registrations.

## Private files

Run from the portal root with Python 3.10 or newer, lxml 6.x, SQLite 3.37 or newer, the repository's Wrangler installation and an authenticated Cloudflare account. Store workbooks and the import plan outside version control. Give the owner exclusive access to both directories.

- `school_registration_excels/School Workbooks/` contains the working copies. Exclude `/School Workbooks/` in the nested data repository's local `.git/info/exclude` on each computer. The importer rejects tracked files.
- `.backups/school-students/rosters.json` lists the reviewed workbooks. The importer keeps clean copies in `originals/` and the issued versions in `staged/`.
- `.backups/school-students/login.key` contains 32 random bytes. Back this file up separately in a secure location. Keep it out of Git and never paste it into chat. The same key is needed for login verification on any other machine.

Each input has its filename, original SHA-256, expected distinct row count and either a registered school number with a name check or the exact registry name, state, district and place for a new school. Example with fictional inputs

```json
[
  {
    "filename": "Example School.xlsx",
    "sha256": "replace with the reviewed source file hash",
    "school_id": 10000,
    "match": "Example School",
    "expected": 25,
    "duplicate_rows": [18],
    "review_rows": [22],
    "fill_age_seven": 2
  }
]
```

Use one-based Excel row numbers. List only later occurrences of confirmed exact duplicates. Matching checks the seven student fields within the school, ignoring case and redundant spaces. Shared contact details alone never combine students. A hidden student requires explicit review and gets no Login ID. Use `fill_age_seven` only after the organizer approves the indicated number of seven-year-olds with missing groups for Sub-Junior.

## First import and verification

The schema in `migrations-school-students/` belongs exclusively to the dedicated student database. Check the database binding before applying it to a new environment.

Run `python3 scripts/school_students.py` with one of these actions.

| Action | Effect |
| --- | --- |
| `preview` | Validate the local review plan and display aggregate counts. |
| `reserve` | Reuse or allocate school numbers in the mentor registry. Creates no mentor accounts. |
| `prepare` | Read the registry, generate private copies and test the import in memory. |
| `apply` | Insert only previously absent schools and their students. Verify every row before publishing the prepared workbooks. |
| `verify` | Compare the school registry, database and published workbooks without remote writes. |

A repeat run reuses the staged credentials. If an existing school's roster, key or workbook changes, investigate the mismatch before any further import. This command handles initial rosters. Later additions to an existing school need an append process that preserves assigned numbers. Run `python3 scripts/test_school_students.py` for offline checks.

## Super Admin dashboard

Apply `migrations-school-students/0002_school_admin.sql` to `SCHOOL_STUDENTS_DB` before releasing the school API, then update the website. This migration adds the correction history and the `school_roster` view. The existing participant tables and mentor registry do not need migrations for this feature.

Open **School Registrations** in the dashboard. The school selector includes the school number and total count. Narrow the roster by name or registration number, email, state, group and login status. **Download Excel** exports all matching rows across pages, up to 1,000 per download. Select a school or narrow the search for larger rosters.

**Review** lets Super Admins correct a student's name, group, age, gender and contact numbers. Login email, registration number and credential status stay fixed. Corrections record the administrator, revision and time in the school database. Read `school_roster` for current profiles. The import verifier continues to compare the original rows in `school_students`. Future quiz code should use the corrected group from the view when assigning questions.

The dashboard and roster exports show issuance status only. Only the locally prepared private workbooks contain the codes. Test the API with `npx vitest run test/admin-school-registrations.spec.ts` using the local Workers test environment.

## School participant login

The ten-digit registration number joins the five-digit school number to a five-digit student serial. It is an internal identifier. Each issued Login ID is an independent 16-digit random string stored as **text** in the workbook.

On `submissions.html`, enter the registration email and put the 16-digit Login ID in **Registered phone number**. Leave any country code selected. The page sends the code and the typed value separated by a space. The Worker removes that prefix and ignores spaces between digits. Exactly 16 ASCII digits select school login. Other entries use ordinary phone validation.

Give each student only their own credentials. On shared computers, click **Log out** before handing over the computer. The page clears both fields on submission and logout. School sessions stay in memory and end on refresh, navigation or five minutes of inactivity.

The participant login endpoint checks Turnstile, then matches the trimmed, case-insensitive email and HMAC-SHA-256 of `school-login-v1:` followed by the ID against an issued school record. Keep IDs as text, including in tests. The Worker never returns the ID. Failed credential checks count toward the school rate limits. Students can share a school email and internet connection.

School sessions last eight hours and use only `SCHOOL_STUDENTS_DB`. The current profile comes from `school_roster`. Use `submissionParticipant` to resolve the session on the server. For `registration_type === 'school'`, use `registration_no` and the corrected `participant_group`. School accounts have access to the Bhagavad Gita Quiz only. The existing page displays the school name in its second contact slot.

### First release

1. Verify the private copies with `python3 scripts/school_students.py verify`. Back up the school database and apply `migrations-school-students/0003_school_login.sql` to `SCHOOL_STUDENTS_DB` only.
2. Provision the Worker secret `SCHOOL_LOGIN_KEY_HEX` with the 64 hexadecimal characters encoding the original 32 bytes in `.backups/school-students/login.key`. Pass the value directly through standard input to Wrangler. Never print it, generate a replacement, or put it in Git or `wrangler.jsonc`. Missing or malformed keys disable new school sign-ins.
3. Publish the participant pages with the updated shared login script before enabling school login. Deploy the Worker and verify that the school login route is available.

Run `npx vitest run test/school-participant-auth.spec.ts test/competition-submissions.spec.ts -t 'School participant login|Participant submission login'` for focused tests with synthetic credentials.
