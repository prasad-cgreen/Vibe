import { EXIT_CATEGORIES, type Analysis } from "./types";

/**
 * One colour per exit reason, so a reason looks the same in every chart.
 * Same colours as the PDF report (overallPdf.ts CHART_COLORS) when every reason but
 * "Better Salary/Incentives" has people.
 */
const REASON_COLORS: Record<string, string> = {
  "Better Salary/Incentives": "#6F8DA8",
  "Collection Target Pressure": "#3E71B8",
  "Team Leader/Management Issues": "#278F90",
  "Difficult Portfolio/Collection Bucket": "#C59149",
  "Process Change/Reallocation": "#8971B2",
  "Better Job Opportunity": "#DF824E",
  "Personal/Health/Family Reasons": "#629976",
  "Working Hours/Leave/Work Environment": "#C75B68",
  "Bad Language": "#9B7A52",
};
const SPARE = ["#5a8fd0", "#3fa7a0", "#d4a055", "#a08bc9", "#e89a6c", "#7fb38f", "#d77b86"];

export function reasonColor(label: string): string {
  if (REASON_COLORS[label]) return REASON_COLORS[label];
  let hash = 0;
  for (const char of label) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return SPARE[hash % SPARE.length];
}

const KNOWN = new Set<string>(EXIT_CATEGORIES);

/**
 * The employee's secondary reason, counted the way the processor counts it
 * (legacy/core/persistence.py): a known reason other than the primary one, at least 50%
 * confident and backed by a quote; the most confident wins, the first listed on a tie.
 */
export function secondaryReasonOf(analysis: Analysis | undefined, primary: string): string | undefined {
  const valid = (analysis?.insight.secondary_reasons ?? []).filter((reason) =>
    KNOWN.has(reason.category) && reason.category !== primary && reason.confidence_score >= 50 && reason.evidence?.length);
  if (!valid.length) return undefined;
  return valid.reduce((best, reason) => (reason.confidence_score > best.confidence_score ? reason : best)).category;
}
