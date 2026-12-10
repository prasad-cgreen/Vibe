import type PptxGenJS from "pptxgenjs";
import type { Overall } from "./types";
import type { OverallAgentDetail, TeamLeaderDetail } from "./overallDetails";

type PptInput = {
  overall: Overall;
  agents: OverallAgentDetail[];
  teamLeaders: TeamLeaderDetail[];
  assistantManagers: TeamLeaderDetail[];
};

export type CountItem = { label: string; count: number };
export type FocusGroup = TeamLeaderDetail & {
  processes: string[];
  supervisors: string[];
  directTeams: string[];
};
type PptxSlide = ReturnType<PptxGenJS["addSlide"]>;

const FONT = "Arial";
const SLIDE_WIDTH = 12;
const SLIDE_HEIGHT = 8;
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
};
const CHART_COLORS = [COLORS.blue, COLORS.teal, COLORS.gold, COLORS.purple, COLORS.orange, COLORS.green, COLORS.red, "9B7A52", "6F8DA8"];

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function unique(values: string[]) {
  return [...new Set(values.map(clean).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
}

export function countValues(values: string[]): CountItem[] {
  const counts = new Map<string, number>();
  for (const value of values.map(clean).filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function mostCommon(values: string[]) {
  return countValues(values)[0];
}

export function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarizeGroup(name: string, rows: OverallAgentDetail[]): FocusGroup {
  const knownTenures = rows.map((row) => row.tenureDays).filter((value): value is number => value !== null);
  const exits = rows.filter((row) => !["", "active", "not available"].includes(row.exitType.toLocaleLowerCase()));
  const reasons = countValues(rows.map((row) => row.primaryReason).filter((reason) => !["Inconclusive", "Not analysed"].includes(reason)))
    .map((reason) => ({ ...reason, percentage: rows.length ? Math.round(reason.count * 1000 / rows.length) / 10 : 0 }));
  return {
    teamLeader: name,
    totalAgents: rows.length,
    exitCount: exits.length,
    knownTenureCount: knownTenures.length,
    averageTenureDays: knownTenures.length
      ? Math.round(knownTenures.reduce((sum, value) => sum + value, 0) * 10 / knownTenures.length) / 10
      : null,
    earlyExitCount: knownTenures.filter((value) => value < 90).length,
    exitTypes: countValues(exits.map((row) => row.exitType)),
    reasons,
    processes: unique(rows.map((row) => row.lastKnownProcess).filter((value) => value !== "Not available")),
    supervisors: unique(rows.map((row) => row.assistantManager)),
    directTeams: unique(rows.map((row) => row.teamLeader).filter((value) => value !== name)),
  };
}

export function teamFocusGroups(details: TeamLeaderDetail[], agents: OverallAgentDetail[]) {
  return details.map((detail) => {
    const rows = agents.filter((agent) => agent.teamLeader === detail.teamLeader);
    return { ...summarizeGroup(detail.teamLeader, rows), ...detail };
  });
}

export function managerFocusGroups(agents: OverallAgentDetail[], assistantManagers: TeamLeaderDetail[]) {
  // One card per Assistant Manager, matching the Assistant Manager summary card count.
  const managerNames = unique(assistantManagers.map((manager) => manager.teamLeader));
  return managerNames.map((managerName) => {
    const rows = agents.filter((agent) => agent.assistantManager === managerName || (!agent.assistantManager && agent.teamLeader === managerName));
    return summarizeGroup(managerName, rows);
  }).filter((manager) => manager.totalAgents > 0)
    .sort((a, b) => b.exitCount - a.exitCount || b.totalAgents - a.totalAgents || a.teamLeader.localeCompare(b.teamLeader));
}

function addHeader(slide: PptxSlide, pptx: PptxGenJS, kicker: string, title: string, subtitle: string, generatedLabel: string) {
  slide.background = { color: COLORS.background };
  slide.addShape(pptx.ShapeType.roundRect, { x: 0.32, y: 0.29, w: 0.05, h: 0.53, rectRadius: 0.2, fill: { color: COLORS.teal }, line: { color: COLORS.teal, transparency: 100 } });
  slide.addText(kicker.toUpperCase(), { x: 0.50, y: 0.32, w: 4.8, h: 0.18, fontFace: FONT, fontSize: 7.5, bold: true, color: COLORS.teal, margin: 0, charSpacing: 0.4 });
  slide.addText(title, { x: 0.50, y: 0.64, w: 7.2, h: 0.38, fontFace: FONT, fontSize: 21, bold: true, color: COLORS.ink, margin: 0, breakLine: false, fit: "shrink" });
  slide.addText(subtitle, { x: 0.50, y: 1.03, w: 8.8, h: 0.20, fontFace: FONT, fontSize: 8.2, color: COLORS.muted, margin: 0, fit: "shrink" });
  slide.addText("OVERALL INSIGHTS", { x: 8.85, y: 0.32, w: 2.83, h: 0.18, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.muted, align: "right", margin: 0 });
  slide.addText(generatedLabel, { x: 8.4, y: 0.55, w: 3.28, h: 0.18, fontFace: FONT, fontSize: 7.2, color: COLORS.muted, align: "right", margin: 0 });
}

function addFooter(slide: PptxSlide, pptx: PptxGenJS, note: string, page: number, totalPages: number) {
  slide.addShape(pptx.ShapeType.line, { x: 0.32, y: 7.57, w: 11.36, h: 0, line: { color: COLORS.line, width: 1 } });
  slide.addText(note, { x: 0.32, y: 7.66, w: 10.55, h: 0.16, fontFace: FONT, fontSize: 6.4, color: COLORS.muted, margin: 0, fit: "shrink" });
  slide.addText(`${page} / ${totalPages}`, { x: 10.95, y: 7.66, w: 0.73, h: 0.16, fontFace: FONT, fontSize: 6.5, color: COLORS.muted, align: "right", margin: 0 });
}

type SummaryCard = { label: string; value: string | number; accent: string };

function addSummaryCards(slide: PptxSlide, pptx: PptxGenJS, cards: SummaryCard[]) {
  const left = 0.32;
  const totalWidth = SLIDE_WIDTH - left * 2;
  const gap = 0.14;
  const y = 1.32;
  const h = 1.08;
  const w = (totalWidth - gap * (cards.length - 1)) / cards.length;
  cards.forEach((card, index) => {
    const x = left + index * (w + gap);
    slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: COLORS.white }, line: { color: COLORS.line, width: 0.8 } });
    slide.addShape(pptx.ShapeType.roundRect, { x, y, w: 0.075, h, rectRadius: 0.04, fill: { color: card.accent }, line: { color: card.accent, transparency: 100 } });
    slide.addText(card.label.toUpperCase(), { x: x + 0.22, y: y + 0.24, w: w - 0.32, h: 0.17, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.muted, margin: 0, fit: "shrink" });
    slide.addText(String(card.value), { x: x + 0.22, y: y + 0.55, w: w - 0.32, h: 0.34, fontFace: FONT, fontSize: 20, bold: true, color: COLORS.ink, margin: 0, fit: "shrink" });
  });
}

function addSnapshotItem(slide: PptxSlide, pptx: PptxGenJS, x: number, label: string, value: string) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y: 2.55, w: 2.75, h: 0.55, rectRadius: 0.08, fill: { color: COLORS.white }, line: { color: COLORS.line, width: 0.8 } });
  slide.addText(label, { x: x + 0.10, y: 2.64, w: 1.10, h: 0.13, fontFace: FONT, fontSize: 6.4, color: COLORS.muted, margin: 0 });
  slide.addText(value, { x: x + 0.10, y: 2.82, w: 2.55, h: 0.16, fontFace: FONT, fontSize: 7.6, bold: true, color: COLORS.ink, margin: 0, fit: "shrink" });
}

