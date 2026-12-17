"""Prepare the supplied question banks as bilingual Excel files; no database access.

Run from the portal root:
  .backups/export-venv/bin/python exam_questions/preparation/build_workbooks.py
Requires openpyxl. Inputs and hand-translated Hindi content live beside this script.
"""

from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "prepared"
LETTERS = "ABCD"
SOURCES = {
    "school": ROOT / "Gitanushilanam_2026_Junior_Senior_Source_EN.xlsx",
    "adult": ROOT / "Gitanushilanam_2026_Youth_Adult_Source_EN.xlsx",
}
GROUPS = {
    "Junior": ("जूनियर", 74),
    "Senior": ("सीनियर", 84),
    "Youth_Adult": ("युवा/वयस्क", 50),
}
TYPES = {
    "MCQ-S": "एक सही उत्तर",
    "MCQ-M": "एक से अधिक सही उत्तर",
    "TF": "सत्य/असत्य",
    "Match": "मिलान करें",
    "Arrange": "सही क्रम में लगाएँ",
    "MCQ - Single Answer": "एक सही उत्तर",
    "MCQ - Multiple Answers": "एक से अधिक सही उत्तर",
    "True / False": "सत्य/असत्य",
    "Match the Following": "मिलान करें",
    "Arrange in Order": "सही क्रम में लगाएँ",
}
DIFFICULTIES = {
    "Easy": "सरल", "Medium": "मध्यम", "Hard": "कठिन",
    "Complex / Verse-based": "जटिल/श्लोक-आधारित",
}
HEADERS = {
    "en": ["No.", "Question ID", "Type", "Lesson / Chapter", "Difficulty",
           "Question", "Option A", "Option B", "Option C", "Option D",
           "Correct answer", "Correct answer text", "Verse reference"],
    "hi": ["क्रमांक", "प्रश्न ID", "प्रकार", "पाठ / अध्याय", "कठिनाई",
           "प्रश्न", "विकल्प A", "विकल्प B", "विकल्प C", "विकल्प D",
           "सही उत्तर", "सही उत्तर का पाठ", "श्लोक संदर्भ"],
}
WIDTHS = [7, 29, 25, 15, 22, 72, 32, 32, 32, 32, 16, 50, 22]


def translations(filename):
    rows = json.loads((ROOT / "preparation" / filename).read_text(encoding="utf-8"))
    result = {r[0]: r[1:] for r in rows}
    assert len(rows) == len(result), "Duplicate translation IDs"
    return result


def sources():
    translations_school = translations("hindi_junior_senior.json")
    translations_adult = translations("hindi_youth_adult.json")
    banks = {group: [] for group in GROUPS}
    exclusions = []
    seen = set()
    for kind, path in SOURCES.items():
        wb = load_workbook(path, data_only=True)
        for row_number, row in enumerate(wb.worksheets[0].values, 1):
            if row_number == 1:
                continue
            if kind == "school":
                qid, group, lesson, qtype, difficulty, question, *rest = row
                options, answer, case_study = rest[:4], rest[4], rest[6]
                assert case_study in ("Yes", "No"), qid
                assert group in ("Both", "Junior", "Senior"), qid
                targets = ["Junior", "Senior"] if group == "Both" else [group]
                translated = translations_school[qid]
                reference = None
            else:
                number, qtype, difficulty, question, *rest = row
                assert isinstance(number, int)
                qid = f"YA-{number:03d}"
                lesson, targets = "Chapter 2", ["Youth_Adult"]
                options, answer, reference = rest[:4], rest[4], rest[7]
                translated = translations_adult[qid]
                case_study = "No"
            assert qid not in seen, qid
            seen.add(qid)
            assert qtype in TYPES and difficulty in DIFFICULTIES, qid
            assert re.fullmatch(r"[A-D](,\s*[A-D])*", answer), qid
            keys = [a.strip() for a in answer.split(",")]
            assert len(keys) == len(set(keys)), qid
            assert all(options[LETTERS.index(a)] for a in keys), qid
            assert (len(keys) > 1) == (qtype in ("MCQ-M", "MCQ - Multiple Answers")), qid
            assert len(translated) == 1 + sum(o is not None for o in options), qid
            assert re.search(r"[\u0900-\u097f]", translated[0]), qid
            assert all(isinstance(t, str) and t.strip() for t in translated), qid
            record = {
                "id": qid, "type": qtype, "lesson": lesson, "difficulty": difficulty,
                "en": [question, *options],
                "hi": [*translated, *([None] * (5 - len(translated)))],
                "answer": answer, "keys": keys, "reference": reference,
                "case_study": case_study == "Yes",
                "source": {"file": path.name, "sheet": wb.worksheets[0].title,
                           "row": row_number, "question_id": row[0],
                           "group": row[1] if kind == "school" else "Youth/Adult"},
            }
            for target in targets:
                banks[target].append(record)
        wb.close()
    assert seen == set(translations_school) | set(translations_adult)
    assert len(seen) == 151 and not exclusions
    for group, rows in banks.items():
        assert len(rows) == GROUPS[group][1], group
    return banks, exclusions


