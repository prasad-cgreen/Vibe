import { describe, expect, it } from "vitest";
import { buildOverall, EXIT_CATEGORIES, normalizedPercentages } from "./overall.js";
import type { Analysis } from "./types.js";

function analysis(callId: string, agentId: string, category?: string): Analysis {
  return {
    callId,
    metadata: {
      callId,
      originalCallId: callId,
      agent: `Agent ${agentId}`,
      agentId,
      process: "Collections",
      callerMasked: "",
      callDate: null,
      durationSeconds: 60,
      status: "Answered",
      hasRecording: true,
      identityStatus: "matched",
      sourceReference: `Calls!${callId}`,
    },
    transcript: { text: "Evidence transcript" },
    insight: {
      summary: category ? `Supported ${category}` : "No clear reason",
      departure_intent: category ? "explicit" : "unclear",
      evidence_status: category ? "grounded" : "insufficient",
      primary_reason: category ? { category, confidence_score: 85, evidence: [{ quote: "Evidence" }] } : null,
    },
  };
}

describe("overall insights", () => {
  it("normalizes rounded percentages to exactly 100", () => {
    const counts = Object.fromEntries(EXIT_CATEGORIES.map((category) => [category, 0])) as Record<(typeof EXIT_CATEGORIES)[number], number>;
    counts["Better Salary/Incentives"] = 1;
    counts["Collection Target Pressure"] = 1;
    counts["Team Leader/Management Issues"] = 1;

    const percentages = normalizedPercentages(counts, 3);

    expect(Math.round(Object.values(percentages).reduce((sum, value) => sum + value, 0) * 10) / 10).toBe(100);
    expect(Object.values(percentages).filter(Boolean).sort()).toEqual([33.3, 33.3, 33.4]);
  });

  it("counts each agent once by primary reason and excludes inconclusive analyses", () => {
    const result = buildOverall([
      analysis("new-agent-1", "E1", "Team Leader/Management Issues"),
      analysis("old-agent-1", "E1", "Better Salary/Incentives"),
      analysis("agent-2", "E2", "Team Leader/Management Issues"),
      analysis("agent-3", "E3", "Collection Target Pressure"),
      analysis("agent-4", "E4", undefined),
    ]);

    // The inconclusive call is not counted as an analysed insight.
    expect(result.analysedAgents).toBe(3);
    expect(result.classifiedAgents).toBe(3);
    expect(result.inconclusiveAgents).toBe(1);
    expect(result.identityReviewRecords).toBe(0);
    expect(Math.round(result.categories.reduce((sum, item) => sum + item.percentage, 0) * 10) / 10).toBe(100);
    expect(result.categories.find((item) => item.category === "Team Leader/Management Issues")).toMatchObject({ count: 2, percentage: 66.7 });
    expect(result.categories.find((item) => item.category === "Collection Target Pressure")).toMatchObject({ count: 1, percentage: 33.3 });
    expect(result.categories.find((item) => item.category === "Better Salary/Incentives")?.count).toBe(0);
  });

  it("links an unmatched call to its employee by phone and keeps the classified call", () => {
    const classified = analysis("old-classified", "E1", "Collection Target Pressure");
    classified.metadata.callerNo = "+91 98765 43210";
    const later = analysis("new-inconclusive", "", undefined);
    later.metadata.agent = "";
    later.metadata.callerNo = "9876543210";
    later.metadata.identityStatus = "unmatched";

    // Newest first, as listAnalyses returns them.
    const result = buildOverall([later, classified]);

    expect(result.classifiedAgents).toBe(1);
    expect(result.inconclusiveAgents).toBe(0);
    expect(result.reviewRecords).toEqual([]);
    expect(result.categories.find((item) => item.category === "Collection Target Pressure")?.agents[0]?.callId).toBe("old-classified");
  });

  it("includes classified unmatched calls without double-counting them for review", () => {
    const review = analysis("review-call", "", "Working Hours/Leave/Work Environment");
    review.metadata.agent = "";
    review.metadata.callerNo = "9220957281";
    review.metadata.identityStatus = "unmatched";

    const result = buildOverall([review]);

    expect(result.analysedAgents).toBe(1);
    expect(result.classifiedAgents).toBe(1);
    expect(result.identityReviewRecords).toBe(0);
    expect(result.reviewRecords).toEqual([]);
    expect(result.categories.find((item) => item.category === "Working Hours/Leave/Work Environment")?.count).toBe(1);
  });

  it("counts one secondary reason per classified agent, the most confident one, excluding the primary reason", () => {
    const reason = (category: string, confidence = 70, evidence: unknown[] = [{ quote: "Evidence" }]) => ({ category, confidence_score: confidence, evidence });
    const first = analysis("call-1", "E1", "Team Leader/Management Issues");
    first.insight.secondary_reasons = [
      reason("Working Hours/Leave/Work Environment"),
      reason("Working Hours/Leave/Work Environment"), // duplicate mention
      reason("Team Leader/Management Issues"), // same as primary
      reason("Better Salary/Incentives", 40), // below the 50% threshold
      reason("Bad Language", 80, []), // no evidence
    ];
    const second = analysis("call-2", "E2", "Collection Target Pressure");
    // Personal/Health/Family is more confident, so it is the one counted for this agent.
    second.insight.secondary_reasons = [reason("Working Hours/Leave/Work Environment"), reason("Personal/Health/Family Reasons", 85)];
    const inconclusive = analysis("call-3", "E3", undefined);
    inconclusive.insight.secondary_reasons = [reason("Bad Language")];

    const result = buildOverall([first, second, inconclusive]);
    const counts = Object.fromEntries(result.secondaryCategories.filter((item) => item.count).map((item) => [item.category, item.count]));

    expect(counts).toEqual({ "Working Hours/Leave/Work Environment": 1, "Personal/Health/Family Reasons": 1 });
    expect(result.agentsWithSecondary).toBe(2);
    // One reason per agent, so the total equals the number of agents.
    expect(result.secondaryCategories.reduce((sum, item) => sum + item.count, 0)).toBe(2);
    expect(Math.round(result.secondaryCategories.reduce((sum, item) => sum + item.percentage, 0) * 10) / 10).toBe(100);
  });

  it("leaves inconclusive calls out of the analysed and identity review counts but keeps them listed", () => {
    const result = buildOverall([analysis("failed-call", "E5", undefined)]);

    expect(result.analysedAgents).toBe(0);
    expect(result.classifiedAgents).toBe(0);
    expect(result.inconclusiveAgents).toBe(1);
    expect(result.identityReviewRecords).toBe(0);
    expect(result.reviewRecords[0]).toMatchObject({ callId: "failed-call" });
  });
});