function addChartContainer(slide: PptxSlide, pptx: PptxGenJS, x: number, y: number, w: number, h: number, title: string, subtitle: string) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: COLORS.white }, line: { color: COLORS.line, width: 1 } });
  slide.addText(title, { x: x + 0.20, y: y + 0.18, w: w - 0.4, h: 0.23, fontFace: FONT, fontSize: 12, bold: true, color: COLORS.ink, margin: 0 });
  slide.addText(subtitle, { x: x + 0.20, y: y + 0.45, w: w - 0.4, h: 0.16, fontFace: FONT, fontSize: 7.2, color: COLORS.muted, margin: 0, fit: "shrink" });
}

function addDoughnut(slide: PptxSlide, pptx: PptxGenJS, values: CountItem[], x: number, y: number, w: number, h: number, name: string, totalLabel: string, labelColor = COLORS.white) {
  const nonZero = values.filter((value) => value.count > 0);
  const total = nonZero.reduce((sum, value) => sum + value.count, 0);
  if (!total) {
    slide.addShape(pptx.ShapeType.ellipse, { x: x + w * 0.18, y: y + h * 0.18, w: w * 0.64, h: h * 0.64, fill: { color: "ECF1F7" }, line: { color: "ECF1F7", transparency: 100 } });
    slide.addText("No data\navailable", { x: x + w * 0.28, y: y + h * 0.40, w: w * 0.44, h: h * 0.24, fontFace: FONT, fontSize: 8.2, bold: true, color: COLORS.muted, align: "center", valign: "middle", margin: 0 });
    return;
  }
  slide.addChart(pptx.ChartType.doughnut, [{ name, labels: nonZero.map((value) => value.label), values: nonZero.map((value) => value.count) }], {
    x, y, w, h,
    holeSize: 63,
    firstSliceAng: 270,
    chartColors: CHART_COLORS,
    showLegend: false,
    showTitle: false,
    showLabel: false,
    showValue: false,
    // Percentages are rendered in the editable legend outside the chart.
    // Keeping the native data labels off prevents small doughnut slices from
    // becoming cluttered while preserving every value in the chart workbook.
    showPercent: false,
    showLeaderLines: false,
    dataLabelColor: labelColor,
    dataLabelFontFace: FONT,
    dataLabelFontSize: 8,
    dataLabelFontBold: true,
    dataBorder: { color: COLORS.white, pt: 1.5 },
    chartArea: { fill: { color: COLORS.white, transparency: 100 }, border: { color: COLORS.white, pt: 0 } },
    plotArea: { fill: { color: COLORS.white, transparency: 100 }, border: { color: COLORS.white, pt: 0 } },
  });
  slide.addText(String(total), { x: x + w * 0.35, y: y + h * 0.43, w: w * 0.30, h: h * 0.14, fontFace: FONT, fontSize: Math.max(11, Math.min(20, w * 7)), bold: true, color: COLORS.ink, align: "center", margin: 0, fit: "shrink" });
  slide.addText(totalLabel, { x: x + w * 0.30, y: y + h * 0.57, w: w * 0.40, h: h * 0.10, fontFace: FONT, fontSize: 6.3, color: COLORS.muted, align: "center", margin: 0, fit: "shrink" });
}

