"""Offline regression tests using only synthetic records."""
import sqlite3
import unittest
from unittest.mock import patch

import school_students as importer
from school_xlsx import roster


class SchoolStudents(unittest.TestCase):
    def setUp(self):
        self.school = dict(school_id=10000, name="Example School", state="State", district="District", place="City")
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.executescript((importer.ROOT / "migrations-school-students/0001_school_students.sql").read_text())

    def fixture(self):
        header = ["Student name", "Gender", "Age", "Participant group", "Registration email",
                  "Phone (10 digits)", "WhatsApp (10 digits)"]
        student = dict(A="O'Neil", B="Male", C="7", E="shared@example.org")
        source = {7: dict(zip("ABCDEFG", header)), 8: student, 9: dict(student, A=" O'NEIL "),
                  10: dict(student, A="Another", D="Junior (Class 6–8)", C="12"),
                  11: dict(student, A="Hidden", D="Senior (Class 9–12)", C="15")}
        plan = dict(expected=3, duplicate_rows=[9], review_rows=[11], fill_age_seven=1)
        return source, plan

    def table_data(self):
        source, config = self.fixture()
        with patch("school_xlsx.read_sheet", return_value=(source, {11})):
            people, filled, dropped = roster(b"", config)
        self.assertEqual((filled, dropped), ([8], [9]))
        records, info = importer.records(self.school, people)
        for i, record in enumerate(records):
            record["login_digest"] = None if record["review_reason"] else importer.login_digest(
                b"test-key", str(10**15+i))
        return dict(schools=[self.school], school_imports=[info], school_students=records)

    def test_sharing_email_review_and_uniqueness(self):
        self.conn.executescript(importer.import_sql(self.table_data()))
        rows = list(self.conn.execute("SELECT * FROM school_students ORDER BY student_no"))
        self.assertEqual([r["registration_no"] for r in rows], ["1000000001", "1000000002", "1000000003"])
        self.assertEqual(rows[0]["name"], "O'Neil")
        self.assertEqual(rows[0]["participant_group"], "sub_junior")
        self.assertEqual(rows[0]["email"], rows[1]["email"])
        self.assertIsNone(rows[2]["login_digest"])
        for sql, val in [
            ("UPDATE school_students SET login_digest=? WHERE student_no=2", rows[0]["login_digest"]),
            ("UPDATE school_students SET registration_no=? WHERE student_no=1", "1000200001"),
            ("UPDATE school_students SET login_digest=? WHERE student_no=3", "f"*64),
        ]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.conn.execute(sql, (val,))

    def test_repeat_and_mismatch_do_not_overwrite(self):
        tables = self.table_data()
        writes = []
        def local_d1(binding, sql, write=False):
            self.assertEqual(binding, importer.DB)
            if write:
                writes.append(True)
                self.conn.executescript(sql)
                return
            return [dict(row) for row in self.conn.execute(sql)]
        with patch.object(importer, "d1", local_d1):
            self.assertEqual(importer.reconcile(tables, allow_insert=True), 1)
            self.assertEqual(importer.reconcile(tables, allow_insert=True), 0)
            tables["school_students"][0]["login_digest"] = "f"*64
            with self.assertRaisesRegex(ValueError, "Database mismatch"):
                importer.reconcile(tables, allow_insert=True)
            self.assertEqual(len(writes), 1)

    def test_duplicate_decisions_are_specific_to_the_reviewed_file(self):
        source, config = self.fixture()
        with patch("school_xlsx.read_sheet", return_value=(source, {11})):
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                roster(b"", dict(config, duplicate_rows=[]))
            with self.assertRaisesRegex(ValueError, "participant group"):
                roster(b"", dict(config, fill_age_seven=0))

    def test_school_allocation_reuses_name_and_location(self):
        schema = importer.ROOT/"migrations-mentors/0001_mentors.sql"
        self.conn.executescript(schema.read_text())
        for school in (self.school, dict(self.school, name=" EXAMPLE  school "), dict(self.school, place="Town")):
            self.conn.execute(importer.registry_sql(school))
        self.assertEqual([r[0] for r in self.conn.execute(
            "SELECT registration_id FROM mentor_schools ORDER BY registration_id")], [10000, 10001])

    def test_code_collision_is_retried(self):
        used = {str(10**15)}
        with patch("school_students.secrets.randbelow", side_effect=[0, 4]):
            self.assertEqual(importer.issue(used), str(10**15+4))
        self.assertEqual(len(used), 2)


if __name__ == "__main__":
    unittest.main()
