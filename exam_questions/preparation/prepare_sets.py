"""Draw local category review sets and export participant copies and separate keys.

This is document preparation, not an exam API or database importer. Re-running
preserves the saved seed. Pass --new-draw to request another random set per category.
"""

import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import random
import secrets

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from build_workbooks import ROOT, SOURCES, GROUPS, LETTERS, sources


OUT = ROOT / "question_sets"
PARTICIPANTS = OUT / "participants"
ORGANIZER = OUT / "organizer"
QUOTAS = {"MCQ-S": 8, "TF": 4, "MCQ-M": 4, "Match": 2, "Arrange": 2}
TYPE_ALIASES = {
    "MCQ - Single Answer": "MCQ-S", "MCQ - Multiple Answers": "MCQ-M",
    "True / False": "TF", "Match the Following": "Match", "Arrange in Order": "Arrange",
}
LEVELS = ("Easy", "Medium", "Hard")
LABELS = {
    "en": ["Single answer — choose one option", "True / False — choose one option",
           "Multiple answers — select all correct options", "Match the following — choose one option",
           "Arrange in order — choose one option"],
    "hi": ["एक सही उत्तर — एक विकल्प चुनें", "सत्य/असत्य — एक विकल्प चुनें",
           "एक से अधिक सही उत्तर — सभी सही विकल्प चुनें", "मिलान करें — एक विकल्प चुनें",
           "सही क्रम में लगाएँ — एक विकल्प चुनें"],
}
PARENTS = {
    "CS1-JR-MCQ-S-M-002": "CS1-JR-MCQ-S-M-001",
    "CS2-SR-MCQ-M-H-002": "CS2-SR-MCQ-M-H-001",
}


def nearest_mix(pool, total, rng):
    available = Counter(r["difficulty"] for r in pool)
    candidates = []
    for easy in range(min(total, available["Easy"]) + 1):
        for medium in range(min(total - easy, available["Medium"]) + 1):
            hard = total - easy - medium
            if hard > available["Hard"]:
                continue
            counts = (easy, medium, hard)
            distance = sum((100 * count - share * total) ** 2
                           for count, share in zip(counts, (30, 50, 20)))
            candidates.append((distance, counts))
    if not candidates:
        raise ValueError("Insufficient questions for a type quota")
    best = min(distance for distance, _ in candidates)
    return rng.choice([counts for distance, counts in candidates if distance == best])


def validate_selection(rows, eligible, group):
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids)) == 20
    assert set(ids) <= {r["id"] for r in eligible}
    assert Counter(r["type"] for r in rows) == QUOTAS
    assert [r["type"] for r in rows] == [t for t, n in QUOTAS.items() for _ in range(n)]
    lessons = Counter(r["lesson"] for r in rows)
    if group in ("Junior", "Senior"):
        assert max(lessons.values()) <= 4 and len(lessons) >= 6
        assert any(r["case_study"] for r in rows)
    # Include both case-study types if the group's bank supplies both.
    for qtype in ("MCQ-S", "MCQ-M"):
        if any(r["case_study"] and r["type"] == qtype for r in eligible):
            assert any(r["case_study"] and r["type"] == qtype for r in rows)
    for child, parent in PARENTS.items():
        if child in ids:
            assert parent in ids and ids.index(child) == ids.index(parent) + 1


def select(group, eligible, seed):
    rng = random.Random(f"{seed}:{group}")
    pools = {t: [r for r in eligible if r["type"] == t] for t in QUOTAS}
    mixes = {t: nearest_mix(pool, QUOTAS[t], rng) for t, pool in pools.items()}
    for _ in range(10000):
        selected = []
        for qtype, pool in pools.items():
            block = []
            for level, count in zip(LEVELS, mixes[qtype]):
                block.extend(rng.sample([r for r in pool if r["difficulty"] == level], count))
            rng.shuffle(block)
            for child, parent in PARENTS.items():
                ids = [r["id"] for r in block]
                if child in ids and parent in ids:
                    continuation = block.pop(ids.index(child))
                    parent_index = next(i for i, r in enumerate(block) if r["id"] == parent)
                    block.insert(parent_index + 1, continuation)
            selected.extend(block)
        try:
            validate_selection(selected, eligible, group)
        except AssertionError:
            continue
        return selected, mixes
    raise ValueError(f"Could not satisfy the selection rules for {group}; no export produced")


def title(group, language):
    if group == "Youth_Adult":
        return ("Gitanushilanam 2026 — Youth/Adult — 20 Questions" if language == "en"
                else "गीतानुशीलनम् 2026 — युवा/वयस्क — 20 प्रश्न")
    grade = "6–8" if group == "Junior" else "9–12"
    return (f"Gitanushilanam 2026 — {group} (Grade {grade}) — 20 Questions" if language == "en"
            else f"गीतानुशीलनम् 2026 — {GROUPS[group][0]} (कक्षा {grade}) — 20 प्रश्न")


