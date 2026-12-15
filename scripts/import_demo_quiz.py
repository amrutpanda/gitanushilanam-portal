"""Validate the two private sample papers and import them into QUIZ_DB."""
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
EXAM = "demo-v1"
# Remove counts in the stems, without changing the options or their order.
STEMS = {
    "en": {
        5: "Which of Arjuna’s actions mark a turning point in the Bhagavad Gita?",
        10: "Which option gives the correct sequence in the chain of downfall, from start to finish?",
        11: "What must a person be free from to attain lasting peace?",
    },
    "hi": {
        5: "अर्जुन के कौन-कौन से कार्य भगवद्गीता में एक महत्वपूर्ण मोड़ लाते हैं?",
        10: "किस विकल्प में पतन की श्रृंखला का आरंभ से अंत तक सही क्रम दिया गया है?",
        11: "वास्तविक शांति पाने के लिए मनुष्य को किन चीज़ों से मुक्त होना चाहिए?",
    },
}
TERMS = {"dhīra": "धीर", "viṣāda": "विषाद", "svadharma": "स्वधर्म", "prasāda": "प्रसाद", "titikṣasva": "तितिक्षस्व"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def text(node):
    raw = "".join(t.text or "" for t in node.findall(".//w:t", NS))
    return " ".join(raw.split())


def read_paper(language, suffix):
    source = ROOT / "exam_questions" / f"Gitanushilanam_2026_Sample_Quiz_{suffix}.docx"
    with ZipFile(source) as document:
        root = ET.fromstring(document.read("word/document.xml"))
    paras = [text(p) for p in root.findall("w:body/w:p", NS) if text(p)]
    table, = root.findall("w:body/w:tbl", NS)
    rows = table.findall("w:tr", NS)[1:]
    starts = [i for i, line in enumerate(paras) if re.match(r"^(Q|प्र\.)\d\d\.", line)]
    require(len(rows) == len(starts) == 15, "Expected 15 questions with keys")
    questions, key = [], []
    for number, (i, row) in enumerate(zip(starts, rows), 1):
        error = f"Check {language} question {number}"
        header, stem, *choices = paras[i:i + 6]
        require(header.startswith(("Q" if language == "en" else "प्र.") + f"{number:02d}."), error)
        require(len(choices) == 4 and all(c.startswith(letter + ")") for c, letter in zip(choices, "ABCD")), error)
        qid, answers, *_ = map(text, row.findall("w:tc", NS))
        require(qid == f"Q{number:02d}" and re.fullmatch(r"[A-D](, *[A-D])*", answers), error)
        letters = re.findall("[A-D]", answers)
        multiple = "MULTI" in header
        require(len(set(letters)) == len(letters) and multiple == (len(letters) > 1), error)
        key.append(sum(1 << "ABCD".index(c) for c in letters))
        stem = STEMS[language].get(number, stem)
        stem = re.sub(r" *\((Select ALL that apply|सभी सही उत्तर चुनें)\)$", "", stem)
        options = [c[2:].strip() for c in choices]
        if language == "hi":
            for old, new in TERMS.items():
                options = [o.replace(old, new) for o in options]
            require(all(re.search("[ऀ-ॿ]", t) and not re.search("[a-zA-Z]", t) for t in [stem, *options]), error)
        require(stem and all(options) and len(set(options)) == 4, error)
        questions.append({"text": stem, "options": options, "multiple": multiple})
    return questions, key


def papers():
    rows = []
    for lang, suffix in [("en", "Eng"), ("hi", "Hindi_v2")]:
        questions, key = read_paper(lang, suffix)
        require(sum(q["multiple"] for q in questions) == 8, "Check multi-select count")
        rows.append((EXAM, lang, json.dumps(questions, ensure_ascii=False), json.dumps(key)))
    require(rows[0][3] == rows[1][3], "Language keys differ")
    return rows


def import_papers(target, rows):
    # Parameterize with SQLite, then pass a private file to Wrangler, never a key on the command line.
    db = sqlite3.connect(":memory:")
    db.executescript((ROOT / "migrations-quiz/0001_quiz.sql").read_text())
    db.executemany("INSERT INTO quiz_papers VALUES (?,?,?,?)", rows)
    sql = "\n".join(s.replace("INSERT INTO", "INSERT OR IGNORE INTO", 1) for s in db.iterdump() if s.startswith("INSERT INTO"))
    require(len(sql.splitlines()) == 2, "Unexpected paper data")
    if target == "check":
        return
    with tempfile.TemporaryDirectory() as directory:
        def execute(*args):
            cmd = [str(ROOT / "node_modules/.bin/wrangler"), "d1", "execute", "QUIZ_DB", "--" + target, "--json", *args]
            proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, timeout=120,
                                  env={**os.environ, "WRANGLER_LOG_PATH": directory + "/wrangler.log",
                                       "WRANGLER_LOG_SANITIZE": "true", "WRANGLER_SEND_METRICS": "false"})
            require(proc.returncode == 0, f"Wrangler {target} quiz import failed")
            return proc.stdout
        path = Path(directory) / "quiz.sql"
        path.write_text(sql, encoding="utf-8")
        execute("--file", str(path), "--yes")
        data = execute("--command", "SELECT exam,language,questions,answer_key FROM quiz_papers WHERE exam='demo-v1' ORDER BY language")
        saved = json.loads(data)[0]["results"]
        require([tuple(r[c] for c in ("exam", "language", "questions", "answer_key")) for r in saved] == rows,
                "A published paper differs. Keep existing attempts intact and use a new version.")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["check", "local", "remote"], default="check", nargs="?")
    args = parser.parse_args()
    import_papers(args.target, papers())
    print(f"{args.target}: verified 15 questions in each language and matching grading keys.")
