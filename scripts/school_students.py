"""One reviewed workbook per school. Preview locally, reserve registry numbers,
prepare recoverable login sheets, then import and verify before publishing copies.
See docs/school-registration.md for commands and the private plan format.
"""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import tempfile

from school_xlsx import LOGIN_SHEET, SHORT, check, normal, read_sheet, render, roster

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".backups/school-students"
BOOKS = ROOT / "school_registration_excels/School Workbooks"
REGISTRY = "MENTORS_DB"
DB = "SCHOOL_STUDENTS_DB"
SCHOOL = ("school_id", "name", "state", "district", "place")
IMPORT = ("school_id", "roster_hash", "row_count")
STUDENT = ("school_id", "student_no", "registration_no", "name", "email", "participant_group",
           "age", "gender", "phone", "whatsapp", "source_batch", "roster_hash", "source_row",
           "review_reason", "login_digest")
TABLES = {"schools": SCHOOL, "school_imports": IMPORT, "school_students": STUDENT}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def school_key(row):
    # Keep in sync with registerMentor's JSON.stringify and NFKC normalization.
    return digest(canonical([normal(row[k]) for k in SCHOOL[1:]]))


def login_digest(key, code):
    check(re.fullmatch(r"[1-9][0-9]{15}", code), "Invalid login format")
    return hmac.digest(key, b"school-login-v1:" + code.encode("ascii"), "sha256").hex()


def issue(used):
    while True:
        code = str(secrets.randbelow(9 * 10**15) + 10**15)
        if code not in used:
            used.add(code)
            return code


