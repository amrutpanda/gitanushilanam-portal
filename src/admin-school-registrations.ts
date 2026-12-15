import {
    allowedGenders, allowedParticipantGroups, isAllowedOrigin, jsonResponse,
    readOptionalText, readRequiredText, ValidationError,
} from "./registration-support";
import { readSubmissionJson } from "./submission-support";
import { rosterWorkbook } from "./school-roster-workbook";
import { schoolDisplayNameSql } from "./school-display-name";

const ROOT = "/admin/api/school-registrations";
const PAGE_SIZE = 30;
const EXPORT_MAX = 1000;
type Input = Record<string, unknown>;

export interface SchoolStudent {
    school_id: number;
    school_name: string;
    state: string;
    district: string;
    place: string;
    registration_no: string;
    name: string;
    email: string;
    participant_group: string | null;
    gender: string | null;
    age: number | null;
    phone: string | null;
    whatsapp: string | null;
    login_issued: number;
    review_reason: string | null;
    source_batch: string | null;
    source_row: number;
    revision: number;
    corrected_at: string | null;
}

function filters(data: Input) {
    const clauses: string[] = [], values: (string | number)[] = [];
    const school = readOptionalText(data.school_id, "School ID", 5);
    const state = readOptionalText(data.state, "State", 100);
    const group = readOptionalText(data.group, "Participant group", 30);
    const status = readOptionalText(data.status, "Login status", 10);
    const name = readOptionalText(data.name, "Student name", 100);
    const email = readOptionalText(data.email, "Email", 254);
    if (school) {
        if (!/^1\d{4}$/.test(school)) throw new ValidationError("Choose a school.");
        clauses.push("r.school_id = ?");
        values.push(Number(school));
    }
    if (group) {
        if (!allowedParticipantGroups.includes(group)) throw new ValidationError("Choose a participant group.");
        clauses.push("r.participant_group = ?");
        values.push(group);
    }
    if (state) {
        clauses.push("s.state = ? COLLATE NOCASE");
        values.push(state);
    }
    if (status) {
        if (status !== "issued" && status !== "held") throw new ValidationError("Choose a valid login status.");
        clauses.push("r.login_issued = ?");
        values.push(status === "issued" ? 1 : 0);
    }
    if (name) {
        clauses.push("(instr(lower(r.name), lower(?)) > 0 OR r.registration_no = ?)");
        values.push(name, name);
    }
    if (email) {
        clauses.push("instr(lower(r.email), lower(?)) > 0");
        values.push(email);
    }
    const from = "FROM school_roster r JOIN schools s ON s.school_id = r.school_id";
    return { sql: from + (clauses.length ? " WHERE " + clauses.join(" AND ") : ""), values };
}

async function list(request: Request, db: D1Database, input: Input, download: boolean) {
    const page = input.page ?? 1;
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 100000) {
        throw new ValidationError("Invalid page number.");
    }
    const { sql, values } = filters(input);
    const query = db.prepare(`SELECT r.school_id, ${schoolDisplayNameSql} AS school_name, s.state, s.district, s.place,
        r.registration_no, r.name, r.email, r.participant_group, r.gender, r.age, r.phone, r.whatsapp,
        r.login_issued, r.review_reason, r.source_batch, r.source_row, r.revision, r.corrected_at
        ${sql} ORDER BY s.name COLLATE NOCASE, r.school_id, r.student_no LIMIT ? OFFSET ?`)
        .bind(...values, download ? EXPORT_MAX + 1 : PAGE_SIZE, download ? 0 : (page - 1) * PAGE_SIZE);
    if (download) {
        const { results } = await query.all<SchoolStudent>();
        if (!results.length) throw new ValidationError("No matching school registrations.");
        if (results.length > EXPORT_MAX) throw new ValidationError("Choose a school or narrow the filters to 1,000 students or fewer.");
        return rosterWorkbook(request, results);
    }
    const [schools, count, rows] = await db.batch([
        db.prepare(`SELECT s.school_id, ${schoolDisplayNameSql} AS name, s.state, s.district, s.place,
                    COUNT(t.registration_no) AS total, COUNT(t.login_digest) AS issued
                    FROM schools s LEFT JOIN school_students t ON t.school_id = s.school_id
                    GROUP BY s.school_id ORDER BY s.name COLLATE NOCASE, s.school_id`),
        db.prepare(`SELECT COUNT(*) AS total ${sql}`).bind(...values),
        query,
    ]);
    return jsonResponse(request, {
        success: true, schools: schools.results, students: rows.results,
        total: (count.results[0] as { total: number }).total, page, page_size: PAGE_SIZE,
    });
}

async function correct(request: Request, db: D1Database, adminId: number, registration: string, data: Input) {
    const { revision, age } = data;
    const name = readRequiredText(data.name, "Student name", 100);
    const group = readRequiredText(data.participant_group, "Participant group", 30);
    const gender = readOptionalText(data.gender, "Gender", 30)?.toLowerCase() || null;
    if (Object.keys(data).some(k => !["revision", "name", "age", "gender", "participant_group", "phone", "whatsapp"].includes(k))) {
        throw new ValidationError("Only student profile fields can be changed here.");
    }
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
        !allowedParticipantGroups.includes(group) || (gender && !allowedGenders.includes(gender))) {
        throw new ValidationError("Check the student details and try again.");
    }
    if (age !== null && (typeof age !== "number" || !Number.isInteger(age) || age < 3 || age > 120)) {
        throw new ValidationError("Enter an age from 3 to 120 or leave it blank.");
    }
    const phone = readOptionalText(data.phone, "Phone", 50);
    const whatsapp = readOptionalText(data.whatsapp, "WhatsApp", 50);
    for (const value of [phone, whatsapp]) {
        if (value && !/^\+?[\d ()-]+$/.test(value)) throw new ValidationError("Check the phone and WhatsApp fields.");
    }
    const saved = await db.prepare(`INSERT INTO school_student_corrections
        (registration_no, revision, admin_id, name, participant_group, age, gender, phone, whatsapp)
        SELECT registration_no, revision + 1, ?, ?, ?, ?, ?, ?, ? FROM school_roster
        WHERE registration_no = ? AND revision = ?`)
        .bind(adminId, name, group, age, gender, phone, whatsapp, registration, revision).run();
    if (!saved.meta.changes) return jsonResponse(request, {
        success: false, message: "This student record has changed. Refresh and reopen it before saving.",
    }, 409);
    return jsonResponse(request, { success: true });
}

// Authentication is mandatory at the router. Accept only the school DB here.
export async function handleSchoolRegistrations(request: Request, db: D1Database, adminId: number) {
    try {
        if (!isAllowedOrigin(request)) return jsonResponse(request, { success: false, message: "Origin not allowed." }, 403);
        const path = new URL(request.url).pathname;
        if (request.method === "POST" && (path === ROOT || path === ROOT + "/export")) {
            // Keep student names and emails out of URLs and request logs.
            return await list(request, db, await readSubmissionJson(request), path.endsWith("/export"));
        }
        const match = path.match(/^\/admin\/api\/school-registrations\/(1\d{9})$/u);
        if (match && request.method === "PATCH") {
            return await correct(request, db, adminId, match[1], await readSubmissionJson(request));
        }
        return jsonResponse(request, { success: false, message: "Unknown school registration action." }, 404);
    } catch (error) {
        if (error instanceof ValidationError) return jsonResponse(request, { success: false, message: error.message }, 400);
        return jsonResponse(request, { success: false, message: "Unable to access school registrations. Please retry." }, 503);
    }
}