def participant_content(group, rows, language):
    lines = [f"# {title(group, language)}", ""]
    previous = None
    for number, record in enumerate(rows, 1):
        if previous != record["type"]:
            lines += [f"## {LABELS[language][list(QUOTAS).index(record['type'])]}", ""]
            previous = record["type"]
        lines += [f"### Q{number}", "", record[language][0], ""]
        for letter, option in zip(LETTERS, record[language][1:]):
            if option is not None:
                lines += [f"{letter}) {option}", ""]
    return "\n".join(lines)


def participant_workbook(path, group, rows):
    wb = Workbook()
    wb.remove(wb.active)
    for language, name in (("en", "English"), ("hi", "Hindi")):
        ws = wb.create_sheet(name)
        ws.sheet_view.showGridLines = False
        ws.column_dimensions["A"].width = 8
        ws.column_dimensions["B"].width = 105
        ws.merge_cells("A1:B1")
        ws["A1"] = title(group, language)
        ws.row_dimensions[1].height = 38
        current, previous = 3, None
        font = "Calibri" if language == "en" else "Nirmala UI"
        for number, record in enumerate(rows, 1):
            if previous != record["type"]:
                ws.merge_cells(start_row=current, start_column=1, end_row=current, end_column=2)
                ws.cell(current, 1, LABELS[language][list(QUOTAS).index(record["type"])])
                ws.row_dimensions[current].height = 30
                current += 1
                previous = record["type"]
            ws.cell(current, 1, f"Q{number}")
            ws.cell(current, 2, record[language][0])
            line_count = sum(max(1, math.ceil(len(line) / 85)) for line in record[language][0].split("\n"))
            ws.row_dimensions[current].height = max(42, line_count * 19 + 14)
            for cell in ws[current]:
                cell.fill = PatternFill("solid", fgColor="F2EFF9")
            current += 1
            for letter, option in zip(LETTERS, record[language][1:]):
                if option is None:
                    continue
                ws.cell(current, 1, f"{letter})")
                ws.cell(current, 2, option)
                ws.row_dimensions[current].height = max(26, math.ceil(len(option) / 85) * 19 + 6)
                current += 1
            current += 1
        for row in ws:
            for cell in row:
                cell.font = Font(name=font, size=12, color="252139")
                cell.alignment = Alignment(wrap_text=True, vertical="top")
                if cell.column == 1 and cell.value and str(cell.value).startswith("Q"):
                    cell.font = Font(name=font, size=12, bold=True, color="252139")
        for merged in ws.merged_cells.ranges:
            cell = ws.cell(merged.min_row, 1)
            cell.fill = PatternFill("solid", fgColor="302653")
            cell.font = Font(name=font, size=16 if merged.min_row == 1 else 12, bold=True, color="FFFFFF")
        ws.freeze_panes = "A3"
        ws.print_area = f"A1:B{ws.max_row}"
        ws.page_setup.orientation = "portrait"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
    wb.save(path)
    wb.close()
    # Exact allow-list: participant workbooks contain only title, instructions,
    # question numbers, text, option labels and options, including XML cell values.
    check = load_workbook(path)
    assert check.sheetnames == ["English", "Hindi"]
    for ws, language in zip(check, ("en", "hi")):
        allowed = {title(group, language), *LABELS[language], *(f"Q{n}" for n in range(1, 21)), *(f"{c})" for c in LETTERS)}
        for record in rows:
            allowed.update(value for value in record[language] if value is not None)
        actual = [cell.value for row in ws for cell in row if cell.value is not None]
        assert all(value in allowed for value in actual)
        assert sum(str(value) in {f"Q{n}" for n in range(1, 21)} for value in actual) == 20
        assert ws.sheet_state == "visible"
        for row in ws:
            for cell in row:
                assert cell.comment is None and cell.data_type != "f"
        expected_four_options = sum(record[language][3] is not None for record in rows)
        assert [cell.value for row in ws for cell in row if cell.value == "C)"] == ["C)"] * expected_four_options
        assert [cell.value for row in ws for cell in row if cell.value == "D)"] == ["D)"] * expected_four_options
    assert not check._external_links and not check.defined_names
    check.close()