def write_private(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    check(not path.is_symlink(), "Refusing a symlink")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def d1(binding, sql, *, write=False):
    # No student details, credentials or query responses in command history or console.
    with tempfile.TemporaryDirectory(dir=PRIVATE) as temp:
        args = [str(ROOT / "node_modules/.bin/wrangler"), "d1", "execute", binding, "--remote", "--json"]
        if write:
            sqlfile = Path(temp)/"data.sql"
            sqlfile.write_text(sql, encoding="utf-8")
            args += ["--file", str(sqlfile), "--yes"]
        else:
            check(sql.startswith("SELECT "), "Expected a read-only query")
            args += ["--command", sql]
        p = subprocess.run(args, cwd=ROOT, capture_output=True, timeout=240,
                           env={**os.environ, "WRANGLER_LOG_SANITIZE": "true", "WRANGLER_SEND_METRICS": "false",
                                "WRANGLER_LOG_PATH": str(Path(temp)/"wrangler.log")})
        check(p.returncode == 0, f"Wrangler failed for {binding}. Check login and connectivity.")
        # File uploads may return no JSON. Both writers always read back the saved rows.
        if write:
            return
        result = json.loads(p.stdout)
        check(len(result) == 1 and result[0].get("success") is True
              and isinstance(result[0].get("results"), list), "Missing D1 result")
        return result[0]["results"]


def quoted(value):
    if value is None:
        return "NULL"
    if type(value) is int:
        return str(value)
    check(isinstance(value, str) and "\0" not in value, "Invalid field")
    return "'" + value.replace("'", "''") + "'"


def registry_sql(config):
    key = quoted(school_key(config))
    fields = ",".join(quoted(config[k]) for k in SCHOOL[1:])
    return f"""INSERT INTO mentor_schools (registration_id,identity_key,name,state,district,place)
SELECT COALESCE((SELECT MAX(registration_id) FROM mentor_schools),9999)+1,{key},{fields}
WHERE NOT EXISTS (SELECT 1 FROM mentor_schools WHERE identity_key={key});"""


def registry(plans, reserve):
    def fetch():
        return d1(REGISTRY, "SELECT registration_id AS school_id,name,state,district,place,identity_key FROM mentor_schools")
    live = fetch()
    needed = []
    for plan in plans:
        if "school_id" in plan:
            row, = [s for s in live if s["school_id"] == plan["school_id"]]
            check(normal(plan["match"]) in normal(row["name"]), "School ID does not match the approved campus")
        elif not any(s["identity_key"] == school_key(plan) for s in live):
            check(not any(normal(s["name"]) == normal(plan["name"]) and normal(s["district"]) == normal(plan["district"])
                          for s in live), "Verify the similar campus in the school registry")
            needed.append(registry_sql(plan))
    if needed:
        check(reserve, "Reserve missing school numbers first")
        d1(REGISTRY, "\n".join(needed), write=True)
        live = fetch()
    mapped = []
    for plan in plans:
        if "school_id" in plan:
            row, = [s for s in live if s["school_id"] == plan["school_id"]]
        else:
            row, = [s for s in live if s["identity_key"] == school_key(plan)]
        mapped.append({col: row[col] for col in SCHOOL})
    check(len({s["school_id"] for s in mapped}) == len(plans), "One workbook per school required")
    return mapped


def load_inputs():
    plans = json.loads((PRIVATE/"rosters.json").read_text(encoding="utf-8"))
    inputs = []
    for plan in plans:
        name = plan["filename"]
        check(name == Path(name).name and name.endswith(".xlsx"), "Invalid workbook filename")
        target = BOOKS / name
        backup = PRIVATE/"originals"/name
        check(target.is_file() and not target.is_symlink(), "Missing workbook")
        tracked = subprocess.run(["git", "ls-files", "--error-unmatch", "--", name], cwd=BOOKS, capture_output=True)
        ignored = subprocess.run(["git", "check-ignore", "--quiet", "--", name], cwd=BOOKS)
        check(tracked.returncode == 1 and ignored.returncode == 0, "Exclude working copies from Git before generation")
        original = (backup if backup.exists() else target).read_bytes()
        check(digest(original) == plan["sha256"], "Source workbook changed. Review before importing.")
        people, fills, drops = roster(original, plan)
        inputs.append((original, people, fills, drops))
    check(len({p["filename"] for p in plans}) == len(plans) > 0, "Invalid roster list")
    return plans, inputs


def records(school, rows):
    sid = school["school_id"]
    fingerprint = digest(canonical([sid, rows]))
    data = [dict(row, school_id=sid, student_no=i, registration_no=f"{sid:05d}{i:05d}",
                 roster_hash=fingerprint) for i, row in enumerate(rows, 1)]
    return data, dict(school_id=sid, roster_hash=fingerprint, row_count=len(data))


def verify_book(book, original, people, fills, drops, sid):
    source, hidden = read_sheet(original, "Students")
    for n in fills:
        source[n]["D"] = "Sub-Junior (Class 3–5)"
    for n in drops:
        source.pop(n)
        hidden.add(n)
    check(read_sheet(book, "Students") == (source, hidden), "Student cells or visibility changed")
    check(read_sheet(book, "Instructions") == read_sheet(original, "Instructions"), "Instructions changed")
    sheet, concealed = read_sheet(book, LOGIN_SHEET)
    active = [x for x in people if not x["review_reason"]]
    check(not concealed and len(sheet) == len(active)+4 and sheet[4]["E"] == "Login ID"
          and sheet[2]["A"].startswith(f"School {sid} "), "Check school or login row count")
    codes = []
    for i, student in enumerate(active, 5):
        line = sheet[i]
        expected = [str(student["student_no"]), student["name"], SHORT[student["participant_group"]], student["email"]]
        check([line[k] for k in "ABCD"] == expected, "Login details out of order")
        codes.append(line["E"])
    return codes


def stage(plans, inputs, schools, key, prepare):
    tables = {name: [] for name in TABLES}
    used = set()
    for plan, (original, rows, fills, drops), school in zip(plans, inputs, schools, strict=True):
        people, info = records(school, rows)
        name = plan["filename"]
        path = PRIVATE/"staged"/name
        backup = PRIVATE/"originals"/name
        if not path.exists():
            check(prepare and not backup.exists(), "Missing staged copy. Do not regenerate existing credentials.")
            for r in people:
                if not r["review_reason"]:
                    r["code"] = issue(used)
            book = render(original, Path(name).stem, school["school_id"], people, fills, drops)
            codes = verify_book(book, original, people, fills, drops, school["school_id"])
            check(codes == [x["code"] for x in people if "code" in x], "Credentials changed when writing")
            write_private(path, book)
        else:
            book = path.read_bytes()
            codes = verify_book(book, original, people, fills, drops, school["school_id"])
            check(len(set(codes)) == len(codes) and used.isdisjoint(codes), "Repeated Login ID")
            used.update(codes)
        check((BOOKS/name).read_bytes() in (original, book), "A working copy was edited. Review first.")
        if not backup.exists():
            write_private(backup, original)
        iterator = iter(codes)
        for r in people:
            r.pop("code", None)
            r["login_digest"] = None if r["review_reason"] else login_digest(key, next(iterator))
        tables["schools"].append(school)
        tables["school_imports"].append(info)
        tables["school_students"].extend(people)
        print("School", school["school_id"], "records", len(people), "logins", len(codes))
    return tables


def import_sql(tables):
    statements = []
    for name, columns in TABLES.items():
        values = tables[name]
        for i in range(0, len(values), 30):
            batch = ["(" + ",".join(quoted(r[c]) for c in columns) + ")" for r in values[i:i+30]]
            sql = f"INSERT INTO {name} ({','.join(columns)}) VALUES " + ",\n".join(batch) + ";"
            check(len(sql.encode()) < 98000, "SQL batch too large")
            statements.append(sql)
    return "\n".join(statements)


def test_import(sql):
    schema = (ROOT/"migrations-school-students/0001_school_students.sql").read_text()
    conn = sqlite3.connect(":memory:")
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.executescript(schema)
        conn.executescript(sql)
        check(not conn.execute("PRAGMA foreign_key_check").fetchall(), "Invalid school link")
    finally:
        conn.close()


def reconcile(tables, *, allow_insert=False):
    missing = set()
    school_ids = {r["school_id"] for r in tables["schools"]}
    for name, columns in TABLES.items():
        fields = ",".join(columns)
        ids = ",".join(str(i) for i in sorted(school_ids))
        remote = d1(DB, f"SELECT {fields} FROM {name} WHERE school_id IN ({ids})")
        for sid in school_ids:
            local = [r for r in tables[name] if r["school_id"] == sid]
            actual = [r for r in remote if r["school_id"] == sid]
            if name == "schools" and not actual and allow_insert:
                missing.add(sid)
            if sid in missing:
                check(not actual, "Inconsistent remote data")
            else:
                check(sorted(map(canonical, local)) == sorted(map(canonical, actual)),
                      f"Database mismatch in {name} for {sid}. No credentials will be replaced.")
    if missing:
        subset = {t: [r for r in rows if r["school_id"] in missing] for t, rows in tables.items()}
        d1(DB, import_sql(subset), write=True)
        reconcile(tables)
    return len(missing)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["preview", "reserve", "prepare", "apply", "verify"])
    action = parser.parse_args().action
    check(PRIVATE.stat().st_mode & 0o077 == 0 and BOOKS.stat().st_mode & 0o077 == 0, "Private directories required")
    plans, inputs = load_inputs()
    print("School count", len(plans), "records", sum(len(i[1]) for i in inputs),
          "assigned groups", sum(len(i[2]) for i in inputs), "duplicates removed", sum(len(i[3]) for i in inputs))
    if action == "preview":
        return
    schools = registry(plans, action == "reserve")
    if action == "reserve":
        print("Registry IDs in plan order", [s["school_id"] for s in schools])
        return
    keyfile = PRIVATE/"login.key"
    if not keyfile.exists():
        check(action == "prepare" and not (PRIVATE/"staged").exists(), "Missing original login key")
        with keyfile.open("xb") as f:
            f.write(secrets.token_bytes(32))
    check(not keyfile.is_symlink() and keyfile.stat().st_mode & 0o077 == 0, "Key must be private")
    key = keyfile.read_bytes()
    check(len(key) == 32, "Wrong key length")
    tables = stage(plans, inputs, schools, key, action == "prepare")
    test_import(import_sql(tables))
    if action == "prepare":
        print("Staged copies verified against the local schema")
        return
    added = reconcile(tables, allow_insert=action == "apply")
    print("D1 verified, newly imported schools", added)
    for plan in plans:
        target = BOOKS/plan["filename"]
        final = (PRIVATE/"staged"/target.name).read_bytes()
        if target.read_bytes() != final:
            check(action == "apply" and digest(target.read_bytes()) == plan["sha256"], "Working workbook mismatch")
            write_private(target, final)
        check(target.read_bytes() == final, "Published copy did not match staging")
    print("All published workbooks verified")


if __name__ == "__main__":
    main()
