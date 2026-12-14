import tempfile
from pathlib import Path
import unittest

from openpyxl import load_workbook
from export_participants import (
    COMPETITIONS, COUNT_COLUMN, GROUPS, GROUP_COLUMNS, excel_value,
    participant_values, unpack_snapshot, verify_workbook, write_workbook,
)


def participant(identifier=1, group="junior"):
    return {"id": identifier, "name": "=A1+A2", "email": "test@example.com",
            "phone": "+919000000001", "whatsapp": "00123456789", "age": 13,
            "institution_organization": "  विद्यालय, School & College  ", "country": "India",
            "state": "Odisha", "city": "Puri", "participant_group": group,
            "created_at": "2026-12-10 14:00:00", "heard_from": None,
            **dict(zip(COMPETITIONS, [1, 0, 1, 0]))}


class ParticipantExportTests(unittest.TestCase):
    def test_group_and_competition_flags_preserve_multiple_choices_and_unknowns(self):
        for group in (*GROUPS, None, "unexpected"):
            row = participant(group=group)
            columns = list(row)
            values = dict(zip(columns + list(GROUP_COLUMNS), participant_values(row, columns)))
            self.assertEqual([values[c] for c in COMPETITIONS], [1, 0, 1, 0])
            self.assertEqual(sum(values[c] for c in GROUP_COLUMNS), 1)
            self.assertEqual(values["group_unknown"], int(group not in GROUPS))
            for candidate in GROUPS:
                self.assertEqual(values["group_" + candidate], int(group == candidate))

    def test_round_trip_retains_all_fields_unicode_whitespace_and_literal_text(self):
        rows = [participant(), participant(2, None)]
        rows[1]["name"] = "Student\nTwo"
        columns = list(rows[0])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "participants.xlsx"
            write_workbook(path, columns, rows, {"Database": "test"})
            verify_workbook(path, columns, rows)
            book = load_workbook(path)
            try:
                sheet = book["Participants"]
                self.assertEqual(sheet["B2"].data_type, "s")
                self.assertEqual(sheet["B2"].value, "=A1+A2")
                self.assertEqual(sheet["D2"].value, "+919000000001")
                self.assertEqual(sheet["E2"].value, "00123456789")
                self.assertEqual(sheet["G2"].value, rows[0]["institution_organization"])
                self.assertEqual(sheet.freeze_panes, "C2")
            finally:
                book.close()

    def test_count_check_catches_truncated_query_results(self):
        row = participant()
        schema = [{"name": name} for name in row]
        with self.assertRaisesRegex(ValueError, "Incomplete export"):
            unpack_snapshot({"results": [{**row, COUNT_COLUMN: 2}]}, schema)
        columns, rows = unpack_snapshot({"results": [{**row, COUNT_COLUMN: 1}]}, schema)
        self.assertEqual(columns, list(row))
        self.assertEqual(rows, [row])

    def test_duplicate_ids_and_invalid_flags_are_not_silently_exported(self):
        row = participant()
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            unpack_snapshot({"results": [{**row, COUNT_COLUMN: 2}] * 2}, [{"name": name} for name in row])
        row[COMPETITIONS[0]] = 2
        with self.assertRaisesRegex(ValueError, "invalid"):
            participant_values(row, list(row))

    def test_excel_precision_and_character_limits_do_not_silently_lose_values(self):
        self.assertEqual(excel_value(12345678901234567), "12345678901234567")
        for value in ["x" * 32768, "bad\x00text"]:
            with self.assertRaises(ValueError):
                excel_value(value)

    def test_empty_participant_table_still_exports_headers(self):
        columns = list(participant())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "empty.xlsx"
            write_workbook(path, columns, [], {})
            verify_workbook(path, columns, [])


if __name__ == "__main__":
    unittest.main()
