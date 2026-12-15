"""Read the school template and add a printable, text-only Login Details sheet."""
import copy
import io
import posixpath
import re
import unicodedata
from zipfile import ZipFile, ZIP_DEFLATED

from lxml import etree as ET

S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
RID = "{" + REL + "}id"
GROUPS = {
    "Sub-Junior (Class 3–5)": "sub_junior", "Junior (Class 6–8)": "junior",
    "Senior (Class 9–12)": "senior", "Youth / Adult (College / Adult)": "youth_adult",
}
SHORT = dict(zip(GROUPS.values(), ["Sub-Junior", "Junior", "Senior", "Youth / Adult"]))
LOGIN_SHEET = "Login Details"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def normal(text):
    return " ".join(unicodedata.normalize("NFKC", text).lower().split())


def xml(archive, part):
    raw = archive.read(part)
    check(b"<!DOCTYPE" not in raw, "Unexpected XML document type")
    return ET.fromstring(raw, ET.XMLParser(resolve_entities=False, no_network=True))


def sheet_path(z, name):
    sheets = xml(z, "xl/workbook.xml").find(S + "sheets")
    rid = next(s.get(RID) for s in sheets if s.get("name") == name)
    target = next(r.get("Target") for r in xml(z, "xl/_rels/workbook.xml.rels") if r.get("Id") == rid)
    path = posixpath.normpath(posixpath.join("xl", target)).lstrip("/")
    check(path.startswith("xl/worksheets/"), "Expected a local worksheet")
    return path


def read_sheet(book, name):
    with ZipFile(io.BytesIO(book)) as z:
        check(sum(i.file_size for i in z.infolist()) < 64_000_000, "Unexpected workbook size")
        sheet = xml(z, sheet_path(z, name))
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            shared = ["".join(t.text or "" for t in x.iter(S + "t")) for x in xml(z, "xl/sharedStrings.xml")]
    values, hidden = {}, set()
    for row in sheet.find(S + "sheetData"):
        n = int(row.get("r"))
        if row.get("hidden") in ("1", "true"):
            hidden.add(n)
        fields = {}
        for c in row.findall(S + "c"):
            col = re.sub("[0-9]+$", "", c.get("r"))
            if col not in tuple("ABCDEFGH"):
                continue
            check(c.find(S + "f") is None, f"Check formula at {col}{n}")
            text = c.findtext(S + "v", "") or ""
            if c.get("t") == "inlineStr":
                text = "".join(t.text or "" for t in c.iter(S + "t"))
            elif c.get("t") == "s" and text:
                text = shared[int(text)]
            if text.strip():
                fields[col] = text.strip()
        if fields:
            values[n] = fields
    return values, hidden


def roster(book, config):
    rows, hidden = read_sheet(book, "Students")
    header, = [n for n, r in rows.items() if normal(r.get("A", "")) == "student name"]
    check([rows[header].get(k) for k in "ABCDEFG"] == [
        "Student name", "Gender", "Age", "Participant group", "Registration email",
        "Phone (10 digits)", "WhatsApp (10 digits)"], "Unexpected student column order")
    labels = rows[header].get("H", "")
    check(labels in ("", "Source batch"), "Use the clean roster without earlier IDs")
    seen, people, duplicates, filled, held = {}, [], [], [], []
    for n, row in sorted(rows.items()):
        if n <= header or not row.get("A"):
            continue
        name, gender, age, group, email, phone, whatsapp = (row.get(k, "") for k in "ABCDEFG")
        if not group and age == "7" and config.get("fill_age_seven"):
            group = "Sub-Junior (Class 3–5)"
        check(group in GROUPS, f"Check participant group at row {n}")
        check(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email), f"Check email at row {n}")
        check(not age or (age.isdecimal() and 3 <= int(age) <= 120), f"Check age at row {n}")
        key = tuple(map(normal, (name, gender, age, group, email, phone, whatsapp)))
        if key in seen:
            check(seen[key] == (n in hidden), "Hidden and visible rows match. Review before import.")
            duplicates.append(n)
            continue
        seen[key] = n in hidden
        if not row.get("D"):
            filled.append(n)
        if n in hidden:
            held.append(n)
        people.append(dict(name=name, email=email.lower(), participant_group=GROUPS[group],
                           age=int(age) if age else None, gender=gender or None, phone=phone or None,
                           whatsapp=whatsapp or None, source_batch=row.get("H"), source_row=n,
                           review_reason="hidden_source_row" if n in hidden else None))
    check(duplicates == config.get("duplicate_rows", []), "Duplicate rows do not match the reviewed list")
    check(held == config.get("review_rows", []), "Unexpected hidden student rows")
    check(len(filled) == config.get("fill_age_seven", 0), "Unexpected number of blank groups")
    check(len(people) == config["expected"] and 0 < len(people) <= 99999, "Unexpected roster size")
    return people, filled, duplicates