function addLegend(slide: PptxSlide, pptx: PptxGenJS, values: CountItem[], x: number, y: number, w: number, rowHeight: number, includeZero = false) {
  const shown = includeZero ? values : values.filter((value) => value.count > 0);
  const total = shown.reduce((sum, value) => sum + value.count, 0);
  let nonZeroIndex = 0;
  shown.forEach((value, index) => {
    const rowY = y + index * rowHeight;
    const color = value.count > 0 ? CHART_COLORS[nonZeroIndex++ % CHART_COLORS.length] : "D6DEE8";
    slide.addShape(pptx.ShapeType.ellipse, { x, y: rowY + 0.035, w: 0.09, h: 0.09, fill: { color }, line: { color, transparency: 100 } });
    slide.addText(value.label, { x: x + 0.16, y: rowY, w: w - 0.95, h: rowHeight - 0.02, fontFace: FONT, fontSize: 7.1, color: COLORS.ink, margin: 0, fit: "shrink", valign: "middle" });
    const percentage = total ? Math.round(value.count * 1000 / total) / 10 : 0;
    slide.addText(`${value.count}  |  ${percentage}%`, { x: x + w - 0.82, y: rowY, w: 0.82, h: rowHeight - 0.02, fontFace: FONT, fontSize: 7, color: COLORS.muted, align: "right", margin: 0, valign: "middle" });
  });
}