def values(number, record, language):
    question, *options = record[language]
    answer_text = "\n".join(f"{a}. {options[LETTERS.index(a)]}" for a in record["keys"])
    lesson = record["lesson"]
    if language == "hi" and lesson == "Chapter 2":
        lesson = "अध्याय 2"
    return [number, record["id"], record["type"] if language == "en" else TYPES[record["type"]],
            lesson, record["difficulty"] if language == "en" else DIFFICULTIES[record["difficulty"]],
            question, *options, record["answer"], answer_text, record["reference"]]


def make_sheet(wb, group, records, language):
    ws = wb.create_sheet("English" if language == "en" else "Hindi")
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_view.showGridLines = False
    ws.sheet_view.zoomScale = 80
    font_name = "Calibri" if language == "en" else "Nirmala UI"
    label = group.replace("_", "/") if language == "en" else GROUPS[group][0]
    ws.merge_cells("A1:M1")
    ws["A1"] = f"Gitanushilanam 2026 | {label} | {'English' if language == 'en' else 'हिन्दी'}"
    ws["A1"].fill = PatternFill("solid", fgColor="272151")
    ws["A1"].font = Font(name=font_name, size=20, bold=True, color="FFFFFF")
    ws["A1"].alignment = Alignment(vertical="center", indent=1)
    ws.row_dimensions[1].height = 42
    ws.merge_cells("A2:M2")
    ws["A2"] = (
        f"{len(records)} questions • Organizer copy with supplied answer keys • Case-study questions included; explanations omitted"
        if language == "en" else
        f"{len(records)} प्रश्न • आयोजक की प्रति, मूल उत्तर-कुंजी सहित • केस-स्टडी प्रश्न शामिल हैं; व्याख्याएँ नहीं हैं"
    )
    ws["A2"].font = Font(name=font_name, size=12, color="272151")
    ws["A2"].fill = PatternFill("solid", fgColor="FFF4DB")
    ws["A2"].alignment = Alignment(vertical="center", indent=1)
    ws.row_dimensions[2].height = 30
    ws.append([])
    for col, header in enumerate(HEADERS[language], 1):
        cell = ws.cell(4, col, header)
        cell.fill = PatternFill("solid", fgColor="40346C")
        cell.font = Font(name=font_name, size=11, color="FFFFFF", bold=True)
        cell.alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[4].height = 36
    for number, record in enumerate(records, 1):
        row_index = number + 4
        row_values = values(number, record, language)
        for col, value in enumerate(row_values, 1):
            cell = ws.cell(row_index, col, value)
            cell.font = Font(name=font_name, size=11, color="252139", bold=col == 11)
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            cell.fill = PatternFill("solid", fgColor=("E7F2E7" if col in (11, 12) else "FFFFFF" if number % 2 else "F7F5FC"))
            cell.border = Border(bottom=Side(style="hair", color="DDD8E7"))
        # Leave generous space for Devanagari shaping and multi-line matching items.
        lines = max(sum(max(1, math.ceil(len(line) / (WIDTHS[i] * (0.8 if language == "hi" else 0.95))))
                        for line in str(value or "").split("\n"))
                    for i, value in enumerate(row_values))
        ws.row_dimensions[row_index].height = min(400, max(100, lines * 18 + 20))
    for col, width in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.freeze_panes = "C5"
    ws.auto_filter.ref = f"A4:M{ws.max_row}"
    ws.print_title_rows = "1:4"
    ws.print_area = f"A1:M{ws.max_row}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A3
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.oddFooter.center.text = "Page &P of &N"
    return ws


def verify_workbook(path, records):
    wb = load_workbook(path)
    assert wb.sheetnames == ["English", "Hindi"]
    for sheet, language in zip(wb, ("en", "hi")):
        assert sheet.max_row == len(records) + 4
        assert sheet.max_column == 13
        for number, record in enumerate(records, 1):
            actual = [c.value for c in sheet[number + 4]]
            assert actual == values(number, record, language), (path.name, number, language)
            assert all(c.data_type != "f" for c in sheet[number + 4]), "Unexpected formula"
        assert sheet.sheet_state == "visible"
        assert sheet.auto_filter.ref == f"A4:M{sheet.max_row}"
    assert not wb._external_links
    wb.close()