def sub(parent, tag, **attrs):
    return ET.SubElement(parent, S + tag, **attrs)


def literal(cell, value):
    for item in list(cell):
        cell.remove(item)
    cell.set("t", "inlineStr")
    sub(sub(cell, "is"), "t").text = value


def styles(tree):
    fonts, fills, xfs = (tree.find(S + name) for name in ("fonts", "fills", "cellXfs"))
    ids = []
    for fg, bg, size, bold, center, code in [
        ("FFFFFF", "133552", 15, True, False, False), ("133552", "D9F0EE", 11, True, False, False),
        ("FFFFFF", "147267", 11, True, False, False), ("19344B", "FFFFFF", 10, False, False, False),
        ("19344B", "EFF5F9", 10, False, False, False), ("153654", "E7F4F1", 11, True, True, True),
        ("153654", "DAEEEA", 11, True, True, True),
    ]:
        font = sub(fonts, "font")
        if bold:
            sub(font, "b")
        sub(font, "sz", val=str(size))
        sub(font, "color", rgb="FF" + fg)
        sub(font, "name", val="Consolas" if code else "Calibri")
        pat = sub(sub(fills, "fill"), "patternFill", patternType="solid")
        sub(pat, "fgColor", rgb="FF" + bg)
        sub(pat, "bgColor", indexed="64")
        ids.append(str(len(xfs)))
        xf = sub(xfs, "xf", numFmtId="49", fontId=str(len(fonts)-1), fillId=str(len(fills)-1),
                 borderId="0", xfId="0", applyFont="1", applyFill="1", applyAlignment="1",
                 applyNumberFormat="1")
        sub(xf, "alignment", horizontal="center" if center else "left", vertical="center",
            indent="0" if center else "1", shrinkToFit="1")
    for a in (fonts, fills, xfs):
        a.set("count", str(len(a)))
    return ids


def login_sheet(title, school_id, people, ids):
    active = [r for r in people if not r["review_reason"]]
    ws = ET.Element(S + "worksheet", nsmap={None: S[1:-1]})
    props = sub(ws, "sheetPr")
    sub(props, "tabColor", rgb="FF147267")
    sub(props, "pageSetUpPr", fitToPage="1")
    view = sub(sub(ws, "sheetViews"), "sheetView", workbookViewId="0", showGridLines="0", zoomScale="90")
    sub(view, "pane", ySplit="4", topLeftCell="A5", activePane="bottomLeft", state="frozen")
    sub(ws, "sheetFormatPr", defaultRowHeight="22")
    cols = sub(ws, "cols")
    for i, width in enumerate([11, 37, 18, 44, 28], 1):
        sub(cols, "col", min=str(i), max=str(i), width=str(width), customWidth="1")
    body = sub(ws, "sheetData")

    def line(n, height, values, formats):
        row = sub(body, "row", r=str(n), ht=str(height), customHeight="1")
        for letter, value, idx in zip("ABCDE", values, formats):
            literal(sub(row, "c", r=f"{letter}{n}", s=ids[idx]), value)

    line(1, 32, [title + "   |   Gitanushilanam 2026"], [0])
    line(2, 24, [f"School {school_id}    •    {len(active)} student logins    •    Bhagavad Gita Quiz"], [1])
    line(3, 24, ["Private. Give each student only their own email and 16-digit Login ID. Keep this workbook with the school coordinator."], [1])
    line(4, 26, ["No.", "Student name", "Group", "Registration email", "Login ID"], [2]*5)
    for i, person in enumerate(active, 5):
        line(i, 22, [str(person["student_no"]), person["name"], SHORT[person["participant_group"]],
                     person["email"], person["code"]], [3+i%2]*4 + [5+i%2])
    sub(ws, "autoFilter", ref=f"A4:E{4+len(active)}")
    merged = sub(ws, "mergeCells", count="3")
    for i in range(1, 4):
        sub(merged, "mergeCell", ref=f"A{i}:E{i}")
    sub(ws, "pageMargins", left="0.3", right="0.3", top="0.5", bottom="0.5", header="0.2", footer="0.2")
    sub(ws, "pageSetup", paperSize="9", orientation="landscape", fitToWidth="1", fitToHeight="0")
    sub(sub(ws, "headerFooter"), "oddFooter").text = "&LPrivate    •    School " + str(school_id) + "&RPage &P of &N"
    return ws