function addOverviewSlide(slide: PptxSlide, pptx: PptxGenJS, input: PptInput, generatedLabel: string, page: number, totalPages: number) {
  const { overall, agents, teamLeaders, assistantManagers } = input;
  const knownTenures = agents.map((agent) => agent.tenureDays).filter((value): value is number => value !== null);
  const medianTenure = median(knownTenures);
  // Same calculation as the Overall Insights PDF so both exports report an identical figure.
  const averageTenure = knownTenures.length ? Math.round(knownTenures.reduce((sum, value) => sum + value, 0) / knownTenures.length) : null;
  const topProcess = mostCommon(agents.map((agent) => agent.lastKnownProcess).filter((value) => value !== "Not available"));
  const topExitType = mostCommon(agents.map((agent) => agent.exitType).filter((value) => value !== "Not available"));
  const mostRepresentedLeader = [...teamLeaders].sort((a, b) => b.totalAgents - a.totalAgents || a.teamLeader.localeCompare(b.teamLeader))[0];
  const reasonCounts = overall.categories.map((category) => ({ label: category.category, count: category.count }));
  const exitTypeCounts = countValues(agents.map((agent) => agent.exitType).filter((value) => value !== "Not available"));

  addHeader(slide, pptx, "Cgreen  /  People & Culture", "Exit interview dashboard", "Analysed insights, workforce coverage and reasons for leaving", generatedLabel);
  addSummaryCards(slide, pptx, [
    { label: teamLeaders.length === 1 ? "Team Leader" : "Team Leaders", value: teamLeaders.length, accent: COLORS.blue },
    { label: assistantManagers.length === 1 ? "Assistant Manager" : "Assistant Managers", value: assistantManagers.length, accent: COLORS.green },
    { label: "Total Employees", value: agents.length, accent: COLORS.teal },
    { label: "Analysed Insights", value: overall.analysedAgents, accent: COLORS.orange },
    { label: "Classified Insights", value: overall.classifiedAgents, accent: COLORS.purple },
    { label: "Average Tenure", value: averageTenure === null ? "N/A" : `${averageTenure} days`, accent: COLORS.red },
  ]);
  addSnapshotItem(slide, pptx, 0.32, "Median tenure", medianTenure === null ? "Not available" : `${formatNumber(medianTenure)} days`);
  addSnapshotItem(slide, pptx, 3.20, "Largest process group", topProcess ? `${topProcess.label} (${topProcess.count})` : "Not available");
  addSnapshotItem(slide, pptx, 6.08, "Most common exit type", topExitType ? `${topExitType.label} (${topExitType.count})` : "Not available");
  addSnapshotItem(slide, pptx, 8.96, "Most represented TL", mostRepresentedLeader ? `${mostRepresentedLeader.teamLeader} (${mostRepresentedLeader.totalAgents})` : "Not available");

  addChartContainer(slide, pptx, 0.32, 3.23, 7.05, 4.12, "Reasons for leaving", "Primary reason distribution across classified insights");
  addDoughnut(slide, pptx, reasonCounts, 0.52, 3.80, 2.45, 2.75, "Exit reasons", "classified insights");
  addLegend(slide, pptx, reasonCounts, 3.15, 3.83, 3.88, 0.33, true);

  addChartContainer(slide, pptx, 7.53, 3.23, 4.15, 4.12, "Exit types", "Across analysed employees with a recorded exit type");
  addDoughnut(slide, pptx, exitTypeCounts, 8.32, 3.78, 2.55, 2.55, "Exit types", "employees");
  addLegend(slide, pptx, exitTypeCounts, 7.83, 6.34, 3.55, 0.23);
  addFooter(slide, pptx, "Classified insights appear once by primary exit reason. Workforce views use the latest available record per employee.", page, totalPages);
}

