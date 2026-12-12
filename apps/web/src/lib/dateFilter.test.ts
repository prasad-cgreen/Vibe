import { describe, expect, it } from "vitest";
import { ALL_DATES, callDay, filterOverallByDate, inRange, percentages } from "./dateFilter";
import type { Analysis, Overall, Recording } from "./types";

const recording = (callId: string, callDate: string | null) => ({ callId, callDate }) as Recording;
const reason = (category: string, confidence_score: number, evidence = 1) =>
  ({ category, label: category, confidence: "high", confidence_score, evidence: Array.from({ length: evidence }, () => ({ quote: "q" })) }) as unknown as Analysis["insight"]["secondary_reasons"][number];
const analysis = (callId: string, secondary: ReturnType<typeof reason>[]) => ({ callId, insight: { secondary_reasons: secondary } }) as unknown as Analysis;
const person = (callId: string) => ({ callId, agent: callId, agentId: callId, confidenceScore: 80, summary: "" });

const overall: Overall = {
  analysedAgents: 3,
  classifiedAgents: 3,
  inconclusiveAgents: 1,
  identityReviewRecords: 0,
  agentsWithSecondary: 2,
  secondaryCategories: [{ category: "Better Salary/Incentives", count: 1, percentage: 50 }, { category: "Bad Language", count: 1, percentage: 50 }],
  reviewRecords: [{ callId: "d", agent: "d", callerNo: "", category: "Inconclusive", confidenceScore: 0, summary: "" }],
  categories: [
    { category: "Better Salary/Incentives", count: 2, percentage: 66.7, agents: [person("a"), person("b")] },
    { category: "Bad Language", count: 1, percentage: 33.3, agents: [person("c")] },
  ],
};
const recordings = [recording("a", "2026-10-05 00:00:00"), recording("b", "2026-11-02 00:00:00"), recording("c", "2026-11-20"), recording("d", "2026-11-21")];
const analyses = [
  analysis("a", [reason("Bad Language", 70)]),
  analysis("b", [reason("Bad Language", 60), reason("Better Salary/Incentives", 90)]), // Better Salary is b's own primary reason, so Bad Language counts.
  analysis("c", [reason("Better Salary/Incentives", 40)]), // Below 50: not counted.
];

describe("date filter", () => {
  it("reads call days and ranges", () => {
    expect(callDay("2026-10-05 00:00:00")).toBe("2026-10-05");
    expect(callDay(null)).toBe("");
    expect(inRange("2026-10-05", ALL_DATES)).toBe(true);
    expect(inRange("", { from: "2026-10-01", to: "" })).toBe(false);
    expect(inRange("2026-10-31", { from: "2026-10-01", to: "2026-10-31" })).toBe(true);
  });

  it("rounds like the processor, adding up to 100", () => {
    const shares = percentages({ x: 1, y: 1, z: 1 }, 3);
    expect(shares.x + shares.y + shares.z).toBeCloseTo(100, 5);
    expect(Object.values(shares).sort()).toEqual([33.3, 33.3, 33.4]);
  });

  it("returns the same object for all dates", () => {
    expect(filterOverallByDate(overall, recordings, analyses, ALL_DATES)).toBe(overall);
  });

  it("keeps only people whose call is in the range", () => {
    const november = filterOverallByDate(overall, recordings, analyses, { from: "2026-11-01", to: "2026-11-30" });
    expect(november.classifiedAgents).toBe(2);
    expect(november.categories.map((row) => [row.category, row.count, row.percentage])).toEqual([["Better Salary/Incentives", 1, 50], ["Bad Language", 1, 50]]);
    expect(november.inconclusiveAgents).toBe(1);
    expect(november.agentsWithSecondary).toBe(1);
    expect(november.secondaryCategories).toEqual([{ category: "Better Salary/Incentives", count: 0, percentage: 0 }, { category: "Bad Language", count: 1, percentage: 100 }]);
  });

  it("gives an empty result when no call is in the range", () => {
    const empty = filterOverallByDate(overall, recordings, analyses, { from: "2027-01-01", to: "2027-01-31" });
    expect(empty.classifiedAgents).toBe(0);
    expect(empty.reviewRecords).toEqual([]);
  });
});