def render(book, title, school_id, people, filled, duplicates):
    """Patch only the reviewed rows and add the credentials tab after Students."""
    buf = io.BytesIO()
    with ZipFile(io.BytesIO(book)) as z, ZipFile(buf, "w", ZIP_DEFLATED) as out:
        wb = xml(z, "xl/workbook.xml")
        sheets = wb.find(S + "sheets")
        check([s.get("name") for s in sheets] == ["Students", "Instructions"], "Expected clean two-sheet template")
        change = {}
        if filled or duplicates:
            sp = sheet_path(z, "Students")
            sh = xml(z, sp)
            rows = {int(row.get("r")): row for row in sh.find(S + "sheetData")}
            for n in filled:
                cell = rows[n].find(f'{{*}}c[@r="D{n}"]')
                if cell is None:
                    cell = ET.Element(S+"c", r=f"D{n}")
                    rows[n].find(f'{{*}}c[@r="E{n}"]').addprevious(cell)
                literal(cell, "Sub-Junior (Class 3–5)")
            for n in duplicates:
                rows[n].set("hidden", "1")
                for c in rows[n].findall(S + "c"):
                    if c.get("r")[0] in "ABCDEFGH":
                        rows[n].remove(c)
            change[sp] = sh

        rel = xml(z, "xl/_rels/workbook.xml.rels")
        types = xml(z, "[Content_Types].xml")
        style = xml(z, "xl/styles.xml")
        login = login_sheet(title, school_id, people, styles(style))
        part = "xl/worksheets/schoolLogins.xml"
        check(part not in z.namelist() and not any(r.get("Id") == "rIdLoginDetails" for r in rel),
              "This workbook already has login details")
        ET.SubElement(rel, "{"+ET.QName(rel).namespace+"}Relationship", Id="rIdLoginDetails",
                      Type=REL+"/worksheet", Target="worksheets/schoolLogins.xml")
        ET.SubElement(types, "{"+ET.QName(types).namespace+"}Override", PartName="/"+part,
                      ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")
        login_tab = ET.Element(S+"sheet", name=LOGIN_SHEET, sheetId=str(1+max(int(s.get("sheetId")) for s in sheets)))
        login_tab.set(RID, "rIdLoginDetails")
        sheets.insert(1, login_tab)
        names = wb.find(S+"definedNames")
        if names is None:
            names = ET.Element(S+"definedNames")
            sheets.addnext(names)
        for entry in names:
            if int(entry.get("localSheetId", "-1")) >= 1:
                entry.set("localSheetId", str(int(entry.get("localSheetId"))+1))
        sub(names, "definedName", name="_xlnm.Print_Titles", localSheetId="1").text = "'Login Details'!$1:$4"
        for view in wb.findall(".//{*}workbookView"):
            view.set("activeTab", "0")
        if "docProps/app.xml" in z.namelist():
            props = xml(z, "docProps/app.xml")
            parts = props.find("{*}TitlesOfParts/{*}vector")
            counts = props.find("{*}HeadingPairs/{*}vector")
            if parts is not None and counts is not None and len(parts) >= 2 and len(counts) >= 2:
                titles = [c.text for c in parts]
                if titles[:2] == ["Students", "Instructions"] and counts[1][0].text == "2":
                    parts.insert(1, ET.Element(parts[0].tag))
                    parts[1].text = LOGIN_SHEET
                    parts.set("size", str(len(parts)))
                    counts[1][0].text = "3"
                    change["docProps/app.xml"] = props
        change.update({"xl/workbook.xml": wb, "xl/_rels/workbook.xml.rels": rel,
                       "[Content_Types].xml": types, "xl/styles.xml": style})
        def serialize(tree):
            return ET.tostring(tree, encoding="UTF-8", xml_declaration=True, standalone=True)
        for item in z.infolist():
            out.writestr(copy.copy(item), serialize(change[item.filename]) if item.filename in change else z.read(item))
        out.writestr(part, serialize(login))
    return buf.getvalue()
