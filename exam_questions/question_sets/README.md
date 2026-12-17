# Selected 20-question sets

Prepared on 17 December 2026. These are local review sets; official exam implementation is waiting for the organizer's instruction.

## Participant copies — no answer keys or explanations

The Excel files contain English and Hindi sheets. The Markdown files show the same questions as readable papers in the editor.

| Group | Bilingual Excel | English paper | Hindi paper |
| --- | --- | --- | --- |
| Junior (Grades 6–8) | [Junior Excel](participants/Gitanushilanam_2026_Junior_20Q_Bilingual.xlsx) | [English](participants/Gitanushilanam_2026_Junior_20Q_EN.md) | [हिन्दी](participants/Gitanushilanam_2026_Junior_20Q_HI.md) |
| Senior (Grades 9–12) | [Senior Excel](participants/Gitanushilanam_2026_Senior_20Q_Bilingual.xlsx) | [English](participants/Gitanushilanam_2026_Senior_20Q_EN.md) | [हिन्दी](participants/Gitanushilanam_2026_Senior_20Q_HI.md) |
| Youth/Adult | [Youth/Adult Excel](participants/Gitanushilanam_2026_Youth_Adult_20Q_Bilingual.xlsx) | [English](participants/Gitanushilanam_2026_Youth_Adult_20Q_EN.md) | [हिन्दी](participants/Gitanushilanam_2026_Youth_Adult_20Q_HI.md) |

## Organizer files

- [Answer keys](organizer/Gitanushilanam_2026_20Q_Answer_Keys.xlsx): one sheet per category, with source IDs, answer letters and English/Hindi answer text. No explanations.
- [Selection manifest](organizer/selection_manifest.json): the saved random seed, source hashes, selected IDs, type counts, difficulty mix and lesson counts. This is the exact record of the current draw.
- [Complete banks and original files](../README.md): these contain answers and are organizer material.

Only the `participants/` folder is intended as the participant version. It has no hidden answer sheet, comments, formulas, answer columns or organizer IDs.

## Applied rules

Every group has exactly 20 distinct questions, with the same selection and order in English and Hindi:

| Positions | Type | Count |
| --- | --- | ---: |
| Q1–Q8 | MCQ single answer | 8 |
| Q9–Q12 | True/False | 4 |
| Q13–Q16 | MCQ multiple answers | 4 |
| Q17–Q18 | Matching | 2 |
| Q19–Q20 | Ordering | 2 |

Junior and Senior use their own group plus `Both`. The initial draw covers 8 Junior lessons and 10 Senior lessons, with one complete case study in each and at most four questions from one lesson. Case-study continuations can only be selected with their opening question and follow it immediately. Case studies are included under the later instructions, superseding the earlier exclusion; explanations remain omitted.

Youth/Adult uses its separate bank and the same type/difficulty ratios. Its source has only a Chapter 2 label and no marked case studies, so the Junior/Senior lesson and case quotas are not applied. Its True/False items contain two statements and four combined choices; all A–D options remain because C/D are valid answers. Junior/Senior True/False items have A/B only.

Matching and ordering retain their original multiple-choice options. Option letters and keys have not been shuffled or rewritten.

## Closest available difficulty mix

Target: approximately 30% Easy, 50% Medium and 20% Hard within each type. The organizer approved the closest available mix. Integer counts minimize squared deviations from those targets subject to the available questions, while keeping type counts exact. For selection only, Youth/Adult's `Complex / Verse-based` label belongs to the Hard bucket; organizer keys retain the source difficulty label.

Each cell below shows **Easy / Medium / Hard** counts.

| Type | Junior | Senior | Youth/Adult |
| --- | --- | --- | --- |
| Single answer | 3 / 4 / 1 | 2 / 4 / 2 | 2 / 4 / 2 |
| True/False | 1 / 2 / 1 | 1 / 2 / 1 | 1 / 1 / 2 |
| Multiple answers | 0 / 4 / 0 | 0 / 1 / 3 | 0 / 3 / 1 |
| Matching | 1 / 1 / 0 | 1 / 1 / 0 | 0 / 1 / 1 |
| Ordering | 0 / 1 / 1 | 0 / 1 / 1 | 0 / 1 / 1 |
| **Total** | **5 / 12 / 3** | **4 / 9 / 7** | **3 / 10 / 7** |

Junior has only one Hard single-answer question and no Easy/Hard multi-answer items. Senior has only one Medium multi-answer item and no Easy ones. Neither school group has Easy ordering items. Youth/Adult has no Easy multi-answer, matching or ordering items. Its four TF and two ordering items exhaust those pools, so those questions necessarily recur on every draw.

## Preparation notes for subsequent work

The [maintained exam plan](../../docs/Gitanushilanam-2026-Exam-Plan.md) records these selection rules and the decisions to discuss when backend work is requested. For now, the full bilingual Excel and JSON banks preserve the questions and keys needed for that work. The full bank notes flag [YA-048 wording](../README.md#wording-to-review); it is not in the initial selected Youth/Adult set.

The current files are one random review set per category, not a decision that every participant must receive an identical fixed paper. Future per-participant draws must be saved once and reused on refresh, as the exam plan requires. Additional questions would improve variation in the scarce buckets but are not required to reproduce these sets.

## Reproduce or redraw

From the repository root, with `openpyxl` installed:

```sh
.backups/export-venv/bin/python exam_questions/preparation/prepare_sets.py
```

This preserves the saved seed and reproduces the same sets. To explicitly replace them with another draw, add `--new-draw`. The manifest always describes the generated files; lesson/case counts quoted above describe the initial draw and can change on a redraw.

Validation checks eligibility, no duplicated question IDs, exact quotas/order, lesson limits, case dependencies, bilingual alignment, key preservation and participant-file contents. Source workbooks remain unchanged. No application tests or database operations are involved. Excel file contents were verified by reopening them; a visual LibreOffice preview was unavailable in this environment.