function cell(text: string | number, options: Record<string, unknown> = {}) {
  return { text: String(text), options };
}

function addLeaderSummarySlide(slide: PptxSlide, pptx: PptxGenJS, leaders: TeamLeaderDetail[], generatedLabel: string, page: number, totalPages: number, continuation: boolean) {
  addHeader(slide, pptx, "Cgreen  /  Team Leader summary", continuation ? "Team Leader overview (continued)" : "Team Leader overview", "Employee coverage, recorded exits, tenure and the leading exit pattern for each Team Leader", generatedLabel);
  if (!leaders.length) {
    slide.addText("No Team Leader records are available in the current dataset.", { x: 0.5, y: 2.0, w: 11, h: 0.5, fontFace: FONT, fontSize: 14, color: COLORS.muted, align: "center", margin: 0 });
  } else {
    const headerOptions = { fill: { color: COLORS.ink }, color: COLORS.white, bold: true, fontFace: FONT, fontSize: 7.2, margin: 0.05, valign: "middle" };
    const rows = [
      ["Team Leader", "Employees", "Recorded exits", "Exit rate", "Early exits (<90d)", "Avg tenure", "Top exit type", "Leading reason"].map((label) => cell(label, headerOptions)),
      ...leaders.map((leader, index) => {
        const topType = leader.exitTypes[0];
        const topReason = leader.reasons[0];
        const fill = index % 2 ? "F2F5F9" : COLORS.white;
        const body = { fill: { color: fill }, color: COLORS.ink, fontFace: FONT, fontSize: 7.1, margin: 0.05, valign: "middle" };
        return [
          cell(leader.teamLeader, { ...body, bold: true }),
          cell(leader.totalAgents, { ...body, align: "center" }),
          cell(leader.exitCount, { ...body, align: "center" }),
          cell(leader.totalAgents ? `${Math.round(leader.exitCount * 1000 / leader.totalAgents) / 10}%` : "0%", { ...body, align: "center" }),
          cell(`${leader.earlyExitCount}/${leader.knownTenureCount}`, { ...body, align: "center" }),
          cell(leader.averageTenureDays === null ? "Not available" : `${formatNumber(leader.averageTenureDays)} days`, { ...body, align: "center" }),
          cell(topType ? `${topType.label} (${topType.count})` : "Not available", body),
          cell(topReason ? `${topReason.label} (${topReason.count})` : "Not available", body),
        ];
      }),
    ];
    slide.addTable(rows, {
      x: 0.32, y: 1.36, w: 11.36,
      colW: [1.45, 0.70, 0.78, 0.68, 0.92, 0.88, 1.65, 4.30],
      rowH: [0.40, ...leaders.map(() => 0.39)],
      border: { color: COLORS.line, pt: 0.7 },
      margin: 0.05,
      autoPage: false,
    });
  }
  addFooter(slide, pptx, "Reason counts exclude Inconclusive and Not analysed records. Exit rate uses the current employee population under each Team Leader.", page, totalPages);
}

