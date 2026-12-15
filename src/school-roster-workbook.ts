import { strToU8, zipSync } from "fflate";
import { getCorsHeaders } from "./registration-support";
import type { SchoolStudent } from "./admin-school-registrations";

const NS = "http://schemas.openxmlformats.org";
const SHEET = NS + "/spreadsheetml/2006/main";
const REL = NS + "/officeDocument/2006/relationships";
const groupNames: Record<string, string> = {
    sub_junior: "Sub-Junior", junior: "Junior", senior: "Senior", youth_adult: "Youth / Adult",
};

function cell(value: string | number | null, index: number, line: number) {
    // Inline text protects leading digits, international phone numbers and formula-like names.
    const text = String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<c r="${String.fromCharCode(65 + index)}${line}" t="inlineStr" s="${line === 1 ? 1 : 0}"><is><t>${text}</t></is></c>`;
}

function row(line: number, values: (string | number | null)[]) {
    return `<row r="${line}">${values.map((val, i) => cell(val, i, line)).join("")}</row>`;
}

export function rosterWorkbook(request: Request, students: SchoolStudent[]) {
    const heading = row(1, ["School ID", "School", "Registration number", "Student name", "Group",
        "Registration email", "Gender", "Age", "Phone", "WhatsApp", "State", "District", "Place",
        "Login status", "Review reason", "Source batch"]);
    const rows = students.map((s, i) => row(i + 2, [
        s.school_id, s.school_name, s.registration_no, s.name, groupNames[s.participant_group ?? ""] ?? "",
        s.email, s.gender, s.age, s.phone, s.whatsapp, s.state, s.district, s.place,
        s.login_issued ? "Issued" : "On hold", s.review_reason?.replaceAll("_", " ") ?? "", s.source_batch,
    ])).join("");
    const widths = [14, 48, 24, 32, 18, 38, 15, 8, 20, 20, 24, 28, 26, 17, 24, 26]
        .map((w, i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("");
    const bytes = zipSync({
        "[Content_Types].xml": strToU8(`<Types xmlns="${NS}/package/2006/content-types">
            <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
            <Default Extension="xml" ContentType="application/xml"/>
            <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
            <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
            <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
            </Types>`),
        "_rels/.rels": strToU8(`<Relationships xmlns="${NS}/package/2006/relationships">
            <Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
        "xl/workbook.xml": strToU8(`<workbook xmlns="${SHEET}" xmlns:r="${REL}"><sheets>
            <sheet name="School registrations" sheetId="1" r:id="rId1"/></sheets></workbook>`),
        "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="${NS}/package/2006/relationships">
            <Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>
            <Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
        "xl/styles.xml": strToU8(`<styleSheet xmlns="${SHEET}">
            <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
            <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
            <fill><patternFill patternType="solid"><fgColor rgb="FF19385A"/><bgColor indexed="64"/></patternFill></fill></fills>
            <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
            <cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0"/>
            <xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
            <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
        "xl/worksheets/sheet1.xml": strToU8(`<worksheet xmlns="${SHEET}"><sheetViews><sheetView workbookViewId="0">
            <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
            <cols>${widths}</cols><sheetData>${heading}${rows}</sheetData>
            <autoFilter ref="A1:P${students.length+1}"/></worksheet>`),
    }, { level: 0 });
    return new Response(new Uint8Array(bytes), { headers: {
        ...getCorsHeaders(request),
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="school-registrations.xlsx"',
    } });
}
