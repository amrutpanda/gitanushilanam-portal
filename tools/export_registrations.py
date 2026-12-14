"""Generate private workbooks from a Wrangler D1 JSON snapshot and the NVS directory.

Requires Python 3.10+, openpyxl and Poppler (pdftotext).
From a logged-in project checkout, with the project dependencies installed:
    python3 tools/export_registrations.py exports/ --remote
For an existing Wrangler JSON snapshot, use --snapshot FILE instead of --remote.
The PDF can be supplied offline with --directory-pdf FILE.
The shareable JNV sheet includes only published school contacts and student counts.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import unicodedata
from collections import Counter, defaultdict
from itertools import chain
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

if __package__:
    from . import jnv_summary
else:
    import jnv_summary

DIRECTORY_URL = "https://www.indiacustomercare.com/sites/default/files/Directory-23-2024_0.pdf"
GROUPS = {"sub_junior": "Sub-junior", "junior": "Junior", "senior": "Senior", "youth_adult": "Youth / Adult"}
DIRECTORY_SHA256 = "051515e84e7b82654fdbbb3bcfd4e5c7e27af5cad5f187f385f625f2b57b6ca5"
EVENTS = {"bhagavad_gita_quiz": "Bhagavad Gita Quiz", "shloka_recitation": "Shloka Recitation",
          "animated_bg_video": "Gita Reel Making Challenge", "treasure_hunt": "Treasure Hunt"}
FIELDS = {"id": "Registration ID", "name": "Participant", "email": "Email", "phone": "Phone",
          "whatsapp": "WhatsApp", "age": "Age", "gender": "Gender", "participant_group": "Participant group",
          "registration_type": "Registration type", "institution_organization": "School / institution",
          "country": "Country", "state": "State", "city": "City", "heard_from": "Heard from",
          "created_at": "Registered at (database time)"}
EMAIL = re.compile(r"[\w.%+\-]+@[\w.\-]+\.[a-zA-Z]{2,}")
JNV = re.compile(
    r"(?<![a-z])(?:[pj]\s*[.\- ]*m\s*shri\s*)?j[\W_]*n[\W_]*v"
    r"|jnn\s+bagudi[\s,]+balasore|jaw[ha]*a[hrw]+\s*(?:nav|naodaya)"
    r"|n[ao]?[vwy][ao]?\s*y?dh?[ao]?y|नवोदय|जे\s*\.?\s*एन\s*\.?\s*वी", re.I
)
NON_JNV = re.compile(r"\b(?:jnvu|jnvui|jnvm|jnvmic|purvodaya|university|degree college|nursing|medical college)\b", re.I)


def norm(value):
    value = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return " ".join(re.findall(r"[a-z0-9]+", value))


def state_key(value):
    value = norm(value).removesuffix(" u t").replace(" and ", " ")
    return {"a n islands": "andaman nicobar islands", "orissa": "odisha"}.get(value, value)


def read_directory(pdf):
    if hashlib.sha256(Path(pdf).read_bytes()).hexdigest() != DIRECTORY_SHA256:
        raise ValueError("Expected the 2023–24 NVS directory PDF linked by this exporter")
    layout = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True)
    layout = layout.split("Total JNVs 576", 1)[0]
    schools = {}
    state = None
    block = None
    for page, content in enumerate(layout.split("\f"), 1):
        for line in content.splitlines():
            heading = re.search(r"^\s*([A-Z][A-Z. &-]+)\s*\(\d+ JNVS?\)", line, re.I)
            if heading:
                state = " ".join(heading[1].strip().split())
                continue
            match = re.match(r"^\s{0,8}(\d{1,3})\.?[ \t]+\S", line)
            if match and int(match[1]) == len(schools) + 1:
                block = {"page": page, "state": state, "lines": []}
                schools[int(match[1])] = block
                line = " " * match.end(1) + line[match.end(1):].lstrip(".")
            if block and line.strip() and "Address of JNVs" not in line:
                block["lines"].append(line)
    if len(schools) != 661:
        raise ValueError("The expected 661 directory entries could not be read")
    for school in schools.values():
        address = []
        district = ""
        pending_district = False
        emails, phones = [], []
        for line in school.pop("lines"):
            # The chairman/district administration occupies the right-hand column.
            left = line[:98]
            email_text = re.sub(r"@ +", "@", left).replace(".comwww.", ".com www.")
            emails.extend(e for e in EMAIL.findall(email_text) if "@87gmail." not in e and "@gamil." not in e)
            tel = re.search(r"\bTel\.?\s*[:.-]?\s*([\d][\d ,/+()-]*)", left, re.I)
            if tel and tel.start() < 80:
                phones.append(tel[1].strip(" ,"))
            address_line = re.split(r"\b(?:Tel\.|Sh\.|Smt\.|Mrs\.|Ms\.|Dr\.)|[\w.%+-]+@", line, 1, re.I)[0][:51]
            address_line = " ".join(address_line.split()).strip(" .,")
            if not address_line or re.fullmatch(r"\d+", address_line):
                continue
            if re.match(r"^Dist(?:t|rict)?(?:$|[., :–-])", address_line, re.I):
                district = re.sub(r"^Dist(?:t|rict)?[., :–-]*", "", address_line, flags=re.I).strip()
                pending_district = not district
            elif pending_district:
                district = address_line.split(",")[0]
                pending_district = False
            elif not district and not re.search(r"\d{6}", address_line):
                address.append(address_line)
        school.update(district=district, campus=", ".join(address), email=list(dict.fromkeys(emails)),
                      phone=" / ".join(dict.fromkeys(phones)))
    # The original Kapurthala email is truncated in print. Two public school listings
    # give the full address. Keep its source distinct from the directory phone source.
    schools[135]["email_source"] = "https://diu.gov.in/public-utility-category/schools/page/2/"
    schools[485]["email"] = ["jnvmaseetankapurthala@gmail.com", "jnvkapurthala@rediffmail.com"]
    schools[485]["email_source"] = "https://www.edustoke.com/residential/kapurthala/jawahar-navodaya-vidyalaya-mullan-baha"
    return schools


# Named places only. Words such as 'east', 'block' and 'school' cannot identify a campus.
STOP = set("north south east west upper lower new old i ii 1 2 no po via dist district mandal village"
           " post block tehsil road school govt building campus town nagar colony near at temple city"
           " metro urban rural delhi jammu kashmir gujarat pradesh haryana punjab maharashtra assam"
           " area jnv sector vidyalaya samiti public pm shri jawahar navodaya".split())
ALIASES = {
    "gariyaband": ["gariaband", "panduka"], "hoshangabad": ["narmadapuram"],
    "punch": ["poonch"], "poonch": ["punch"], "allahabad": ["prayagraj"],
    "bangalore rural": ["bengaluru rural", "bangaluru rural", "dod ballapur"],
    "bangalore urban": ["bengaluru urban", "bangaluru urban", "bagaluru"], "belgaum": ["belagavi"], "gurgaon": ["gurugram"],
    "saraipalli": ["saraipali", "saripali"], "mahasamund": ["mahasmund", "mahsamund"],
    "bandipora": ["bandipore"], "chikkajogihally": ["chikkajogihalli"],
    "chhota udaipur": ["chhotaudepur", "chhotaudaipur", "chhota udepur"],
    "vadnagar": ["vadnagr"], "mehsana": ["mahesana"], "silvasa": ["silvassa"],
    "yadagiri": ["yadgir", "yadgiri"], "ananthapur": ["anantapur", "anantapuramu"],
    "baharaich": ["bahraich", "baharich"], "hissar": ["hisar"], "balasore": ["baleshwar"],
    "panchamahal": ["panchmahal", "panchmahal gujarat", "panchmachal"],
    "nuh mewat": ["nuh"], "dharamnagar": ["dharmanagar", "north tripura"],
    "khurda": ["khordha"], "gurujang": ["gurujanga"], "mohindergarh": ["mahendragarh", "mahendergarh"],
    "kamrup urban": ["kamrup metro", "kamrup metropolitan", "kmarup metro"],
    "lahaul spiti": ["lari", "lahul and spiti"], "yamunanagar": ["ynr", "gulabghar"],
    "surankote": ["surankot", "suronkote", "sktpoonch"], "hoshiarpur": ["hsp", "hosiarpur"],
    "naichana": ["naichanarewari"], "gir somnath": ["girsomnath", "gir somanath"],
    "washim": ["wahim", "washaim"], "surat": ["surart"], "rangiya": ["rangia"],
    "gautam budh nagar": ["g b nagar", "gb nagar", "gautam buddha nagar"],
    "trissur": ["thrissur"], "banawasi": ["banavasi"], "dhenkanal": ["dhenkannal"],
    "dongargarh": ["dpngargarh", "dongarhgarh"], "barsoor": ["barssor"],
    "jagdalpur": ["jagadalpur"], "phulbani": ["kandhamal"], "rajnandgaon": ["raj nandgaon"],
    "bulandshahar": ["bulandshahr"], "ferozepur": ["firozpur", "fzr"],
    "pathanamthitta": ["pathanamthita"], "s w garo hills": ["south west garo hills"],
    "khilora": ["bahera bemetara"], "chickmagalur": ["chikkamagaluru"],
    "bellary": ["ballari"], "mysore": ["mysuru"], "keonjhar": ["kendujhar"],
}


def place_terms(value):
    terms = set()
    for part in re.split(r"[,;/()]", value):
        key = norm(part)
        if not key:
            continue
        words = key.split()
        if set(words) - STOP and (len(key) >= 4 or key in {"diu", "leh", "mon", "una"}):
            terms.add(key)
        for word in words:
            if word not in STOP and len(word) >= 5:
                terms.add(word)
            terms.update(ALIASES.get(word, []))
        terms.update(ALIASES.get(key, []))
    return terms


def school_index(schools):
    index = defaultdict(lambda: defaultdict(set))
    for key, school in schools.items():
        tokens = place_terms(school["district"]) | place_terms(school["campus"])
        # Districts shared by two JNVs cannot distinguish either campus on their own.
        district = norm(school["district"])
        base = re.sub(r" (?:[12]|i{1,2})$", "", district)
        tokens.update(ALIASES.get(base, []))
        if base and base != district:
            tokens.add(base)
            suffix = district.split()[-1]
            digit = {"1": "1", "2": "2", "i": "1", "ii": "2"}[suffix]
            for number in {digit, "0" + digit, "i" * int(digit)}:
                tokens.update((base + " " + number, number + " " + base))
        for token in tokens:
            if token and token not in STOP and token != state_key(school["state"]):
                index[state_key(school["state"])][token].add(key)
                index["National"][token].add(key)
    return index


def campus_match(index, state, institution, city):
    terms = index.get(state_key(state), {})
    def candidates(value, lookup):
        words = norm(JNV.sub(" ", value)).split()
        spans = []
        for start in range(len(words)):
            for end in range(start + 1, min(start + 8, len(words)) + 1):
                phrase = " ".join(words[start:end])
                if phrase in lookup:
                    spans.append((start, end, lookup[phrase]))
        # Keep specific phrases such as "South West Delhi" in preference to nested
        # district names, while allowing two distinct places to corroborate a match.
        hits = [ids for start, end, ids in spans if not any(
            a <= start and end <= b and (a, b) != (start, end) for a, b, _ in spans
        )]
        return set.intersection(*hits) if hits else set(), bool(hits)

    by_name, named = candidates(institution, terms)
    by_city, located = candidates(city, terms)
    if named and len(by_name) == 1:
        return next(iter(by_name)), "School name and state"
    if not named:
        national, _ = candidates(institution, index["National"])
        if len(national) == 1:
            return next(iter(national)), "School name (outside registration state)"
        generic = re.compile(r"(?:p|m|pm|pms?h?ri|shree|shri|sri|school|jnv|j|n|v|samiti|samti|"
                             r"ja[wvh][a-z]{2,7}|n[ao]v[ao]?[a-z]{2,7}|v[ai][a-z]{2,11})", re.I)
        generic_name = re.sub(r"^pmshrijaw[a-z]+vid[a-z]+$", "jnv", norm(institution))
        if len(by_city) == 1 and all(generic.fullmatch(w) for w in generic_name.split()):
            return next(iter(by_city)), "Registration city and state (inferred)"
    if named and located and len(by_name & by_city) == 1:
        return next(iter(by_name & by_city)), "School name, city and state"
    possible = sorted((by_name & by_city) or by_name or by_city)
    if 1 < len(possible) <= 5:
        return None, "Possible directory entries " + ", ".join(map(str, possible))
    return None, "Campus unclear"


def load_rows(snapshot):
    if snapshot is not None:
        payload = json.loads(snapshot.read_text())
    else:
        columns = ", ".join([*FIELDS, *EVENTS])
        query = f"SELECT {columns}, COUNT(*) OVER () AS snapshot_total FROM registrations ORDER BY id"
        output = subprocess.check_output([
            "npx", "--no-install", "wrangler", "d1", "execute", "gitanushilanam-db",
            "--remote", "--json", "--command", query
        ], cwd=Path(__file__).resolve().parents[1], text=True)
        payload = json.loads(output)
    if len(payload) != 1 or not payload[0]["success"]:
        raise ValueError("Expected one successful D1 query")
    rows = payload[0]["results"]
    ids = {r["id"] for r in rows}
    if len(ids) != len(rows) or any(r["snapshot_total"] != len(rows) for r in rows):
        raise ValueError("Incomplete registration snapshot")
    for r in rows:
        if r["participant_group"] not in GROUPS or any(r[k] not in (0, 1) for k in EVENTS):
            raise ValueError(f"Unexpected group or event flag for registration {r['id']}")
    return rows


def sheet(book, name, headings, records, widths):
    ws = book.create_sheet(name)
    for number, row in enumerate(chain((headings,), records), 1):
        for column, value in enumerate(row, 1):
            cell = ws.cell(number, column, value)
            if isinstance(value, str):
                cell.data_type = "s"  # Spreadsheet input is always literal text.
    for cell in ws[1]:
        cell.font = Font(name="Calibri", bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="195660")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 32
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = ws.dimensions
    for i, width in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = width
    return ws


def summary_counts(rows, schools, index, matches):
    mailboxes = defaultdict(set)
    for key, school in schools.items():
        for email in school["email"]:
            mailboxes[email.casefold()].add(key)
    students = Counter()
    for row in rows:
        location = tuple(str(row[k] or "") for k in ("institution_organization", "state", "city"))
        institution, state, city = map(norm, location)
        campus, basis = matches.get(location, (None, ""))
        if not campus:
            mailbox = mailboxes.get((row["email"] or "").strip().casefold(), set())
            local = index.get(state_key(state), {}).get(city, set())
            if len(mailbox & local) == 1:
                campus = next(iter(mailbox & local))
        if not campus and location not in matches:
            continue
        if not campus:
            variants = {key for phrase, key in jnv_summary.CAMPUS_SPELLINGS.items()
                        if f" {phrase} " in f" {institution} "}
            if len(variants) == 1:
                campus = next(iter(variants))
        if not campus or basis == "Registration city and state (inferred)":
            campus = jnv_summary.CAMPUS_LOCATIONS.get((state, city), campus)
        if campus:
            students[campus] += int(row["participant_group"] != "youth_adult")
    return students


def generate(rows, schools, out):
    book = Workbook()
    book.remove(book.active)
    index = school_index(schools)
    contacts, review, candidates = Counter(), Counter(), Counter()
    members = []
    for row in rows:
        group = row["participant_group"]
        institution, state, city = [str(row[k] or "") for k in ("institution_organization", "state", "city")]
        selected = bool(JNV.search(institution) and not NON_JNV.search(institution))
        members.append([row[k] for k in FIELDS] + [int(group == k) for k in GROUPS]
                       + [int(row[k]) for k in EVENTS] + [int(selected)])
        if selected:
            school, basis = campus_match(index, state, institution, city)
            candidates[school, institution, state, city, basis] += 1
            if school:
                contacts[school, basis] += 1
            else:
                review[institution, state, city, basis] += 1
    sheet(book, "Participants", [*FIELDS.values(), *GROUPS.values(), *EVENTS.values(), "JNV name match"],
          members, [18,32,40,20,20,10,14,19,19,50,20,30,26,24,28,14,12,12,16,21,20,16,18,17])
    book.save(out / "All participants.xlsx")
    book = Workbook()
    book.remove(book.active)
    records, email_rows = [], defaultdict(list)
    keys = sorted({k for k, _ in contacts}, key=lambda k: (schools[k]["state"], schools[k]["district"], k))
    for key in keys:
        s = schools[key]
        name = "JNV " + ", ".join(p for p in [s["campus"], s["district"]] if p)
        counts = {b: n for (k,b),n in contacts.items() if k == key}
        source = f"{DIRECTORY_URL}#page={s['page']}"
        email_source = s.get("email_source", source)
        inferred = counts.get("Registration city and state (inferred)", 0)
        records.append([key, name, s["state"], sum(counts.values()), inferred,
                        ", ".join(s["email"]), s["phone"], email_source if s["email"] else "", source])
        for email in s["email"]:
            email_rows[email.lower()].append((name, email_source, sum(counts.values()) > inferred))
    sheet(book, "School contacts", ["Directory entry", "School / campus", "State", "Registrations",
          "Inferred from city", "Published school email(s)", "Published school / principal telephone(s)",
          "Email source", "2023–24 directory page"], records, [16,58,30,17,18,50,48,90,90])
    sheet(book, "Email addresses", ["Email", "School / campus", "Campus match", "Published source"],
          ([email, " / ".join(v[0] for v in values),
            "School named" if all(v[2] for v in values) else "Includes city-based inference",
            " ".join(dict.fromkeys(v[1] for v in values))] for email, values in sorted(email_rows.items())),
          [46,65,32,90])
    sheet(book, "Needs campus review", ["Institution as entered", "State as entered", "City as entered",
          "Campus review", "Registrations"], ([*k, n] for k,n in review.most_common()), [65,32,42,45,18])
    possible_ids = {int(i) for (_, _, _, why) in review if why.startswith("Possible directory entries")
                    for i in re.findall(r"\d+", why)}
    sheet(book, "Possible campuses", ["Directory entry", "Possible campus", "District", "State",
          "Published email(s)", "Published school / principal telephone(s)", "Email source", "Directory source"],
          ([k, schools[k]["campus"], schools[k]["district"], schools[k]["state"],
            ", ".join(schools[k]["email"]), schools[k]["phone"],
            schools[k].get("email_source", f"{DIRECTORY_URL}#page={schools[k]['page']}"),
            f"{DIRECTORY_URL}#page={schools[k]['page']}"] for k in sorted(possible_ids)),
          [18,50,28,30,45,47,85,85])
    sheet(book, "JNV name matches", ["Directory entry", "Institution as entered", "State as entered",
          "City as entered", "Match basis", "Registrations"],
          ([*k,n] for k,n in candidates.most_common()), [16,65,32,42,44,17])
    sheet(book, "About this export", ["Item", "Meaning"], [
        ("Registrations", len(rows)),
        ("JNV name matches", sum(candidates.values())),
        ("Assigned to a campus", sum(contacts.values())),
        ("Unresolved registrations", sum(review.values())),
        ("Campuses matched", len(keys)),
        ("Campuses with a published email", sum(bool(schools[k]["email"]) for k in keys)),
        ("Campuses with a published phone", sum(bool(schools[k]["phone"]) for k in keys)),
        ("Distinct published emails", len(email_rows)),
        ("Contacts", "Institutional contacts as published. The directory includes school and principal numbers."),
        ("Directory edition", "NVS 2023–24. Published listings can change. Each row gives its source."),
        ("Inferred from city", "The school name was generic and the participant's city matched one campus."),
        ("Needs campus review", "A campus could not be established. Counts refer to registrations."),
        ("Registration names", "Spelling variants were matched locally. A blank directory entry means unresolved."),
    ], [34,110])
    book.save(out / "JNV school contacts.xlsx")
    matches = {(name, state, city): (key, basis) for key, name, state, city, basis in candidates}
    counts = summary_counts(rows, schools, index, matches)
    records = [jnv_summary.contact_row(key, schools[key], state_key(schools[key]["state"]), count, DIRECTORY_URL)
               for key, count in counts.items()]
    jnv_summary.write_workbook(records, out)
    print(f"{len(rows)} registrations, {sum(candidates.values())} JNV name matches, {len(keys)} campuses,"
          f" {len(email_rows)} distinct published emails, {sum(review.values())} registrations need review.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    parser.add_argument("--directory-pdf", type=Path)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--remote", action="store_true", help="Read the live Cloudflare registration database")
    source.add_argument("--snapshot", type=Path, help="Read an existing Wrangler JSON snapshot")
    args = parser.parse_args()
    os.umask(0o077)
    args.output_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    rows = load_rows(args.snapshot)
    with TemporaryDirectory(dir=args.output_directory) as stage:
        pdf = args.directory_pdf
        if pdf is None:
            pdf = Path(stage) / "directory.pdf"
            with urlopen(DIRECTORY_URL, timeout=45) as response:
                pdf.write_bytes(response.read())
        generate(rows, read_directory(pdf), Path(stage))
        for path in Path(stage).glob("*.xlsx"):
            path.replace(args.output_directory / path.name)


if __name__ == "__main__":
    main()