function addFocusCard(slide: PptxSlide, pptx: PptxGenJS, group: FocusGroup, x: number, position: number, role: "Team Leader" | "Assistant Manager") {
  const cardY = 1.29;
  slide.addShape(pptx.ShapeType.roundRect, { x, y: cardY, w: 3.68, h: 6.03, rectRadius: 0.08, fill: { color: COLORS.white }, line: { color: COLORS.line, width: 1 } });
  slide.addShape(pptx.ShapeType.roundRect, { x: x + 0.17, y: cardY + 0.16, w: 0.31, h: 0.22, rectRadius: 0.08, fill: { color: COLORS.softBlue }, line: { color: COLORS.softBlue, transparency: 100 } });
  slide.addText(String(position).padStart(2, "0"), { x: x + 0.17, y: cardY + 0.20, w: 0.31, h: 0.12, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.blue, align: "center", margin: 0 });
  slide.addText(`${group.exitCount} recorded ${group.exitCount === 1 ? "exit" : "exits"}`, { x: x + 2.10, y: cardY + 0.20, w: 1.38, h: 0.16, fontFace: FONT, fontSize: 7.6, bold: true, color: COLORS.blue, align: "right", margin: 0, fit: "shrink" });
  slide.addText(group.teamLeader, { x: x + 0.20, y: cardY + 0.52, w: 3.28, h: 0.29, fontFace: FONT, fontSize: 14, bold: true, color: COLORS.ink, margin: 0, fit: "shrink" });
  slide.addShape(pptx.ShapeType.roundRect, { x: x + 0.16, y: cardY + 0.94, w: 3.36, h: 0.49, rectRadius: 0.05, fill: { color: COLORS.softGreen }, line: { color: COLORS.softGreen, transparency: 100 } });
  const processes = group.processes.length ? group.processes.join(", ") : "Not available";
  slide.addText(`Processes: ${processes}`, { x: x + 0.24, y: cardY + 1.03, w: 3.20, h: 0.30, fontFace: FONT, fontSize: processes.length > 65 ? 7.2 : 8, bold: true, color: COLORS.tealDark, margin: 0, fit: "shrink", valign: "middle" });
  const relationship = role === "Team Leader"
    ? `AM: ${group.supervisors.length ? group.supervisors.join(", ") : "Not specified"}`
    : `${group.directTeams.length} TL ${group.directTeams.length === 1 ? "team" : "teams"}${group.directTeams.length ? `: ${group.directTeams.join(", ")}` : " + direct reports"}`;
  slide.addText(relationship, { x: x + 0.20, y: cardY + 1.52, w: 3.28, h: 0.22, fontFace: FONT, fontSize: 7.2, color: COLORS.muted, margin: 0, fit: "shrink" });
  slide.addShape(pptx.ShapeType.line, { x: x + 0.20, y: cardY + 1.84, w: 3.28, h: 0, line: { color: COLORS.line, width: 0.8 } });
  slide.addText("Reasons for leaving", { x: x + 0.20, y: cardY + 2.00, w: 3.28, h: 0.18, fontFace: FONT, fontSize: 8.7, bold: true, color: COLORS.ink, margin: 0 });
  const classifiedCount = group.reasons.reduce((sum, reason) => sum + reason.count, 0);
  slide.addText(`Available reasons: ${classifiedCount} of ${group.totalAgents} employee records`, { x: x + 0.20, y: cardY + 2.24, w: 3.28, h: 0.16, fontFace: FONT, fontSize: 6.7, color: COLORS.muted, margin: 0, fit: "shrink" });
  addDoughnut(slide, pptx, group.reasons, x + 1.05, cardY + 2.48, 1.58, 1.42, `${group.teamLeader} reasons`, "reasons");
  addLegend(slide, pptx, group.reasons, x + 0.22, cardY + 4.02, 3.24, group.reasons.length > 6 ? 0.17 : 0.21);

  slide.addShape(pptx.ShapeType.line, { x: x + 0.20, y: cardY + 4.96, w: 3.28, h: 0, line: { color: COLORS.line, width: 0.8 } });
  slide.addText("EXIT TYPES", { x: x + 0.20, y: cardY + 5.10, w: 0.80, h: 0.15, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.muted, margin: 0 });
  const exitTypeText = group.exitTypes.length ? group.exitTypes.map((item) => `${item.label} (${item.count})`).join("   ") : "Not available";
  slide.addText(exitTypeText, { x: x + 1.04, y: cardY + 5.06, w: 2.44, h: 0.24, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.ink, align: "right", margin: 0, fit: "shrink" });
  slide.addShape(pptx.ShapeType.line, { x: x + 0.20, y: cardY + 5.42, w: 3.28, h: 0, line: { color: COLORS.line, width: 0.8 } });
  slide.addText("AVG TENURE", { x: x + 0.20, y: cardY + 5.56, w: 1.00, h: 0.15, fontFace: FONT, fontSize: 7.2, bold: true, color: COLORS.muted, margin: 0 });
  slide.addText(group.averageTenureDays === null ? "Not available" : `${formatNumber(group.averageTenureDays)} days`, { x: x + 1.84, y: cardY + 5.48, w: 1.64, h: 0.26, fontFace: FONT, fontSize: 13, bold: true, color: COLORS.ink, align: "right", margin: 0, fit: "shrink" });
  slide.addText(`Tenure available for ${group.knownTenureCount} of ${group.totalAgents} employees`, { x: x + 0.20, y: cardY + 5.80, w: 3.28, h: 0.14, fontFace: FONT, fontSize: 6.3, color: COLORS.muted, margin: 0, fit: "shrink" });
}

