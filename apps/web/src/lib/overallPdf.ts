import type { jsPDF } from "jspdf";
import type { Overall } from "./types";
import { median, type OverallAgentDetail, type TeamLeaderDetail } from "./overallDetails";
import {
  chunk,
  formatNumber,
  managerFocusGroups,
  mostCommon,
  teamFocusGroups,
  type CountItem,
  type FocusGroup,
} from "./overallPpt";

/**
 * Overall Insights PDF in the same format as the PowerPoint export: a 12 x 8 inch
 * page, the same header, cards, charts, tables and leader focus cards. The first
 * page keeps three summary cards (Employee Record Count, Analysed insights, Average
 * tenure) and adds a Secondary exit reasons panel next to the primary analysis.
 */

type PdfInput = {
  overall: Overall;
  agents: OverallAgentDetail[];
  teamLeaders: TeamLeaderDetail[];
  assistantManagers: TeamLeaderDetail[];
  /** Calls in the calling-data sheet that have a recording link. */
  recordingCount?: number;
};
type RGB = [number, number, number];
type Align = "left" | "center" | "right";
type TextOptions = {
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  align?: Align;
  valign?: "top" | "middle";
  lines?: number;
  minSize?: number;
  charSpace?: number;
};

const PAGE_WIDTH = 12;
const PAGE_HEIGHT = 8;
const COLORS = {
  background: "F3F6FA",
  white: "FFFFFF",
  ink: "1E3048",
  muted: "62748A",
  line: "DDE5EE",
  softBlue: "E7EEF7",
  softGreen: "EAF5F5",
  blue: "3E71B8",
  teal: "278F90",
  tealDark: "245E64",
  gold: "C59149",
  purple: "8971B2",
  orange: "DF824E",
  green: "629976",
  red: "C75B68",
  stripe: "F2F5F9",
  empty: "ECF1F7",
  zero: "D6DEE8",
};
/** Rows that fit between the page header and footer at the employee table's row height. */
const EMPLOYEE_ROWS_PER_PAGE = 14;
const CHART_COLORS = [COLORS.blue, COLORS.teal, COLORS.gold, COLORS.purple, COLORS.orange, COLORS.green, COLORS.red, "9B7A52", "6F8DA8"];

function rgb(hex: string): RGB {
  const value = parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function ascii(value: unknown) {
  return String(value ?? "")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, "-")
    .replace(/[^\x20-\x7E]/g, "");
}

/** A doughnut ring as a transparent PNG; totals and labels are drawn as PDF text. */
function doughnutImage(values: Array<{ count: number; color: string }>) {
  const size = 600;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return "";
  const center = size / 2;
  const outer = 292;
  const inner = outer * 0.63;
  const shown = values.filter((value) => value.count > 0);
  const total = shown.reduce((sum, value) => sum + value.count, 0);
  let angle = -Math.PI / 2;
  for (const value of shown) {
    const next = angle + (value.count / total) * Math.PI * 2;
    context.beginPath();
    context.arc(center, center, outer, angle, next);
    context.arc(center, center, inner, next, angle, true);
    context.closePath();
    context.fillStyle = `#${value.color}`;
    context.fill();
    if (shown.length > 1) {
      context.strokeStyle = "#ffffff";
      context.lineWidth = 7;
      context.stroke();
    }
    angle = next;
  }
  return canvas.toDataURL("image/png");
}

/** Colours follow the PowerPoint: chart colours in order of the non-zero values. */
function paletteFor(values: CountItem[]) {
  const colors = new Map<string, string>();
  values.filter((value) => value.count > 0).forEach((value, index) => colors.set(value.label, CHART_COLORS[index % CHART_COLORS.length]));
  return colors;
}

