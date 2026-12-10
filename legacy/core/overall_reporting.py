from __future__ import annotations

from datetime import datetime
from io import BytesIO
from math import cos, radians, sin
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFont
from openpyxl import Workbook
from openpyxl.chart import DoughnutChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.series import DataPoint
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.graphics.shapes import Circle, Drawing, Rect, String, Wedge
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from core.persistence import OverallInsightResult


BLUE = "2F67EA"
LIGHT_BLUE = "EDF3FF"
TEXT = "182235"
MUTED = "667085"
CATEGORY_COLORS = [
    "5D96C8",  # Better Salary/Incentives - soft blue
    "F29A4A",  # Collection Target Pressure - soft orange
    "B77A52",  # Team Leader/Management Issues - soft brown
    "D7B56D",  # Difficult Portfolio/Collection Bucket - warm yellow
    "69AE70",  # Process Change/Reallocation - soft green
    "37AEB8",  # Better Job Opportunity - soft teal
    "9BCB63",  # Personal/Health/Family Reasons - light green
    "F3B777",  # Working Hours/Leave/Work Environment - light orange
    "E45F68",  # Bad Language - soft red
]


def _classified_rows(result: OverallInsightResult) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    percentages = result.frame.set_index("Category")["Distribution %"].to_dict()
    for category, records in result.records_by_category.items():
        for record in records:
            rows.append({
                "agent": str(record.get("agent") or record.get("caller_no") or "Manual identity review"),
                "agent_id": str(record.get("agent_id") or ""),
                "call_id": str(record.get("call_id") or ""),
                "category": category,
                "confidence": int(record.get("primary_confidence") or 0),
                "summary": str(record.get("summary") or ""),
                "category_percentage": float(percentages.get(category, 0)),
            })
    return rows