function addFocusSlide(slide: PptxSlide, pptx: PptxGenJS, groups: FocusGroup[], role: "Team Leader" | "Assistant Manager", startIndex: number, generatedLabel: string, page: number, totalPages: number) {
  const isManager = role === "Assistant Manager";
  addHeader(
    slide,
    pptx,
    `Cgreen  /  ${role} focus`,
    `${role} exit overview`,
    `All ${isManager ? "Assistant Managers" : "Team Leaders"} shown by current employee and exit records. Processes reflect last-known assignments.`,
    generatedLabel,
  );
  const positions = [0.32, 4.16, 8.00];
  groups.forEach((group, index) => addFocusCard(slide, pptx, group, positions[index], startIndex + index + 1, role));
  if (groups.length < 3) {
    const x = positions[groups.length];
    slide.addText(`COVERAGE\n\n${startIndex + groups.length} ${isManager ? "Assistant Managers" : "Team Leaders"} included in the export.`, { x: x + 0.20, y: 1.65, w: 3.10, h: 1.1, fontFace: FONT, fontSize: 11, bold: true, color: COLORS.ink, margin: 0.05, breakLine: false });
  }
  addFooter(slide, pptx, "Leader charts use available classified reason records only. Inconclusive and Not analysed reasons are excluded.", page, totalPages);
}

export function employeeChunks(agents: OverallAgentDetail[]) {
  const groups = new Map<string, OverallAgentDetail[]>();
  for (const agent of agents) {
    const rows = groups.get(agent.teamLeader) ?? [];
    rows.push(agent);
    groups.set(agent.teamLeader, rows);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([leader, rows]) => chunk(rows, 12).map((items, index) => ({ leader, items, continuation: index > 0 })));
}

