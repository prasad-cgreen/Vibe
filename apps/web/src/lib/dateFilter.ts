import { secondaryReasonOf } from "./reasons";
import type { Analysis, Overall, Recording } from "./types";

/** An inclusive range of call days, "YYYY-MM-DD". An empty side means "no limit". */
export type DateRange = { from: string; to: string };

export const ALL_DATES: DateRange = { from: "", to: "" };

/** The call's day as "YYYY-MM-DD", or "" when the report has no usable date. */
export function callDay(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? "").trim());
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = value ? new Date(value) : undefined;
  return parsed && !Number.isNaN(parsed.getTime()) ? toDay(parsed) : "";
}

export function toDay(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const isAllDates = (range: DateRange) => !range.from && !range.to;

export function inRange(day: string, range: DateRange): boolean {
  if (isAllDates(range)) return true;
  if (!day) return false;
  return (!range.from || day >= range.from) && (!range.to || day <= range.to);
}

/** First and last call day in the report. */
export function callDaySpan(recordings: Recording[]): { first: string; last: string } | undefined {
  const days = recordings.map((row) => callDay(row.callDate)).filter(Boolean).sort();
  return days.length ? { first: days[0], last: days[days.length - 1] } : undefined;
}

/** Same rounding as the processor (legacy/core/persistence.py `_percentages`): one decimal, adding up to 100. */
export function percentages(counts: Record<string, number>, total: number): Record<string, number> {
  const keys = Object.keys(counts);
  if (total <= 0) return Object.fromEntries(keys.map((key) => [key, 0]));
  const raw = Object.fromEntries(keys.map((key) => [key, counts[key] * 100 / total]));
  const floored = Object.fromEntries(keys.map((key) => [key, Math.trunc(raw[key] * 10) / 10]));
  const remaining = Math.round((100 - keys.reduce((sum, key) => sum + floored[key], 0)) * 10);
  const order = [...keys].sort((a, b) => {
    const fraction = (key: string) => raw[key] * 10 - Math.trunc(raw[key] * 10);
    return fraction(b) - fraction(a) || counts[b] - counts[a];
  });
  for (const key of order.slice(0, Math.max(0, remaining))) floored[key] += 0.1;
  return Object.fromEntries(keys.map((key) => [key, Math.round(floored[key] * 10) / 10]));
}

/**
 * Overall insights limited to the employees whose call falls in the date range.
 * Mirrors the processor's rules: inconclusive calls stay out of the counts, and each
 * employee adds at most one secondary reason (their most confident valid one).
 */
export function filterOverallByDate(overall: Overall, recordings: Recording[], analyses: Analysis[], range: DateRange): Overall {
  if (isAllDates(range)) return overall;
  const dayByCall = new Map(recordings.map((row) => [row.callId, callDay(row.callDate)]));
  const keep = (callId: string) => inRange(dayByCall.get(callId) ?? "", range);

  const categories = overall.categories.map((category) => {
    const agents = (category.agents ?? []).filter((agent) => keep(agent.callId));
    return { ...category, agents, count: agents.length };
  });
  const classified = categories.reduce((sum, category) => sum + category.count, 0);
  const shares = percentages(Object.fromEntries(categories.map((category) => [category.category, category.count])), classified);

  const analysisByCall = new Map(analyses.map((item) => [item.callId, item]));
  const secondaryCounts: Record<string, number> = Object.fromEntries(
    (overall.secondaryCategories ?? overall.categories).map((row) => [row.category, 0]),
  );
  let agentsWithSecondary = 0;
  for (const category of categories) {
    for (const agent of category.agents) {
      const secondary = secondaryReasonOf(analysisByCall.get(agent.callId), category.category);
      if (!secondary) continue;
      secondaryCounts[secondary] = (secondaryCounts[secondary] ?? 0) + 1;
      agentsWithSecondary += 1;
    }
  }
  const secondaryTotal = Object.values(secondaryCounts).reduce((sum, count) => sum + count, 0);
  const secondaryShares = percentages(secondaryCounts, secondaryTotal);
  const reviewRecords = overall.reviewRecords.filter((record) => keep(record.callId));

  return {
    ...overall,
    categories: categories.map((category) => ({ ...category, percentage: shares[category.category] })),
    classifiedAgents: classified,
    analysedAgents: classified,
    inconclusiveAgents: reviewRecords.length,
    identityReviewRecords: Math.min(overall.identityReviewRecords, reviewRecords.length),
    reviewRecords,
    secondaryCategories: Object.entries(secondaryCounts).map(([category, count]) => ({ category, count, percentage: secondaryShares[category] })),
    agentsWithSecondary,
  };
}
