#!/usr/bin/env python3
"""Create a landscape PDF from a saved participant snapshot (requires ReportLab).

Usage: python3 scripts/plot_jnv_state_registrations.py \
    --source-json exports/PATH/participants_source.json --output exports/PATH/jnv_state_registrations.pdf
"""

import argparse
from collections import Counter
from datetime import datetime
import json
import math
import os
from pathlib import Path

from reportlab.graphics import renderPDF
from reportlab.graphics.charts.barcharts import HorizontalBarChart
from reportlab.graphics.shapes import Drawing, Line, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas


INDIAN_STATES_AND_UTS = {
    "andaman and nicobar islands", "andhra pradesh", "arunachal pradesh", "assam",
    "bihar", "chandigarh", "chhattisgarh", "dadra and nagar haveli and daman and diu",
    "delhi", "goa", "gujarat", "haryana", "himachal pradesh", "jammu and kashmir",
    "jharkhand", "karnataka", "kerala", "ladakh", "lakshadweep", "madhya pradesh",
    "maharashtra", "manipur", "meghalaya", "mizoram", "nagaland", "odisha",
    "puducherry", "punjab", "rajasthan", "sikkim", "tamil nadu", "telangana",
    "tripura", "uttar pradesh", "uttarakhand", "west bengal",
}


def normalize(value):
    return " ".join((value or "Not specified").split()).casefold()


def state_label(state):
    return state.title().replace(" And ", " and ")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-json", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    data = json.loads(args.source_json.read_text(encoding="utf-8"))
    if data.get("table") != "registrations" or data.get("format_version") != 1:
        raise ValueError("Expected a participant-export JSON snapshot.")
    selected = [row for row in data["rows"] if any(
        term in (row["institution_organization"] or "").casefold()
        for term in ("jnv", "navodaya")
    )]
    if not selected:
        raise ValueError("No matching registrations in this snapshot.")
    included = [row for row in selected if normalize(row["country"]) == "india"
                and normalize(row["state"]) in INDIAN_STATES_AND_UTS]
    if not included:
        raise ValueError("No matching Indian state or union territory registrations.")
    counts = Counter(normalize(row["state"]) for row in included)
    ordered = sorted(counts, key=lambda state: (-counts[state], state_label(state)))
    assert sum(counts.values()) == len(included)
    excluded_foreign = sum(normalize(row["country"]) != "india" for row in selected)
    excluded_unmapped = len(selected) - len(included) - excluded_foreign
    date = datetime.fromisoformat(data["query_finished_utc"]).strftime("%d %b %Y")

    fonts = Path("/usr/share/fonts/truetype/dejavu")
    pdfmetrics.registerFont(TTFont("ChartSans", str(fonts / "DejaVuSans.ttf")))
    pdfmetrics.registerFont(TTFont("ChartSansBold", str(fonts / "DejaVuSans-Bold.ttf")))
    width, height = landscape(A3)
    ink = colors.HexColor("#16334A")
    muted = colors.HexColor("#55677A")
    teal = colors.HexColor("#127B83")
    drawing = Drawing(width, height)

    def text(x, y, value, size=11, font="ChartSans", color=ink, anchor="start"):
        drawing.add(String(x, y, value, fontName=font, fontSize=size,
                           fillColor=color, textAnchor=anchor))

    text(46, height - 48, "JNV / Navodaya registrations by state", 25, "ChartSansBold")
    text(46, height - 73, f"India: states and union territories | Registration snapshot: {date}", 11, color=muted)
    text(width - 46, height - 48, f"{len(included):,} participants", 17,
         "ChartSansBold", teal, "end")
    text(width - 46, height - 73, "One registration = one participant", 10, color=muted, anchor="end")
    drawing.add(Line(46, height - 91, width - 46, height - 91,
                     strokeColor=colors.HexColor("#D9E2EA"), strokeWidth=1))

    chart = HorizontalBarChart()
    chart.x = 330
    chart.y = 116
    chart.width = width - chart.x - 72
    chart.height = height - 243
    chart.data = [[counts[key] for key in ordered]]
    chart.categoryAxis.categoryNames = [state_label(key) for key in ordered]
    chart.categoryAxis.reverseDirection = True
    chart.categoryAxis.visibleAxis = False
    chart.categoryAxis.visibleTicks = False
    chart.categoryAxis.labels.fontName = "ChartSans"
    chart.categoryAxis.labels.fontSize = 10
    chart.categoryAxis.labels.fillColor = ink
    chart.categoryAxis.labels.dx = -12
    chart.categoryAxis.labels.boxAnchor = "e"
    chart.valueAxis.valueMin = 0
    chart.valueAxis.valueMax = math.ceil(max(counts.values()) / 100) * 100 + 100
    chart.valueAxis.valueStep = 100
    chart.valueAxis.labelTextFormat = "%.0f"
    chart.valueAxis.labels.fontName = "ChartSans"
    chart.valueAxis.labels.fontSize = 9
    chart.valueAxis.labels.fillColor = muted
    chart.valueAxis.strokeColor = colors.HexColor("#A9B8C6")
    chart.valueAxis.visibleGrid = True
    chart.valueAxis.gridStart = chart.y
    chart.valueAxis.gridEnd = chart.y + chart.height
    chart.valueAxis.gridStrokeColor = colors.HexColor("#E4EAF0")
    chart.valueAxis.gridStrokeWidth = 0.5
    chart.barWidth = 12
    chart.groupSpacing = 8
    chart.bars.strokeColor = None
    chart.bars.fillColor = teal
    chart.bars[0].fillColor = teal
    chart.barLabelFormat = "%.0f"
    chart.barLabels.fontName = "ChartSansBold"
    chart.barLabels.fontSize = 10
    chart.barLabels.fillColor = ink
    chart.barLabels.nudge = 16
    drawing.add(chart)
    text(46, chart.y + chart.height + 16, "STATE / UNION TERRITORY", 9, "ChartSansBold", muted)
    text(chart.x, chart.y + chart.height + 16, "PARTICIPANT REGISTRATIONS", 9, "ChartSansBold", muted)
    text(chart.x + chart.width / 2, 80, "Number of registered participants", 11, color=muted, anchor="middle")
    text(46, 51, 'Filter: institution name contains "jnv" or "navodaya", ignoring case. Counts cover all selected competitions.', 9, color=muted)
    text(46, 36, "State and country labels are grouped ignoring case and extra spaces; source records are unchanged.", 9, color=muted)
    text(46, 21, f"Included {len(included):,} of {len(selected):,} matching registrations; excluded {excluded_foreign} outside India and {excluded_unmapped} with an unmapped Indian state.", 9, color=muted)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    pdf = canvas.Canvas(str(args.output), pagesize=(width, height), pageCompression=1)
    pdf.setTitle("JNV / Navodaya state-wise participant registrations - India")
    pdf.setSubject(f"{len(included):,} participant registrations in Indian states and union territories; snapshot {date}; horizontal bar chart")
    pdf.setAuthor("Gitanushilanam")
    renderPDF.draw(drawing, pdf, 0, 0)
    pdf.showPage()
    pdf.save()
    print(json.dumps({"pdf": str(args.output.resolve()), "participants": len(included),
                      "location_groups": len(counts), "excluded_participants": len(selected) - len(included),
                      "bytes": args.output.stat().st_size}, indent=2))


if __name__ == "__main__":
    main()
