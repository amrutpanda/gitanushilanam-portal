# Gitanushilanam 2026 question banks

Prepared on 17 December 2026 from the two supplied Excel workbooks.

On 18 December 2026 the organizer explicitly confirmed including these question banks and answer keys in the public GitHub repository. The exam API still omits keys from participant responses; the repository files themselves are public.

The **selected 20-question participant sets** and their separate organizer keys are in [question_sets](question_sets/README.md). The files below are complete organizer banks and contain answers.

## Files to open

Each workbook has **English** and **Hindi** sheets with questions, options, correct answer letters and the corresponding answer text. Lesson/chapter, question type, difficulty and supplied verse references are retained for identification and filtering. There are no answer explanations.

| Category | Questions per language | Workbook |
| --- | ---: | --- |
| Junior | 74 | [Junior bilingual question bank](prepared/Gitanushilanam_2026_Junior_Bilingual_Question_Bank.xlsx) |
| Senior | 84 | [Senior bilingual question bank](prepared/Gitanushilanam_2026_Senior_Bilingual_Question_Bank.xlsx) |
| Youth/Adult | 50 | [Youth/Adult bilingual question bank](prepared/Gitanushilanam_2026_Youth_Adult_Bilingual_Question_Bank.xlsx) |

Structured files for subsequent work follow the exam plan's separation of questions and keys:

| Category | Bilingual questions JSON | Separate answer keys JSON |
| --- | --- | --- |
| Junior | [Questions](prepared/Gitanushilanam_2026_Junior_Bilingual_Questions.json) | [Keys](prepared/Gitanushilanam_2026_Junior_Answer_Keys.json) |
| Senior | [Questions](prepared/Gitanushilanam_2026_Senior_Bilingual_Questions.json) | [Keys](prepared/Gitanushilanam_2026_Senior_Answer_Keys.json) |
| Youth/Adult | [Questions](prepared/Gitanushilanam_2026_Youth_Adult_Bilingual_Questions.json) | [Keys](prepared/Gitanushilanam_2026_Youth_Adult_Answer_Keys.json) |

Questions retain stable question/option IDs, English/Hindi text, source file/row, category, lesson, difficulty and case-study dependencies. Keys contain answer letters and English/Hindi answer text. Both files share a content-based bank version and source hashes. No explanations are included. Source Match/Arrange questions are explicitly marked `single_select`, preserving their current MCQ format without pretending they are interactive tile records. These are prepared data files, not API responses or database imports.

The 57 questions marked `Both` appear in both Junior and Senior. Junior also has 17 exclusive questions; Senior has 27. There are 151 distinct source questions and 208 category assignments per language. Sub-junior is postponed.

The four questions explicitly marked `Case_Study = Yes` are now included and translated, following the later selection instructions: `CS1-JR-MCQ-S-M-001`, `CS1-JR-MCQ-S-M-002`, `CS2-SR-MCQ-M-H-001` and `CS2-SR-MCQ-M-H-002`. Answer explanations remain excluded. This supersedes the initial case-study exclusion.

## Renamed originals

The original contents have not been edited.

| Uploaded name | Current name |
| --- | --- |
| `QuestionBank.xlsx` | [Gitanushilanam_2026_Junior_Senior_Source_EN.xlsx](Gitanushilanam_2026_Junior_Senior_Source_EN.xlsx) |
| `Gitanushilanam_2026_Chapter2_Youth_Adult_50Q_Quiz.xlsx` | [Gitanushilanam_2026_Youth_Adult_Source_EN.xlsx](Gitanushilanam_2026_Youth_Adult_Source_EN.xlsx) |

## Question inventory

| Supplied type | Junior | Senior | Youth/Adult |
| --- | ---: | ---: | ---: |
| Single-answer MCQ | 35 | 38 | 33 |
| Multiple-answer MCQ | 5 | 11 | 8 |
| True/False | 22 | 22 | 4 |
| Matching | 7 | 7 | 3 |
| Ordering | 5 | 6 | 2 |

Matching and ordering remain in their supplied multiple-choice format. Youth/Adult True/False questions contain two statements and four combined answer options. No conversion to drag-and-drop questions has been made. Existing question IDs are retained; Youth/Adult source numbers 1–50 use the stable IDs `YA-001`–`YA-050`.

## Wording to review

**YA-048, option D:** the source says “No one truly understands it.” [Vedabase's translation of Bhagavad-gita 2.29](https://vedabase.io/en/library/bg/2/29/) describes others who remain unable to understand after hearing, rather than saying that nobody can understand. The original wording, its faithful Hindi translation and key `D` are retained; review this wording before publishing the question.

Hindi questions and options were translated from the supplied English, including the intended incorrect options. The supplied keys were retained, not independently re-authored. Sanskrit quotation spellings were checked where needed against Vedabase: [2.7](https://vedabase.io/en/library/bg/2/7/), [2.16](https://vedabase.io/en/library/bg/2/16/), [2.27](https://vedabase.io/en/library/bg/2/27/), [2.29](https://vedabase.io/en/library/bg/2/29/), [2.45](https://vedabase.io/en/library/bg/2/45/), [2.47](https://vedabase.io/en/library/bg/2/47/), [2.50](https://vedabase.io/en/library/bg/2/50/) and [2.69](https://vedabase.io/en/library/bg/2/69/). No Vedabase commentary has been added to the question banks.

## Preparation and checks

Reviewed the [exam plan](../docs/Gitanushilanam-2026-Exam-Plan.md), [Sample Quiz notes](../docs/sample-quiz.md), existing question delivery and sample importer. The plan now records the latest paper-selection rules and remaining decisions. These files have not been imported into the exam.

The translations and workbook builder are in `preparation/`. To regenerate the three workbooks with the existing Python environment:

```sh
.backups/export-venv/bin/python exam_questions/preparation/build_workbooks.py
```

Requires `openpyxl`. The builder checks category counts, unique IDs, translation coverage, option counts, answer references, single/multiple-answer consistency and saved cell values. English question/option text and answer letters are checked against the source. Both language sheets are visible; worksheets have filters, wrapped text and frozen headers. Numeric references and ordering/matching labels were also checked between languages. LibreOffice could not render a preview in this environment, so visual rendering in Excel has not been verified.
