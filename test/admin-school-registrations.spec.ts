import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import worker from "../src/index";
import students from "../migrations-school-students/0001_school_students.sql?raw";
import corrections from "../migrations-school-students/0002_school_admin.sql?raw";
import registrations from "../migrations/0001_create_registrations_table.sql?raw";
import admins from "../migrations/0005_create_admin_accesslist.sql?raw";
import sessions from "../migrations/0006_admin_auth.sql?raw";

const db = env.SCHOOL_STUDENTS_DB, auth = env.gitanushilanam_db;
const token = "a".repeat(43), secret = "f".repeat(64);
const origin = "https://gitanushilanam.net";
const testEnv = { ...env, TURNSTILE_SECRET_KEY: "test", RESEND_API_KEY: "test" };

async function send(body: object = {}, path = "", method = "POST", login = token, from = origin) {
    return worker.fetch(new Request("https://example.com/admin/api/school-registrations" + path, {
        method, headers: { Origin: from, "Content-Type": "application/json", Authorization: "Bearer " + login },
        body: JSON.stringify(body),
    }), testEnv);
}
async function lookup(body = {}) {
    const response = await send(body);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    return response.json<{ total: number; students: any[]; schools: any[]; page_size: number }>();
}
beforeAll(async () => {
    for (const [database, schemas] of [[auth, [registrations, admins, sessions]], [db, [students, corrections]]] as const) {
        for (const schema of schemas) for (const sql of schema.replace(/--.*$/gmu, "").split(";")) {
            if (sql.trim()) await database.prepare(sql).run();
        }
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
    const hash = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
    await auth.prepare("INSERT INTO admin_accesslist (id,email,name,role,active) VALUES (1,'a@example.org','Organizer','super_admin',1)").run();
    await auth.prepare("INSERT INTO admin_sessions (admin_id,session_hash,expires_at) VALUES (1,?,?)")
        .bind(hash, Math.floor(Date.now()/1000)+3600).run();
    for (const id of [10001, 10002]) {
        await db.prepare("INSERT INTO schools VALUES (?,?,?,?,?)").bind(id, "School " + id, id === 10001 ? "Bihar" : "Gujarat", "District", "City").run();
        await db.prepare("INSERT INTO school_imports(school_id,roster_hash,row_count) VALUES (?,?,?)").bind(id, secret, id === 10001 ? 31 : 1).run();
    }
    const insert = db.prepare(`INSERT INTO school_students
        (school_id, student_no, registration_no, name, email, participant_group, source_row, roster_hash, login_digest, review_reason)
        VALUES (?,?,?,?,?,?,?,?,?,?)`);
    await db.batch(Array.from({length:32}, (_, i) => {
        const id = i === 31 ? 10002 : 10001, serial = i === 31 ? 1 : i+1;
        return insert.bind(id, serial, String(id * 100000 + serial), i === 0 ? "=Test & Ada" : i === 31 ? "Ada" : "Pupil " + i,
            "Shared_1@example.org", i === 31 ? "senior" : "junior", i + 8, secret,
            i === 31 ? null : String(i).padStart(64, "0"), i === 31 ? "hidden_source_row" : null);
    }));
});
beforeEach(async () => {
    await db.prepare("DELETE FROM school_student_corrections").run();
    await auth.prepare("UPDATE admin_accesslist SET role='super_admin'").run();
});

describe("Super Admin school registrations", () => {
    it("protects all school actions from unauthenticated users, regular admins and judges", async () => {
        expect((await send({}, "", "POST", "")).status).toBe(401);
        expect((await send({}, "", "POST", token, "https://bad.example")).status).toBe(403);
        for (const role of ["admin", "judge"]) {
            await auth.prepare("UPDATE admin_accesslist SET role=?").bind(role).run();
            expect((await send()).status).toBe(403);
            expect((await send({}, "/export")).status).toBe(403);
            expect((await send({}, "/1000100001", "PATCH")).status).toBe(403);
        }
    });
    it("keeps totals, page boundaries and combined filters separate from registrations", async () => {
        const result = await lookup();
        expect(result.total).toBe(32);
        expect(result.students).toHaveLength(30);
        expect((await lookup({page:2})).students).toHaveLength(2);
        expect(result.schools.map(s => [s.total,s.issued])).toEqual([[31,31],[1,0]]);
        const filtered = await lookup({school_id:"10001", name:" adA ", email:"RED_1@", group:"junior", state:"Bihar", status:"issued"});
        expect(filtered.total).toBe(1);
        expect(filtered.students[0].registration_no).toBe("1000100001");
        expect(JSON.stringify(filtered)).not.toMatch(/login_digest|roster_hash|session_hash/);
        expect((await lookup({name:"1000200001", status:"held"})).students[0].review_reason).toBe("hidden_source_row");
        expect((await lookup({name:"ada",email:"other"})).total).toBe(0);
        expect((await lookup({email:"%"})).total).toBe(0);
        expect((await send({school_id:"0"})).status).toBe(400);
        expect((await send({page:0})).status).toBe(400);
        expect((await auth.prepare("SELECT COUNT(*) FROM registrations").first<number>("COUNT(*)"))).toBe(0);
    });
    it("exports every filtered row as literal Excel text without credentials", async () => {
        const response = await send({school_id:"10001"}, "/export");
        expect(response.status).toBe(200);
        const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
        const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
        expect(xml.match(/<row /g)).toHaveLength(32);
        expect(xml).toContain("=Test &amp; Ada");
        expect(xml).not.toContain("<f>");
        expect(xml).not.toContain(secret);
        expect(xml).not.toContain("1000200001");
        expect(xml).not.toContain("0".repeat(64));
    });
    it("uses the Kalukheda workbook label in the school selector, student rows and Excel", async () => {
        await db.prepare("UPDATE schools SET name='JNV Ratlam I', place='Kalukheda' WHERE school_id=10001").run();
        const label = "JNV Ratlam I - Kalukheda";
        const result = await lookup({school_id:"10001"});
        expect(result.schools.find(s => s.school_id === 10001)?.name).toBe(label);
        expect(result.schools.find(s => s.school_id === 10002)?.name).toBe("School 10002");
        expect(result.students[0]).toMatchObject({school_name: label, place: "Kalukheda"});
        const response = await send({school_id:"10001"}, "/export");
        const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
        const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
        expect(xml.split("<t>" + label + "</t>").length - 1).toBe(31);
    });
    it("records corrections in the school DB, rejects stale edits and protects login data", async () => {
        const data = { revision:0, name:"Updated", gender:"Female", age:14, participant_group:"senior", phone:"9999999999", whatsapp:null };
        const path = "/1000100001";
        expect((await send({...data,email:"new@example.org"},path,"PATCH")).status).toBe(400);
        expect((await send(data,path,"PATCH")).status).toBe(200);
        expect((await send(data,path,"PATCH")).status).toBe(409);
        expect((await lookup({name:"Updated"})).students[0]).toMatchObject({revision:1,age:14,login_issued:1});
        expect(await db.prepare("SELECT name FROM school_students WHERE registration_no='1000100001'").first("name")).toBe("=Test & Ada");
        expect(await db.prepare("SELECT admin_id FROM school_student_corrections").first("admin_id")).toBe(1);
    });
});