def build_overall_excel_report(
    result: OverallInsightResult,
    dataset_name: str,
    sheet_name: str,
) -> bytes:
    workbook = Workbook()
    invariant_time = datetime(2000, 1, 1)
    workbook.properties.created = invariant_time
    workbook.properties.modified = invariant_time
    summary = workbook.active
    summary.title = "Overall Insights"
    summary.append(["Vibe - Overall Insights"])
    summary.append(["Dataset", dataset_name])
    summary.append(["Worksheet", sheet_name])
    summary.append([])
    summary.append(["Metric", "Count"])
    summary.append(["Analysed insights", result.analysed_agents])
    summary.append(["Classified insights", result.eligible_agents])
    summary.append(["Identity review records", result.identity_review_records])
    summary.append([])
    distribution_header = 26
    while summary.max_row < distribution_header - 1:
        summary.append([""])
    summary.append(["Primary exit reason", "Record count", "Distribution %"])
    for row in result.frame.itertuples(index=False):
        summary.append([row[0], int(row[1]), float(row[2])])

    if result.eligible_agents > 0:
        chart = DoughnutChart()
        chart.add_data(
            Reference(
                summary,
                min_col=2,
                min_row=distribution_header,
                max_row=distribution_header + len(result.frame),
            ),
            titles_from_data=True,
        )
        chart.set_categories(
            Reference(
                summary,
                min_col=1,
                min_row=distribution_header + 1,
                max_row=distribution_header + len(result.frame),
            )
        )
        chart.title = f"{result.eligible_agents} Total records"
        chart.holeSize = 56
        chart.firstSliceAng = 270
        chart.varyColors = True
        chart.height = 7.6
        chart.width = 14.5
        chart.legend.position = "r"
        chart.dLbls = DataLabelList()
        chart.dLbls.showPercent = True
        chart.dLbls.showLeaderLines = True
        points: list[DataPoint] = []
        for index, color in enumerate(CATEGORY_COLORS):
            point = DataPoint(idx=index)
            point.graphicalProperties.solidFill = color
            points.append(point)
        chart.series[0].data_points = points
        summary.add_chart(chart, "A10")
    else:
        summary["A14"] = "No classified insights available"
        summary["A14"].font = Font(bold=True, color=MUTED)

    agents = workbook.create_sheet("Classified Records")
    agents.append(["Agent / Caller No", "Agent ID", "Call ID", "Primary exit reason", "Confidence %", "Category %", "Summary"])
    for row in _classified_rows(result):
        agents.append([
            row["agent"], row["agent_id"], row["call_id"], row["category"],
            row["confidence"], row["category_percentage"], row["summary"],
        ])

    for sheet in (summary, agents):
        sheet.freeze_panes = "A2" if sheet is agents else "A5"
        sheet.sheet_view.showGridLines = False
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF", size=12)
            cell.fill = PatternFill("solid", fgColor=BLUE)
        header_row = 1 if sheet is agents else 5
        for cell in sheet[header_row]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor=BLUE)
            cell.alignment = Alignment(vertical="center")
        if sheet is summary:
            for cell in sheet[distribution_header]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor=BLUE)
        for column_cells in sheet.columns:
            length = min(max(len(str(cell.value or "")) for cell in column_cells) + 2, 60)
            sheet.column_dimensions[get_column_letter(column_cells[0].column)].width = max(length, 12)
        for row in sheet.iter_rows():
            for cell in row:
                cell.alignment = Alignment(vertical="top", wrap_text=True)

    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def build_overall_pdf_report(
    result: OverallInsightResult,
    dataset_name: str,
    sheet_name: str,
) -> bytes:
    output = BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=landscape(A4),
        rightMargin=14 * mm,
        leftMargin=14 * mm,
        topMargin=13 * mm,
        bottomMargin=13 * mm,
        title="Vibe - Overall Insights",
        author="Vibe",
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ReportTitle", parent=styles["Title"], fontName="Helvetica-Bold",
        fontSize=19, leading=23, textColor=colors.HexColor(f"#{TEXT}"), spaceAfter=4,
    )
    subtitle_style = ParagraphStyle(
        "ReportSubtitle", parent=styles["Normal"], fontSize=8.5, leading=11,
        textColor=colors.HexColor(f"#{MUTED}"), spaceAfter=10,
    )
    body_style = ParagraphStyle(
        "ReportBody", parent=styles["Normal"], fontSize=7.5, leading=10,
        textColor=colors.HexColor(f"#{TEXT}"),
    )
    center_style = ParagraphStyle(
        "Metric", parent=body_style, alignment=TA_CENTER, fontSize=9, leading=13,
    )

    story: list[object] = [
        Paragraph("Vibe - Overall Insights", title_style),
        Paragraph(
            f"Dataset: {escape(dataset_name or 'Current workbook')} &nbsp;&nbsp; | &nbsp;&nbsp; "
            f"Worksheet: {escape(sheet_name or 'Current worksheet')}",
            subtitle_style,
        ),
    ]
    metrics = Table([
        [
            Paragraph(f"<b>{result.analysed_agents}</b><br/><font color='#{MUTED}'>Analysed insights</font>", center_style),
            Paragraph(f"<b>{result.eligible_agents}</b><br/><font color='#{MUTED}'>Classified insights</font>", center_style),
            Paragraph(f"<b>{result.identity_review_records}</b><br/><font color='#{MUTED}'>Identity review records</font>", center_style),
        ]
    ], colWidths=[82 * mm, 82 * mm, 82 * mm], rowHeights=[19 * mm])
    metrics.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(f"#{LIGHT_BLUE}")),
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#C9D7EF")),
        ("INNERGRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#C9D7EF")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    story.extend([
        metrics,
        Spacer(1, 5 * mm),
        _overall_donut_chart(result),
        Spacer(1, 3 * mm),
        Paragraph("Primary exit reason distribution", styles["Heading2"]),
    ])

    distribution_rows: list[list[object]] = [["Primary exit reason", "Agents", "Distribution"]]
    for row in result.frame.itertuples(index=False):
        distribution_rows.append([Paragraph(escape(str(row[0])), body_style), int(row[1]), f"{float(row[2]):.1f}%"])
    distribution = Table(distribution_rows, colWidths=[151 * mm, 42 * mm, 52 * mm], repeatRows=1)
    distribution.setStyle(_table_style())
    story.extend([distribution, Spacer(1, 6 * mm), Paragraph("Classified records", styles["Heading2"])])

    agent_rows: list[list[object]] = [["Agent", "Call ID", "Primary exit reason", "Confidence", "Summary"]]
    for row in _classified_rows(result):
        agent_rows.append([
            Paragraph(escape(str(row["agent"])), body_style),
            Paragraph(escape(str(row["call_id"])), body_style),
            Paragraph(escape(str(row["category"])), body_style),
            f"{row['confidence']}%",
            Paragraph(escape(str(row["summary"])), body_style),
        ])
    if len(agent_rows) == 1:
        agent_rows.append(["No classified records", "", "", "", ""])
    agents = LongTable(agent_rows, colWidths=[43 * mm, 45 * mm, 57 * mm, 24 * mm, 76 * mm], repeatRows=1)
    agents.setStyle(_table_style())
    story.append(agents)
    document.build(story, canvasmaker=_invariant_canvas)
    return output.getvalue()


