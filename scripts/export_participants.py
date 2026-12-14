#!/usr/bin/env python3
"""Export only registrations to Excel; no SQL writes or analysis.

Install: python3 -m pip install -r scripts/requirements-export.txt
Export:  python3 scripts/export_participants.py --remote
Rebuild: python3 scripts/export_participants.py --source-json PATH/participants_source.json

Uses the repository's installed Wrangler and existing Cloudflare login. Generated
files default to exports/ (visible locally and excluded from Git). All original
registration columns are retained; competition flags remain numeric 0/1 and
participant groups gain separate numeric 0/1 columns. Source text is not cleaned.
"""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime, timezone

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
DATABASE = "gitanushilanam-db"
COMPETITIONS = (
    "bhagavad_gita_quiz", "shloka_recitation", "animated_bg_video", "treasure_hunt"
)
GROUPS = ("sub_junior", "junior", "senior", "youth_adult")
GROUP_COLUMNS = tuple("group_" + group for group in GROUPS) + ("group_unknown",)
COUNT_COLUMN = "__participant_export_total"
# Counting in the SAME SELECT ensures the expected count describes these rows,
# even if a participant registers while the export is being downloaded.
DATA_SQL = f'SELECT *, COUNT(*) OVER () AS "{COUNT_COLUMN}" FROM registrations ORDER BY id;'
INVALID_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def d1_read(sql):
    command = [str(ROOT / "node_modules/.bin/wrangler"), "d1", "execute", DATABASE,
               "--remote", "--json", "--config", str(ROOT / "wrangler.jsonc"), "--command", sql]
    process = subprocess.run(command, cwd=ROOT, capture_output=True, text=True,
                             encoding="utf-8", timeout=180, check=False)
    if process.returncode:
        # Never print query output or participant details to terminal/logs.
        raise RuntimeError("D1 read failed. Check Wrangler authentication, network access and remaining D1 quota.")
    try:
        results = json.loads(process.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError("Wrangler did not return valid JSON; no workbook was produced.") from error
    if not isinstance(results, list) or len(results) != 1 or results[0].get("success") is not True:
        raise RuntimeError("D1 did not confirm a successful read.")
    result = results[0]
    if not isinstance(result.get("results"), list):
        raise RuntimeError("D1 response has no result rows.")
    if result.get("meta", {}).get("rows_written", 0) != 0:
        raise RuntimeError("Expected a read-only database operation.")
    return result, len(process.stdout.encode("utf-8"))


def unpack_snapshot(result, schema):
    columns = [column["name"] for column in schema]
    if len(columns) != len(set(columns)) or COUNT_COLUMN in columns or set(GROUP_COLUMNS) & set(columns):
        raise ValueError("Registration columns conflict with the derived export columns.")
    required = {"id", "participant_group", *COMPETITIONS}
    if not required <= set(columns):
        raise ValueError("The registration schema is missing required export fields.")
    rows = []
    expected = len(result["results"])
    seen = set()
    for item in result["results"]:
        if set(item) != {*columns, COUNT_COLUMN} or item[COUNT_COLUMN] != expected:
            raise ValueError("Incomplete export: source columns or snapshot row count do not match.")
        if item["id"] in seen:
            raise ValueError("Duplicate registration ID in the export.")
        seen.add(item["id"])
        rows.append({column: item[column] for column in columns})
    return columns, rows


def excel_value(value):
    if isinstance(value, str):
        if len(value.encode("utf-16-le")) // 2 > 32767 or INVALID_XML.search(value):
            raise ValueError("A source field cannot be represented losslessly in an Excel cell; consult the JSON snapshot.")
        return value
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        # Excel stores only 15 significant decimal digits. Preserve larger IDs as text.
        return str(value) if abs(value) > 999999999999999 else value
    if isinstance(value, float) and math.isfinite(value):
        return value
    raise ValueError("Unsupported source value; no participant field will be silently dropped.")


def participant_values(row, columns):
    if set(row) != set(columns):
        raise ValueError("Source fields differ between participant records.")
    for competition in COMPETITIONS:
        if type(row[competition]) is not int or row[competition] not in (0, 1):
            raise ValueError(f"Registration {row['id']} has an invalid {competition} flag; source data was retained.")
    group = row["participant_group"]
    values = [excel_value(row[column]) for column in columns]
    values += [int(group == candidate) for candidate in GROUPS]
    values.append(int(group not in GROUPS))
    return values


def put_cell(sheet, row, column, value):
    cell = sheet.cell(row, column, value)
    if isinstance(value, str):
        # Store literal text, including +phone numbers and =formula-like school names.
        cell.data_type = "s"
        cell.number_format = "@"
    return cell


def write_workbook(destination, columns, rows, metadata, *,
                   scope="All rows and all original columns of registrations only."):
    if len(rows) + 1 > 1048576 or len(columns) + len(GROUP_COLUMNS) > 16384:
        raise ValueError("This export exceeds Excel worksheet limits.")
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Participants"
    headers = columns + list(GROUP_COLUMNS)
    for number, header in enumerate(headers, 1):
        cell = put_cell(sheet, 1, number, header)
        color = "1E3A5F" if header not in COMPETITIONS + GROUP_COLUMNS else "226852"
        cell.fill = PatternFill("solid", fgColor=color)
        cell.font = Font(color="FFFFFF", bold=True)
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        width = 20
        if header == "id" or header == "age":
            width = 12
        elif header in ("name", "email", "institution_organization", "institute_school_key"):
            width = 38
        elif header in ("phone", "whatsapp", "created_at"):
            width = 25
        elif "hash" in header or "key" in header:
            width = 32
        sheet.column_dimensions[get_column_letter(number)].width = width
    for number, row in enumerate(rows, 2):
        for column, value in enumerate(participant_values(row, columns), 1):
            put_cell(sheet, number, column, value)
    sheet.freeze_panes = "C2"
    sheet.row_dimensions[1].height = 42
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{len(rows) + 1}"
    sheet.sheet_view.showGridLines = False

    details = workbook.create_sheet("Export details")
    entries = [
        ("Scope", scope),
        ("Participant rows", len(rows)),
        ("Original columns", len(columns)),
        ("Added columns", ", ".join(GROUP_COLUMNS)),
        ("Competition flags", "1 = registered; 0 = not registered. Multiple competitions may be selected."),
        ("Group flags", "1 = matching stored participant_group; 0 = not matching. Original group is retained."),
        ("Unknown group", "group_unknown = 1 when participant_group is missing or not one of the four supported values."),
        ("Source values", "Original names, school names, contact details and timestamps are preserved without cleaning."),
        ("Blank cells", "Blank cells represent null or empty source values. The JSON snapshot preserves the distinction."),
        ("Text cells", "Phone numbers and all source strings are literal text, never spreadsheet formulas."),
        ("Timestamps", "Source timestamp fields retain their database representation. Export metadata uses UTC."),
        *metadata.items(),
    ]
    for number, (key, value) in enumerate(entries, 1):
        put_cell(details, number, 1, key).font = Font(bold=True)
        put_cell(details, number, 2, excel_value(value)).alignment = Alignment(wrap_text=True, vertical="top")
        details.row_dimensions[number].height = 32
    details.column_dimensions["A"].width = 28
    details.column_dimensions["B"].width = 110
    details.freeze_panes = "B2"
    workbook.save(destination)
    workbook.close()


def verify_workbook(path, columns, rows):
    workbook = load_workbook(path, read_only=True, data_only=False)
    try:
        if workbook.sheetnames != ["Participants", "Export details"]:
            raise ValueError("Unexpected workbook sheets.")
        sheet = workbook["Participants"]
        if sheet.max_row != len(rows) + 1 or sheet.max_column != len(columns) + len(GROUP_COLUMNS):
            raise ValueError("Workbook row/column count does not match the source.")
        iterator = sheet.iter_rows()
        if [cell.value for cell in next(iterator)] != columns + list(GROUP_COLUMNS):
            raise ValueError("Workbook headers do not match the source.")
        for source, cells in zip(rows, iterator):
            expected = participant_values(source, columns)
            for value, cell in zip(expected, cells):
                # Excel stores empty strings as blank cells; the JSON retains exact originals.
                if cell.data_type == "f" or cell.value != (None if value == "" else value):
                    raise ValueError(f"Workbook verification failed for registration {source['id']}.")
                if isinstance(value, str) and value and cell.data_type != "s":
                    raise ValueError("Source text was not preserved as text.")
    finally:
        workbook.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--remote", action="store_true", help="Read production registrations using Wrangler")
    source.add_argument("--source-json", type=Path, help="Rebuild offline from an earlier participants_source.json")
    parser.add_argument("--output-dir", type=Path, help="New output directory; defaults to a dated directory under exports")
    args = parser.parse_args()
    os.umask(0o077)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H%M%S_%f_UTC")
    output = args.output_dir or ROOT / "exports" / f"participants_{stamp}"
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    if args.remote:
        schema, _ = d1_read("PRAGMA table_info(registrations);")
        started = utc_now()
        result, response_bytes = d1_read(DATA_SQL)
        finished = utc_now()
        columns, rows = unpack_snapshot(result, schema["results"])
        data = {"format_version": 1, "database": DATABASE, "table": "registrations", "columns": columns,
                "query_started_utc": started, "query_finished_utc": finished,
                "response_bytes": response_bytes, "query_meta": result.get("meta", {}),
                "schema_query_meta": schema.get("meta", {}), "rows": rows}
    else:
        data = json.loads(args.source_json.read_text(encoding="utf-8"))
        if data.get("format_version") != 1 or data.get("table") != "registrations":
            raise ValueError("Expected a participant-export JSON snapshot.")
        columns, rows = data["columns"], data["rows"]
    raw = output / "participants_source.json"
    raw.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    destination = output / f"participants_{stamp}.xlsx"
    partial = output / "participants_unverified.xlsx"
    metadata = {
        "Database": data["database"], "Query started UTC": data["query_started_utc"],
        "Query completed UTC": data["query_finished_utc"], "Workbook generated UTC": utc_now(),
        "Source snapshot": raw.name, "Source SHA-256": hashlib.sha256(raw.read_bytes()).hexdigest(),
        "D1 participant rows read": data["query_meta"].get("rows_read", 0),
        "D1 rows written": data["query_meta"].get("rows_written", 0),
        "D1 response bytes": data["response_bytes"],
    }
    write_workbook(partial, columns, rows, metadata)
    verify_workbook(partial, columns, rows)
    partial.rename(destination)
    print(json.dumps({"workbook": str(destination), "snapshot": str(raw), "participants": len(rows),
                      "source_columns": len(columns), "excel_columns": len(columns) + len(GROUP_COLUMNS),
                      "verified": True, "workbook_bytes": destination.stat().st_size,
                      "d1_rows_read": data["query_meta"].get("rows_read", 0),
                      "d1_rows_written": data["query_meta"].get("rows_written", 0),
                      "response_bytes": data["response_bytes"]}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(f"Export failed: {error}", file=sys.stderr)
        sys.exit(1)