def answer_workbook(path, sets):
    wb = Workbook()
    wb.remove(wb.active)
    for group, rows in sets.items():
        ws = wb.create_sheet(group)
        ws.append(["Question", "Source ID", "Type", "Difficulty", "Lesson", "Case study", "Correct answer", "Answer text — English", "सही उत्तर का पाठ — हिन्दी"])
        for number, record in enumerate(rows, 1):
            text = ["\n".join(f"{a}. {record[lang][LETTERS.index(a) + 1]}" for a in record["keys"]) for lang in ("en", "hi")]
            ws.append([f"Q{number}", record["id"], record["type"], record["source_difficulty"], record["lesson"], "Yes" if record["case_study"] else "No", record["answer"], *text])
        for row in ws:
            for cell in row:
                cell.font = Font(name="Nirmala UI", size=11)
                cell.alignment = Alignment(wrap_text=True, vertical="top")
        for cell in ws[1]:
            cell.fill = PatternFill("solid", fgColor="302653")
            cell.font = Font(name="Nirmala UI", size=11, bold=True, color="FFFFFF")
        for col, width in zip("ABCDEFGHI", (12, 30, 14, 14, 14, 14, 18, 80, 85)):
            ws.column_dimensions[col].width = width
        for number in range(2, 22):
            ws.row_dimensions[number].height = 150
        ws.freeze_panes = "C2"
        ws.auto_filter.ref = "A1:I21"
    wb.save(path)
    wb.close()
    check = load_workbook(path)
    for group, rows in sets.items():
        for number, record in enumerate(rows, 2):
            assert check[group].cell(number, 2).value == record["id"]
            assert check[group].cell(number, 7).value == record["answer"]
    check.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--new-draw", action="store_true")
    args = parser.parse_args()
    banks, _ = sources()
    manifest_path = ORGANIZER / "selection_manifest.json"
    seed = secrets.token_hex(16)
    if manifest_path.exists() and not args.new_draw:
        seed = json.loads(manifest_path.read_text())["seed"]
    selected, mixes = {}, {}
    bank_versions = {}
    for group in GROUPS:
        bank_path = ROOT / "prepared" / f"Gitanushilanam_2026_{group}_Bilingual_Questions.json"
        key_path = ROOT / "prepared" / f"Gitanushilanam_2026_{group}_Answer_Keys.json"
        prepared_bank = json.loads(bank_path.read_text(encoding="utf-8"))
        prepared_keys = json.loads(key_path.read_text(encoding="utf-8"))
        assert prepared_bank["bankVersion"] == prepared_keys["bankVersion"]
        by_id = {q["id"]: q for q in prepared_bank["questions"]}
        keys_by_id = {k["questionId"]: k for k in prepared_keys["answers"]}
        for record in banks[group]:
            assert keys_by_id[record["id"]]["correctOptionIds"] == record["keys"], "Rebuild the complete question banks first"
            for language in ("en", "hi"):
                q = by_id[record["id"]]["languages"][language]
                assert q["question"] == record[language][0], "Rebuild the complete question banks first"
                assert [o["text"] for o in q["options"]] == [o for o in record[language][1:] if o is not None], "Rebuild the complete question banks first"
        bank_versions[group] = prepared_bank["bankVersion"]
        eligible = [{**r, "type": TYPE_ALIASES.get(r["type"], r["type"]),
                     "source_difficulty": r["difficulty"],
                     "difficulty": "Hard" if r["difficulty"] == "Complex / Verse-based" else r["difficulty"]}
                    for r in banks[group]]
        selected[group], mixes[group] = select(group, eligible, seed)
    PARTICIPANTS.mkdir(parents=True, exist_ok=True)
    ORGANIZER.mkdir(parents=True, exist_ok=True)
    report = {"seed": seed, "difficulty_target_percent": dict(zip(LEVELS, (30, 50, 20))),
              "bank_versions": bank_versions,
              "source_sha256": {k: hashlib.sha256(p.read_bytes()).hexdigest() for k, p in SOURCES.items()},
              "youth_adult_rules": "Same type and difficulty ratios. Complex / Verse-based uses the Hard selection bucket. Chapter-only source: no six-lesson constraint or case-study quota.",
              "sets": {}}
    for group, rows in selected.items():
        participant_workbook(PARTICIPANTS / f"Gitanushilanam_2026_{group}_20Q_Bilingual.xlsx", group, rows)
        for language in ("en", "hi"):
            path = PARTICIPANTS / f"Gitanushilanam_2026_{group}_20Q_{language.upper()}.md"
            path.write_text(participant_content(group, rows, language), encoding="utf-8")
        report["sets"][group] = {
            "type_counts": dict(QUOTAS),
            "difficulty_by_type": {t: dict(zip(LEVELS, counts)) for t, counts in mixes[group].items()},
            "lesson_counts": dict(Counter(r["lesson"] for r in rows)),
            "case_study_count": sum(r["case_study"] for r in rows),
            "questions": [{"number": n, "id": r["id"], "type": r["type"], "difficulty_bucket": r["difficulty"], "source_difficulty": r["source_difficulty"], "lesson": r["lesson"], "case_study": r["case_study"]} for n, r in enumerate(rows, 1)],
        }
        print(group, "20 questions,", len(report["sets"][group]["lesson_counts"]), "lessons,", report["sets"][group]["case_study_count"], "case studies")
        print("  Difficulty:", report["sets"][group]["difficulty_by_type"])
        print("  Lessons:", report["sets"][group]["lesson_counts"])
    answer_workbook(ORGANIZER / "Gitanushilanam_2026_20Q_Answer_Keys.xlsx", selected)
    manifest_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Verified: exact quotas, eligible unique questions, lesson limits, case-study context, both languages, and separate keys.")


if __name__ == "__main__":
    main()