export async function buildOverallInsightsPdf({ overall, agents, teamLeaders, assistantManagers, recordingCount }: PdfInput) {
  const [{ jsPDF: JsPdf }, autoTableModule] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const autoTable = autoTableModule.default;
  const pdf: jsPDF = new JsPdf({ orientation: "landscape", unit: "in", format: [PAGE_WIDTH, PAGE_HEIGHT], compress: true });
  const generatedLabel = `Generated ${new Date().toLocaleString("en-IN")}`;
  pdf.setProperties({
    title: "Exit interview dashboard",
    subject: "Overall Insights exit interview report",
    author: "Vibe",
    creator: "Vibe",
    keywords: "overall insights, exit interview, team leader, assistant manager, tenure",
  });

  // ---- Drawing primitives (coordinates in inches, as in the PowerPoint) ----
  const fill = (hex: string) => pdf.setFillColor(...rgb(hex));
  const stroke = (hex: string, widthPt = 0.75) => {
    pdf.setDrawColor(...rgb(hex));
    pdf.setLineWidth(widthPt / 72);
  };
  const box = (x: number, y: number, w: number, h: number, radius: number, fillHex: string, lineHex?: string, lineWidthPt = 0.75) => {
    fill(fillHex);
    if (lineHex) {
      stroke(lineHex, lineWidthPt);
      pdf.roundedRect(x, y, w, h, radius, radius, "FD");
    } else {
      pdf.roundedRect(x, y, w, h, radius, radius, "F");
    }
  };
  const rule = (x: number, y: number, w: number, hex = COLORS.line, widthPt = 0.8) => {
    stroke(hex, widthPt);
    pdf.line(x, y, x + w, y);
  };
  const text = (value: string, x: number, y: number, w: number, h: number, options: TextOptions) => {
    const align = options.align ?? "left";
    const maxLines = options.lines ?? 1;
    const style = options.bold && options.italic ? "bolditalic" : options.bold ? "bold" : options.italic ? "italic" : "normal";
    pdf.setFont("helvetica", style);
    pdf.setTextColor(...rgb(options.color));
    const content = ascii(value);
    let size = options.size;
    let lines: string[] = [content];
    // Shrink to fit, like the PowerPoint "shrink text on overflow" setting.
    for (;;) {
      pdf.setFontSize(size);
      lines = maxLines > 1 ? (pdf.splitTextToSize(content, w) as string[]) : [content];
      const widest = Math.max(0, ...lines.map((line) => pdf.getTextWidth(line)));
      const height = lines.length * size * 1.18 / 72;
      if ((lines.length <= maxLines && widest <= w + 0.001 && height <= h + 0.04) || size <= (options.minSize ?? 5.5)) break;
      size -= 0.25;
    }
    lines = lines.slice(0, maxLines).map((line) => {
      // Still too wide at the minimum size: truncate with an ellipsis.
      if (pdf.getTextWidth(line) <= w + 0.001) return line;
      let base = line;
      while (base.length > 1 && pdf.getTextWidth(`${base}...`) > w + 0.001) base = base.slice(0, -1);
      return `${base.trimEnd()}...`;
    });
    const lineHeight = size * 1.18 / 72;
    const blockHeight = lines.length * lineHeight;
    const top = options.valign === "middle" ? y + (h - blockHeight) / 2 : y;
    const anchorX = align === "center" ? x + w / 2 : align === "right" ? x + w : x;
    lines.forEach((line, index) => {
      pdf.text(line, anchorX, top + index * lineHeight, { align, baseline: "top", charSpace: options.charSpace });
    });
  };

  // ---- Shared page chrome --------------------------------------------------
  const header = (kicker: string, title: string, subtitle: string) => {
    fill(COLORS.background);
    pdf.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, "F");
    box(0.32, 0.29, 0.05, 0.53, 0.025, COLORS.teal);
    text(kicker.toUpperCase(), 0.50, 0.32, 4.8, 0.18, { size: 7.5, bold: true, color: COLORS.teal, charSpace: 0.006 });
    text(title, 0.50, 0.62, 7.2, 0.38, { size: 21, bold: true, color: COLORS.ink });
    text(subtitle, 0.50, 1.03, 8.8, 0.20, { size: 8.2, color: COLORS.muted });
    text("OVERALL INSIGHTS", 8.85, 0.32, 2.83, 0.18, { size: 7.2, bold: true, color: COLORS.muted, align: "right" });
    text(generatedLabel, 8.4, 0.55, 3.28, 0.18, { size: 7.2, color: COLORS.muted, align: "right" });
  };
  const footer = (note: string, page: number, totalPages: number) => {
    rule(0.32, 7.57, 11.36, COLORS.line, 1);
    text(note, 0.32, 7.66, 10.55, 0.16, { size: 6.4, color: COLORS.muted });
    text(`${page} / ${totalPages}`, 10.95, 7.66, 0.73, 0.16, { size: 6.5, color: COLORS.muted, align: "right" });
  };
  const chartContainer = (x: number, y: number, w: number, h: number, title: string, subtitle: string) => {
    box(x, y, w, h, 0.08, COLORS.white, COLORS.line, 1);
    text(title, x + 0.20, y + 0.18, w - 0.4, 0.23, { size: 12, bold: true, color: COLORS.ink });
    text(subtitle, x + 0.20, y + 0.45, w - 0.4, 0.16, { size: 7.2, color: COLORS.muted });
  };
  const doughnut = (values: CountItem[], colors: Map<string, string>, x: number, y: number, w: number, h: number, totalLabel: string) => {
    const shown = values.filter((value) => value.count > 0);
    const total = shown.reduce((sum, value) => sum + value.count, 0);
    const diameter = Math.min(w, h) * 0.86;
    const left = x + (w - diameter) / 2;
    const top = y + (h - diameter) / 2;
    const centerY = top + diameter / 2;
    if (!total) {
      const emptySize = Math.min(w, h) * 0.64;
      fill(COLORS.empty);
      pdf.circle(x + w / 2, centerY, emptySize / 2, "F");
      text("No data available", x + w / 2 - emptySize * 0.35, centerY - 0.15, emptySize * 0.7, 0.3, { size: 8.2, bold: true, color: COLORS.muted, align: "center", valign: "middle", lines: 2 });
      return;
    }
    const image = doughnutImage(shown.map((value) => ({ count: value.count, color: colors.get(value.label) ?? CHART_COLORS[0] })));
    if (image) pdf.addImage(image, "PNG", left, top, diameter, diameter);
    const numberSize = Math.max(11, Math.min(20, diameter * 8));
    text(String(total), left, centerY - numberSize / 72 * 0.78, diameter, numberSize / 72 * 1.1, { size: numberSize, bold: true, color: COLORS.ink, align: "center" });
    text(totalLabel, left + diameter * 0.2, centerY + numberSize / 72 * 0.42, diameter * 0.6, 0.12, { size: 6.3, color: COLORS.muted, align: "center" });
  };
  const legend = (values: CountItem[], colors: Map<string, string>, x: number, y: number, w: number, rowHeight: number, includeZero = false, fontSize = 7.1) => {
    const shown = includeZero ? values : values.filter((value) => value.count > 0);
    const total = shown.reduce((sum, value) => sum + value.count, 0);
    shown.forEach((value, index) => {
      const rowY = y + index * rowHeight;
      const color = value.count > 0 ? colors.get(value.label) ?? COLORS.zero : COLORS.zero;
      fill(color);
      pdf.circle(x + 0.045, rowY + rowHeight / 2 - 0.01, 0.045, "F");
      text(value.label, x + 0.16, rowY, w - 0.95, rowHeight - 0.02, { size: fontSize, color: COLORS.ink, valign: "middle" });
      const percentage = total ? Math.round(value.count * 1000 / total) / 10 : 0;
      text(`${value.count}  |  ${percentage}%`, x + w - 0.82, rowY, 0.82, rowHeight - 0.02, { size: fontSize - 0.1, color: COLORS.muted, align: "right", valign: "middle" });
    });
  };

  // ---- Page 1: Exit interview dashboard -------------------------------------
  const addDashboardPage = (page: number, totalPages: number) => {
    header("Cgreen  /  People & Culture", "Exit interview dashboard", "Analysed insights, tenure and reasons for leaving");

    const knownTenures = agents.map((agent) => agent.tenureDays).filter((value): value is number => value !== null);
    // Rounded the same way as the PowerPoint export.
    const averageTenure = knownTenures.length ? Math.round(knownTenures.reduce((sum, value) => sum + value, 0) / knownTenures.length) : null;
    const withSecondaryCount = overall.agentsWithSecondary ?? 0;
    const cards: Array<{ label: string; value: string; caption: string; accent: string; corner?: string }> = [
      {
        label: "Analysed insights",
        // Same number as the centre of the "Exit interview analysis" chart.
        value: String(overall.classifiedAgents),
        caption: `Primary reason ${overall.classifiedAgents}  |  Secondary reason ${withSecondaryCount}`,
        accent: COLORS.teal,
        corner: recordingCount === undefined ? undefined : `${recordingCount} recording${recordingCount === 1 ? "" : "s"} present`,
      },
      {
        label: "Average tenure",
        value: averageTenure === null ? "N/A" : `${averageTenure} days`,
        caption: "",
        accent: COLORS.purple,
      },
    ];
    // Two cards share the full content width (0.32in to 11.68in).
    const cardWidth = 5.60;
    [0.32, 6.08].forEach((x, index) => {
      const card = cards[index];
      box(x, 1.28, cardWidth, 1.13, 0.08, COLORS.white, COLORS.line, 1);
      box(x + 0.13, 1.49, 0.035, 0.76, 0.017, card.accent);
      if (card.corner) {
        // Overall recording count from the calling-data sheet, in the card's top-right corner.
        const pillWidth = 1.42;
        box(x + cardWidth - 0.16 - pillWidth, 1.39, pillWidth, 0.24, 0.12, COLORS.softGreen, "BFE0DF", 0.6);
        text(card.corner, x + cardWidth - 0.16 - pillWidth, 1.39, pillWidth, 0.24, { size: 6.8, bold: true, color: COLORS.tealDark, align: "center", valign: "middle" });
      }
      text(card.label.toUpperCase(), x + 0.25, 1.43, card.corner ? cardWidth - 2.0 : cardWidth - 0.5, 0.18, { size: 7.4, bold: true, color: COLORS.muted });
      text(card.value, x + 0.25, 1.70, cardWidth - 0.5, 0.36, { size: 21, bold: true, color: COLORS.ink });
      text(card.caption, x + 0.25, 2.17, cardWidth - 0.5, 0.15, { size: 7.2, color: COLORS.muted });
    });

    const medianTenure = median(knownTenures);
    const topProcess = mostCommon(agents.map((agent) => agent.lastKnownProcess).filter((value) => value !== "Not available"));
    const topExitType = mostCommon(agents.map((agent) => agent.exitType).filter((value) => value !== "Not available"));
    const mostRepresentedLeader = [...teamLeaders].sort((a, b) => b.totalAgents - a.totalAgents || a.teamLeader.localeCompare(b.teamLeader))[0];
    const snapshots = [
      ["Median tenure", medianTenure === null ? "Not available" : `${formatNumber(medianTenure)} days`],
      ["Largest process group", topProcess ? `${topProcess.label} (${topProcess.count})` : "Not available"],
      ["Most common exit type", topExitType ? `${topExitType.label} (${topExitType.count})` : "Not available"],
      ["Team Leader", mostRepresentedLeader ? `${mostRepresentedLeader.teamLeader} (${mostRepresentedLeader.totalAgents})` : "Not available"],
    ];
    [0.32, 3.20, 6.08, 8.96].forEach((x, index) => {
      box(x, 2.55, 2.75, 0.55, 0.08, COLORS.white, COLORS.line, 0.8);
      text(snapshots[index][0], x + 0.10, 2.64, 2.4, 0.13, { size: 6.4, color: COLORS.muted });
      text(snapshots[index][1], x + 0.10, 2.82, 2.55, 0.16, { size: 7.6, bold: true, color: COLORS.ink });
    });

    // Exit interview analysis: primary exit reasons (all categories, like the PowerPoint).
    // Highest share first, in both the legend and the doughnut (clockwise from the top).
    const primary = overall.categories
      .map((category) => ({ label: category.category, count: category.count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const colors = paletteFor(primary);
    chartContainer(0.32, 3.23, 7.05, 4.12, "Exit interview analysis", `Primary reason for leaving across ${overall.classifiedAgents} classified insight${overall.classifiedAgents === 1 ? "" : "s"}`);
    doughnut(primary, colors, 0.52, 3.80, 2.45, 2.75, "classified insights");
    legend(primary, colors, 3.15, 3.83, 3.88, 0.33, true);

    // Secondary exit reasons.
    const secondary = (overall.secondaryCategories ?? [])
      .map((category) => ({ label: category.category, count: category.count }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const secondaryTotal = secondary.reduce((sum, item) => sum + item.count, 0);
    const withSecondary = overall.agentsWithSecondary ?? 0;
    // Reuse a category's colour from the primary chart so both charts read alike.
    const secondaryColors = new Map<string, string>();
    const unused = CHART_COLORS.filter((color) => ![...colors.values()].includes(color));
    secondary.forEach((item, index) => secondaryColors.set(item.label, colors.get(item.label) ?? unused[index % Math.max(unused.length, 1)] ?? CHART_COLORS[index % CHART_COLORS.length]));
    chartContainer(
      7.53, 3.23, 4.15, 4.12, "Secondary exit reasons",
      secondaryTotal
        ? `Most confident secondary reason for each of ${withSecondary} employee${withSecondary === 1 ? "" : "s"}`
        : "Additional reasons mentioned alongside the primary reason",
    );
    if (secondaryTotal) {
      const size = Math.max(1.6, Math.min(2.45, 2.45 - Math.max(0, secondary.length - 4) * 0.2));
      doughnut(secondary, secondaryColors, 7.53 + (4.15 - size) / 2, 3.74, size, size, "employees");
      const legendTop = 3.74 + size + 0.06;
      const rowHeight = Math.min(0.23, (7.27 - legendTop) / secondary.length);
      legend(secondary, secondaryColors, 7.83, legendTop, 3.55, rowHeight, false, rowHeight < 0.19 ? 6.6 : 7.1);
    } else {
      box(7.83, 4.30, 3.55, 1.55, 0.08, COLORS.softGreen, COLORS.line, 0.8);
      text("No secondary reasons yet", 7.83, 4.55, 3.55, 0.3, { size: 13, bold: true, color: COLORS.ink, align: "center" });
      text("Secondary exit reasons appear here once analysed calls identify additional reasons alongside the primary reason.", 8.03, 5.00, 3.15, 0.6, { size: 7.6, color: COLORS.muted, align: "center", lines: 3 });
    }
    footer("Analysed insights count employees with a classified primary reason. Tenure, Team Leader and Assistant Manager figures cover the same analysed employees. Reasons count each employee once from their latest analysed call; secondary counts one reason per employee, excluding the primary.", page, totalPages);
  };

  // ---- Team Leader overview table -----------------------------------------
  const tableTheme = {
    head: { fillColor: rgb(COLORS.ink), textColor: rgb(COLORS.white), fontStyle: "bold" as const, fontSize: 7.2, valign: "middle" as const },
    body: { textColor: rgb(COLORS.ink), valign: "middle" as const },
    line: { lineColor: rgb(COLORS.line), lineWidth: 0.7 / 72 },
  };
  const addLeaderSummaryPage = (leaders: TeamLeaderDetail[], continuation: boolean, page: number, totalPages: number) => {
    header("Cgreen  /  Team Leader summary", continuation ? "Team Leader overview (continued)" : "Team Leader overview", "Employee coverage, recorded exits, tenure and the leading exit pattern for each Team Leader");
    if (!leaders.length) {
      text("No Team Leader records are available in the current dataset.", 0.5, 2.0, 11, 0.5, { size: 14, color: COLORS.muted, align: "center" });
    } else {
      autoTable(pdf, {
        startY: 1.36,
        margin: { left: 0.32, right: 0.32 },
        tableWidth: 11.36,
        head: [["Team Leader", "Employees", "Recorded exits", "Exit rate", "Early exits (<90d)", "Avg tenure", "Top exit type", "Leading reason"]],
        body: leaders.map((leader) => {
          const topType = leader.exitTypes[0];
          const topReason = leader.reasons[0];
          return [
            ascii(leader.teamLeader),
            leader.totalAgents,
            leader.exitCount,
            leader.totalAgents ? `${Math.round(leader.exitCount * 1000 / leader.totalAgents) / 10}%` : "0%",
            `${leader.earlyExitCount}/${leader.knownTenureCount}`,
            leader.averageTenureDays === null ? "Not available" : `${formatNumber(leader.averageTenureDays)} days`,
            topType ? ascii(`${topType.label} (${topType.count})`) : "Not available",
            topReason ? ascii(`${topReason.label} (${topReason.count})`) : "Not available",
          ];
        }),
        theme: "grid",
        styles: { font: "helvetica", fontSize: 7.1, cellPadding: 0.05, minCellHeight: 0.39, overflow: "linebreak", ...tableTheme.body, ...tableTheme.line },
        headStyles: { ...tableTheme.head, minCellHeight: 0.40 },
        bodyStyles: { fillColor: rgb(COLORS.white) },
        alternateRowStyles: { fillColor: rgb(COLORS.stripe) },
        columnStyles: {
          0: { cellWidth: 1.45, fontStyle: "bold" },
          1: { cellWidth: 0.70, halign: "center" },
          2: { cellWidth: 0.78, halign: "center" },
          3: { cellWidth: 0.68, halign: "center" },
          4: { cellWidth: 0.92, halign: "center" },
          5: { cellWidth: 0.88, halign: "center" },
          6: { cellWidth: 1.65 },
          7: { cellWidth: 4.30 },
        },
        pageBreak: "avoid",
      });
    }
    footer("Reason counts exclude Inconclusive and Not analysed records. Exit rate uses the current employee population under each Team Leader.", page, totalPages);
  };

  // ---- Team Leader / Assistant Manager focus cards --------------------------
  const focusCard = (group: FocusGroup, x: number, position: number, role: "Team Leader" | "Assistant Manager") => {
    const cardY = 1.29;
    box(x, cardY, 3.68, 6.03, 0.08, COLORS.white, COLORS.line, 1);
    box(x + 0.17, cardY + 0.16, 0.31, 0.22, 0.08, COLORS.softBlue);
    text(String(position).padStart(2, "0"), x + 0.17, cardY + 0.16, 0.31, 0.22, { size: 7.2, bold: true, color: COLORS.blue, align: "center", valign: "middle" });
    text(`${group.exitCount} recorded ${group.exitCount === 1 ? "exit" : "exits"}`, x + 2.10, cardY + 0.19, 1.38, 0.16, { size: 7.6, bold: true, color: COLORS.blue, align: "right" });
    text(group.teamLeader, x + 0.20, cardY + 0.50, 3.28, 0.29, { size: 14, bold: true, color: COLORS.ink });
    box(x + 0.16, cardY + 0.94, 3.36, 0.49, 0.05, COLORS.softGreen);
    const processes = group.processes.length ? group.processes.join(", ") : "Not available";
    text(`Processes: ${processes}`, x + 0.24, cardY + 0.97, 3.20, 0.43, { size: processes.length > 65 ? 7.2 : 8, bold: true, color: COLORS.tealDark, valign: "middle", lines: 2 });
    const relationship = role === "Team Leader"
      ? `AM: ${group.supervisors.length ? group.supervisors.join(", ") : "Not specified"}`
      : `${group.directTeams.length} TL ${group.directTeams.length === 1 ? "team" : "teams"}${group.directTeams.length ? `: ${group.directTeams.join(", ")}` : " + direct reports"}`;
    text(relationship, x + 0.20, cardY + 1.50, 3.28, 0.28, { size: 7.2, color: COLORS.muted, lines: 2 });
    rule(x + 0.20, cardY + 1.84, 3.28);
    text("Reasons for leaving", x + 0.20, cardY + 2.00, 3.28, 0.18, { size: 8.7, bold: true, color: COLORS.ink });
    const classifiedCount = group.reasons.reduce((sum, reason) => sum + reason.count, 0);
    text(`Available reasons: ${classifiedCount} of ${group.totalAgents} employee records`, x + 0.20, cardY + 2.24, 3.28, 0.16, { size: 6.7, color: COLORS.muted });
    const colors = paletteFor(group.reasons);
    doughnut(group.reasons, colors, x + 1.05, cardY + 2.48, 1.58, 1.42, "reasons");
    // The legend has a fixed band above Exit types, so long lists use shorter rows.
    const rows = Math.max(group.reasons.length, 1);
    const rowHeight = Math.min(0.21, 0.88 / rows);
    legend(group.reasons, colors, x + 0.22, cardY + 4.02, 3.24, rowHeight, false, rowHeight < 0.16 ? 6.2 : 7.1);

    rule(x + 0.20, cardY + 4.96, 3.28);
    text("EXIT TYPES", x + 0.20, cardY + 5.10, 0.80, 0.15, { size: 7.2, bold: true, color: COLORS.muted });
    const exitTypeText = group.exitTypes.length ? group.exitTypes.map((item) => `${item.label} (${item.count})`).join("   ") : "Not available";
    text(exitTypeText, x + 1.04, cardY + 5.06, 2.44, 0.24, { size: 7.2, bold: true, color: COLORS.ink, align: "right", valign: "middle" });
    rule(x + 0.20, cardY + 5.42, 3.28);
    text("AVG TENURE", x + 0.20, cardY + 5.56, 1.00, 0.15, { size: 7.2, bold: true, color: COLORS.muted });
    text(group.averageTenureDays === null ? "Not available" : `${formatNumber(group.averageTenureDays)} days`, x + 1.84, cardY + 5.46, 1.64, 0.28, { size: 13, bold: true, color: COLORS.ink, align: "right" });
    text(`Tenure available for ${group.knownTenureCount} of ${group.totalAgents} employees`, x + 0.20, cardY + 5.80, 3.28, 0.14, { size: 6.3, color: COLORS.muted });
  };
  const addFocusPage = (groups: FocusGroup[], role: "Team Leader" | "Assistant Manager", startIndex: number, page: number, totalPages: number) => {
    const plural = role === "Assistant Manager" ? "Assistant Managers" : "Team Leaders";
    header(`Cgreen  /  ${role} focus`, role === "Team Leader" ? "Team Leader ExitWise" : `${role} exit overview`, `All ${plural} shown by current employee and exit records. Processes reflect last-known assignments.`);
    const positions = [0.32, 4.16, 8.00];
    groups.forEach((group, index) => focusCard(group, positions[index], startIndex + index + 1, role));
    if (groups.length < 3) {
      const x = positions[groups.length];
      text("COVERAGE", x + 0.20, 1.70, 3.10, 0.22, { size: 11, bold: true, color: COLORS.ink });
      text(`${startIndex + groups.length} ${plural} included in the export.`, x + 0.20, 2.05, 3.10, 0.5, { size: 11, bold: true, color: COLORS.ink, lines: 2 });
    }
    footer("Leader charts use available classified reason records only. Inconclusive and Not analysed reasons are excluded.", page, totalPages);
  };

  // ---- Employee details by reporting lead -----------------------------------
  const addEmployeePage = (rows: OverallAgentDetail[], continuation: boolean, classifiedTotal: number, page: number, totalPages: number) => {
    header(
      "Cgreen  /  Employee detail",
      continuation ? "Employee details by reporting lead (continued)" : "Employee details by reporting lead",
      `${classifiedTotal} employee${classifiedTotal === 1 ? "" : "s"} with a classified exit reason from an analysed recording, grouped by Team Leader`,
    );
    if (!rows.length) {
      text("No employees have a classified exit reason yet. Analyse recordings to populate this page.", 0.5, 2.0, 11, 0.5, { size: 14, color: COLORS.muted, align: "center" });
      footer("Only employees whose analysed recording produced a classified primary exit reason are listed.", page, totalPages);
      return;
    }
    autoTable(pdf, {
      startY: 1.38,
      margin: { left: 0.32, right: 0.32 },
      tableWidth: 11.36,
      head: [["Employee", "Agent ID", "Tenure", "Last Known Process", "Team Leader", "Assistant Manager", "Exit Type", "Reason for Leaving"]],
      body: rows.map((agent) => [
        ascii(agent.agent),
        ascii(agent.agentId || "-"),
        agent.tenureDays === null ? "Not available" : `${formatNumber(agent.tenureDays)} days`,
        ascii(agent.lastKnownProcess),
        ascii(agent.teamLeader),
        ascii(agent.assistantManager || "-"),
        ascii(agent.exitType),
        ascii(agent.primaryReason),
      ]),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 6.8, cellPadding: 0.04, minCellHeight: 0.38, overflow: "linebreak", ...tableTheme.body, ...tableTheme.line },
      headStyles: { ...tableTheme.head, fontSize: 7, minCellHeight: 0.38 },
      bodyStyles: { fillColor: rgb(COLORS.white) },
      alternateRowStyles: { fillColor: rgb(COLORS.stripe) },
      columnStyles: {
        0: { cellWidth: 1.38, fontStyle: "bold" },
        1: { cellWidth: 0.72 },
        2: { cellWidth: 0.78 },
        3: { cellWidth: 1.30 },
        4: { cellWidth: 1.15 },
        5: { cellWidth: 1.20 },
        6: { cellWidth: 0.88 },
        7: { cellWidth: 3.95 },
      },
      pageBreak: "avoid",
    });
    footer("Only employees whose analysed recording produced a classified primary exit reason are listed, using their latest analysed call.", page, totalPages);
  };

  // ---- Assemble pages --------------------------------------------------------
  // Order: dashboard, Team Leader focus, Assistant Manager focus, Team Leader
  // overview table, then employee detail.
  const leaderFocus = teamFocusGroups(teamLeaders, agents);
  const managerFocus = managerFocusGroups(agents, assistantManagers);
  const leaderSummaryPages = chunk(teamLeaders, 14);
  if (!leaderSummaryPages.length) leaderSummaryPages.push([]);
  // Employee detail lists only employees with a classified reason from an analysed
  // recording, sorted by Team Leader and packed into full pages.
  // The exit sheet can repeat an employee, so each one is listed once (by Agent ID, else name).
  const seenEmployees = new Set<string>();
  const classifiedEmployees = agents
    .filter((agent) => agent.hasInsight && !["Inconclusive", "Not analysed"].includes(agent.primaryReason))
    .filter((agent) => {
      const key = (agent.agentId || agent.agent).trim().toLowerCase();
      if (seenEmployees.has(key)) return false;
      seenEmployees.add(key);
      return true;
    })
    .sort((a, b) => a.teamLeader.localeCompare(b.teamLeader) || a.agent.localeCompare(b.agent));
  const employeePages = chunk(classifiedEmployees, EMPLOYEE_ROWS_PER_PAGE);
  if (!employeePages.length) employeePages.push([]);
  const builders: Array<(page: number, totalPages: number) => void> = [
    (page, totalPages) => addDashboardPage(page, totalPages),
    ...chunk(leaderFocus, 3).map((groups, index) => (page: number, totalPages: number) => addFocusPage(groups, "Team Leader", index * 3, page, totalPages)),
    ...chunk(managerFocus, 3).map((groups, index) => (page: number, totalPages: number) => addFocusPage(groups, "Assistant Manager", index * 3, page, totalPages)),
    ...leaderSummaryPages.map((leaders, index) => (page: number, totalPages: number) => addLeaderSummaryPage(leaders, index > 0, page, totalPages)),
    ...employeePages.map((rows, index) => (page: number, totalPages: number) => addEmployeePage(rows, index > 0, classifiedEmployees.length, page, totalPages)),
  ];
  builders.forEach((build, index) => {
    if (index > 0) pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT], "landscape");
    build(index + 1, builders.length);
  });
  return pdf;
}

export async function downloadOverallInsightsPdf(input: PdfInput) {
  const pdf = await buildOverallInsightsPdf(input);
  pdf.save(`overall-insights-${new Date().toISOString().slice(0, 10)}.pdf`);
}