def export_structured_bank(group, records):
    """Save organizer data with stable bilingual options and keys for later work."""
    aliases = {"MCQ - Single Answer": "MCQ-S", "MCQ - Multiple Answers": "MCQ-M",
               "True / False": "TF", "Match the Following": "Match", "Arrange in Order": "Arrange"}
    parents = {"CS1-JR-MCQ-S-M-002": "CS1-JR-MCQ-S-M-001",
               "CS2-SR-MCQ-M-H-002": "CS2-SR-MCQ-M-H-001"}
    questions = []
    for record in records:
        languages = {
            lang: {"question": record[lang][0],
                   "options": [{"id": letter, "text": option}
                               for letter, option in zip(LETTERS, record[lang][1:]) if option is not None]}
            for lang in ("en", "hi")
        }
        questions.append({
            "id": record["id"], "category": group, "source": record["source"],
            "type": aliases.get(record["type"], record["type"]), "sourceType": record["type"],
            "responseMode": "multi_select" if len(record["keys"]) > 1 else "single_select",
            "lesson": record["lesson"], "difficulty": record["difficulty"],
            "selectionDifficulty": "Hard" if record["difficulty"] == "Complex / Verse-based" else record["difficulty"],
            "caseStudy": record["case_study"], "caseStudyParentId": parents.get(record["id"]),
            "verseReference": record["reference"], "languages": languages,
            "correctOptionIds": record["keys"],
            "correctAnswerText": {lang: [record[lang][LETTERS.index(k) + 1] for k in record["keys"]] for lang in ("en", "hi")},
        })
    version = "prepared-" + hashlib.sha256(json.dumps(questions, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:16]
    metadata = {"schemaVersion": 1, "bankVersion": version, "category": group, "questionCount": len(questions),
               "sourceHashes": {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                for p in SOURCES.values() if any(r["source"]["file"] == p.name for r in records)}}
    public_questions = [{k: v for k, v in q.items() if k not in ("correctOptionIds", "correctAnswerText")} for q in questions]
    answer_keys = [{"questionId": q["id"], "correctOptionIds": q["correctOptionIds"],
                    "correctAnswerText": q["correctAnswerText"]} for q in questions]
    outputs = {
        "Bilingual_Questions": {**metadata, "questions": public_questions},
        "Answer_Keys": {**metadata, "answers": answer_keys},
    }
    for suffix, payload in outputs.items():
        path = OUT / f"Gitanushilanam_2026_{group}_{suffix}.json"
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        assert json.loads(path.read_text(encoding="utf-8")) == payload
    assert {q["id"] for q in public_questions} == {a["questionId"] for a in answer_keys}
    assert all("correctOptionIds" not in q and "correctAnswerText" not in q for q in public_questions)
    for question in questions:
        for lang in ("en", "hi"):
            options = {o["id"]: o["text"] for o in question["languages"][lang]["options"]}
            assert [options[k] for k in question["correctOptionIds"]] == question["correctAnswerText"][lang]
    print(f"  Separate bilingual questions and answer keys verified; bank version {version}")


def main():
    banks, exclusions = sources()
    before = {k: hashlib.sha256(p.read_bytes()).hexdigest() for k, p in SOURCES.items()}
    OUT.mkdir(exist_ok=True)
    for group, records in banks.items():
        path = OUT / f"Gitanushilanam_2026_{group}_Bilingual_Question_Bank.xlsx"
        wb = Workbook()
        wb.remove(wb.active)
        wb.properties.title = f"Gitanushilanam 2026 {group.replace('_', '/')} bilingual question bank"
        wb.properties.creator = "Gitanushilanam"
        for language in ("en", "hi"):
            make_sheet(wb, group, records, language)
        wb.save(path)
        wb.close()
        verify_workbook(path, records)
        export_structured_bank(group, records)
        print(f"{path.relative_to(ROOT)}: {len(records)} English + {len(records)} Hindi; verified")
        print("  Question types:", dict(Counter(r["type"] for r in records)))
    assert before == {k: hashlib.sha256(p.read_bytes()).hexdigest() for k, p in SOURCES.items()}
    print("Original source files unchanged. All 151 distinct source questions included; explanations omitted.")


if __name__ == "__main__":
    main()