def build_overall_chart_png(result: OverallInsightResult) -> bytes:
    width, height = 1200, 620
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    title_font = _image_font(28, bold=True)
    value_font = _image_font(38, bold=True)
    body_font = _image_font(18)
    label_font = _image_font(17, bold=True)
    draw.text((55, 35), "Overall Insights", fill=f"#{TEXT}", font=title_font)

    if result.eligible_agents <= 0:
        message = "No classified insights available"
        bounds = draw.textbbox((0, 0), message, font=title_font)
        draw.text(((width - (bounds[2] - bounds[0])) / 2, 285), message, fill=f"#{MUTED}", font=title_font)
    else:
        box = (90, 105, 580, 595)
        start = -90.0
        rows = list(result.frame.itertuples(index=False))
        for index, row in enumerate(rows):
            count = int(row[1])
            if count <= 0:
                continue
            extent = count * 360.0 / result.eligible_agents
            draw.pieslice(box, start=start, end=start + extent, fill=f"#{CATEGORY_COLORS[index]}", outline="white", width=4)
            percentage = float(row[2])
            if percentage >= 8:
                mid = radians(start + extent / 2)
                x = 335 + 185 * cos(mid)
                y = 350 + 185 * sin(mid)
                text = f"{percentage:g}%"
                bounds = draw.textbbox((0, 0), text, font=label_font)
                draw.text((x - (bounds[2] - bounds[0]) / 2, y - (bounds[3] - bounds[1]) / 2), text, fill="white", font=label_font)
            start += extent
        draw.ellipse((210, 225, 460, 475), fill="white")
        total = str(result.eligible_agents)
        total_bounds = draw.textbbox((0, 0), total, font=value_font)
        draw.text((335 - (total_bounds[2] - total_bounds[0]) / 2, 315), total, fill=f"#{TEXT}", font=value_font)
        center_label = "Total records"
        label_bounds = draw.textbbox((0, 0), center_label, font=body_font)
        draw.text((335 - (label_bounds[2] - label_bounds[0]) / 2, 370), center_label, fill=f"#{TEXT}", font=body_font)

        legend_x, legend_y = 660, 120
        for index, row in enumerate(rows):
            y = legend_y + index * 57
            draw.rounded_rectangle((legend_x, y, legend_x + 20, y + 20), radius=4, fill=f"#{CATEGORY_COLORS[index]}")
            draw.text((legend_x + 34, y - 2), str(row[0]), fill=f"#{TEXT}", font=body_font)
            value = f"{int(row[1])} agent{'s' if int(row[1]) != 1 else ''} - {float(row[2]):g}%"
            draw.text((legend_x + 34, y + 24), value, fill=f"#{MUTED}", font=_image_font(14))

    output = BytesIO()
    image.save(output, format="PNG", optimize=True)
    return output.getvalue()


def _image_font(size: int, bold: bool = False):
    candidates = [
        Path("C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    ]
    for candidate in candidates:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size=size)
    return ImageFont.load_default()


def _invariant_canvas(*args, **kwargs):
    kwargs["invariant"] = 1
    return Canvas(*args, **kwargs)


def _overall_donut_chart(result: OverallInsightResult) -> Drawing:
    drawing = Drawing(700, 245)
    if result.eligible_agents <= 0:
        drawing.add(String(
            350, 120, "No classified insights available",
            fontName="Helvetica-Bold", fontSize=12,
            fillColor=colors.HexColor(f"#{MUTED}"), textAnchor="middle",
        ))
        return drawing

    center_x, center_y = 235, 122
    outer_radius, inner_radius = 98, 55
    start_angle = 90.0
    rows = list(result.frame.itertuples(index=False))
    for index, row in enumerate(rows):
        count = int(row[1])
        if count <= 0:
            continue
        extent = count * 360.0 / result.eligible_agents
        end_angle = start_angle + extent
        color = colors.HexColor(f"#{CATEGORY_COLORS[index]}")
        drawing.add(Wedge(
            center_x, center_y, outer_radius, start_angle, end_angle,
            fillColor=color, strokeColor=colors.white, strokeWidth=2,
        ))
        percentage = float(row[2])
        if percentage >= 8:
            mid = radians(start_angle + extent / 2)
            label_radius = (outer_radius + inner_radius) / 2
            drawing.add(String(
                center_x + label_radius * cos(mid),
                center_y + label_radius * sin(mid) - 3,
                f"{percentage:g}%",
                fontName="Helvetica-Bold", fontSize=8.5,
                fillColor=colors.white, textAnchor="middle",
            ))
        start_angle = end_angle

    drawing.add(Circle(
        center_x, center_y, inner_radius,
        fillColor=colors.white, strokeColor=colors.white,
    ))
    drawing.add(String(
        center_x, center_y + 4, str(result.eligible_agents),
        fontName="Helvetica-Bold", fontSize=18,
        fillColor=colors.HexColor(f"#{TEXT}"), textAnchor="middle",
    ))
    drawing.add(String(
        center_x, center_y - 14, "Total records",
        fontName="Helvetica", fontSize=8,
        fillColor=colors.HexColor(f"#{TEXT}"), textAnchor="middle",
    ))

    legend_x, legend_y = 390, 204
    for index, row in enumerate(rows):
        category = str(row[0])
        count = int(row[1])
        percentage = float(row[2])
        y = legend_y - index * 23
        drawing.add(Rect(
            legend_x, y - 7, 9, 9,
            fillColor=colors.HexColor(f"#{CATEGORY_COLORS[index]}"),
            strokeColor=None,
        ))
        drawing.add(String(
            legend_x + 15, y - 5, category,
            fontName="Helvetica", fontSize=7.4,
            fillColor=colors.HexColor(f"#{TEXT}"),
        ))
        drawing.add(String(
            690, y - 5, f"{count} - {percentage:g}%",
            fontName="Helvetica", fontSize=7.4,
            fillColor=colors.HexColor(f"#{MUTED}"), textAnchor="end",
        ))
    return drawing


def _table_style() -> TableStyle:
    return TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(f"#{BLUE}")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 8),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#D6DFED")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F7F9FC")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ])