function addEmployeeSlide(slide: PptxSlide, pptx: PptxGenJS, leader: string, agents: OverallAgentDetail[], continuation: boolean, generatedLabel: string, page: number, totalPages: number) {
  addHeader(slide, pptx, "Cgreen  /  Employee detail", continuation ? "Employee details by reporting lead (continued)" : "Employee details by reporting lead", `${leader} | Employees with a classified exit reason from an analysed recording`, generatedLabel);
  const headerOptions = { fill: { color: COLORS.ink }, color: COLORS.white, bold: true, fontFace: FONT, fontSize: 7, margin: 0.04, valign: "middle" };
  const rows = [
    ["Employee", "Agent ID", "Tenure", "Last Known Process", "Team Leader", "Assistant Manager", "Exit Type", "Reason for Leaving"].map((label) => cell(label, headerOptions)),
    ...agents.map((agent, index) => {
      const fill = index % 2 ? "F2F5F9" : COLORS.white;
      const body = { fill: { color: fill }, color: COLORS.ink, fontFace: FONT, fontSize: 6.8, margin: 0.04, valign: "middle" };
      return [
        cell(agent.agent, { ...body, bold: true }),
        cell(agent.agentId || "-", body),
        cell(agent.tenureDays === null ? "Not available" : `${formatNumber(agent.tenureDays)} days`, body),
        cell(agent.lastKnownProcess, body),
        cell(agent.teamLeader, body),
        cell(agent.assistantManager || "-", body),
        cell(agent.exitType, body),
        cell(agent.primaryReason, agent.primaryReason === "Not analysed" ? { ...body, italic: true, color: COLORS.muted } : body),
      ];
    }),
  ];
  slide.addTable(rows, {
    x: 0.32, y: 1.38, w: 11.36,
    colW: [1.38, 0.72, 0.78, 1.30, 1.15, 1.20, 0.88, 3.95],
    rowH: [0.40, ...agents.map(() => 0.45)],
    border: { color: COLORS.line, pt: 0.65 },
    margin: 0.04,
    autoPage: false,
  });
  addFooter(slide, pptx, "Each employee is listed once, with the classified call used in Overall Insights; Team Leader, Assistant Manager and tenure come from the Exit Data sheet.", page, totalPages);
}

export async function buildOverallInsightsPptx(input: PptInput) {
  const { default: PptxGenJSConstructor } = await import("pptxgenjs");
  const pptx = new PptxGenJSConstructor();
  pptx.defineLayout({ name: "CGREEN_3_2", width: SLIDE_WIDTH, height: SLIDE_HEIGHT });
  pptx.layout = "CGREEN_3_2";
  pptx.author = "Vibe";
  pptx.company = "Cgreen";
  pptx.subject = "Overall Insights exit interview dashboard";
  pptx.title = "Exit interview dashboard";
  pptx.theme = {
    headFontFace: FONT,
    bodyFontFace: FONT,
  };

  const generatedLabel = `Generated ${new Date().toLocaleString("en-IN")}`;
  const leaderFocus = teamFocusGroups(input.teamLeaders, input.agents);
  const managerFocus = managerFocusGroups(input.agents, input.assistantManagers);
  const leaderSummaryPages = chunk(input.teamLeaders, 14);
  if (!leaderSummaryPages.length) leaderSummaryPages.push([]);
  const leaderPages = chunk(leaderFocus, 3);
  const managerPages = chunk(managerFocus, 3);
  const MAX_SLIDES = 9;
  const slideBuilders: Array<(slide: PptxSlide, page: number, totalPages: number) => void> = [
    (slide, page, totalPages) => addOverviewSlide(slide, pptx, input, generatedLabel, page, totalPages),
    ...leaderSummaryPages.map((leaders, index) => (slide: PptxSlide, page: number, totalPages: number) =>
      addLeaderSummarySlide(slide, pptx, leaders, generatedLabel, page, totalPages, index > 0)),
    ...leaderPages.map((groups, index) => (slide: PptxSlide, page: number, totalPages: number) =>
      addFocusSlide(slide, pptx, groups, "Team Leader", index * 3, generatedLabel, page, totalPages)),
    ...managerPages.map((groups, index) => (slide: PptxSlide, page: number, totalPages: number) =>
      addFocusSlide(slide, pptx, groups, "Assistant Manager", index * 3, generatedLabel, page, totalPages)),
  ];
  const retainedSlides = slideBuilders.slice(0, MAX_SLIDES);
  const totalPages = retainedSlides.length;

  retainedSlides.forEach((buildSlide, index) => buildSlide(pptx.addSlide(), index + 1, totalPages));

  return pptx;
}

export async function downloadOverallInsightsPptx(input: PptInput) {
  const pptx = await buildOverallInsightsPptx(input);
  await pptx.writeFile({ fileName: `overall-insights-${new Date().toISOString().slice(0, 10)}.pptx`, compression: true });
}
