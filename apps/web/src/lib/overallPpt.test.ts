import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildOverallInsightsPptx } from "./overallPpt";
import type { OverallAgentDetail, TeamLeaderDetail } from "./overallDetails";
import type { Overall } from "./types";

function agent(agentId: string, teamLeader: string, assistantManager: string, tenureDays: number | null, exitType: string, primaryReason: string): OverallAgentDetail {
  return {
    recordKey: agentId,
    callId: `call-${agentId}`,
    agent: `Agent ${agentId}`,
    agentId,
    tenureDays,
    lastKnownProcess: "Home Credit",
    teamLeader,
    assistantManager,
    exitType,
    primaryReason,
    confidenceScore: 80,
    hasInsight: primaryReason !== "Not analysed",
  };
}

function leader(teamLeader: string, totalAgents: number): TeamLeaderDetail {
  return { teamLeader, totalAgents, exitCount: totalAgents, knownTenureCount: totalAgents, averageTenureDays: 30, earlyExitCount: totalAgents, exitTypes: [], reasons: [] };
}

async function readSlides(pptx: Awaited<ReturnType<typeof buildOverallInsightsPptx>>) {
  const zip = await JSZip.loadAsync(await pptx.write({ outputType: "nodebuffer" }) as Buffer);
  const names = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort();
  return Promise.all(names.map((name) => zip.file(name)!.async("string")));
}

function textRuns(xml: string) {
  return [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) => match[1]);
}

describe("Overall Insights PPT", () => {
  const overall: Overall = {
    analysedAgents: 30,
    classifiedAgents: 28,
    inconclusiveAgents: 0,
    identityReviewRecords: 2,
    reviewRecords: [{ callId: "c9", agent: "Manual identity review", callerNo: "", category: "Inconclusive", confidenceScore: 10, summary: "" }],
    categories: [{ category: "Team Leader/Management Issues", count: 28, percentage: 100, agents: [] }],
  };
  const agents = [
    agent("E1", "TL North", "AM One", 10, "Absconded", "Team Leader/Management Issues"),
    agent("E2", "TL North", "AM One", 21, "Resigned", "Not analysed"),
    agent("E3", "TL South", "AM One", null, "Absconded", "Not analysed"),
  ];

  it("shows the workforce summary cards on the dashboard slide and omits identity review content", async () => {
    const pptx = await buildOverallInsightsPptx({
      overall,
      agents,
      teamLeaders: [leader("TL North", 2), leader("TL South", 1)],
      assistantManagers: [leader("AM One", 3)],
    });
    const slides = await readSlides(pptx);
    const text = textRuns(slides[0]);

    const pairs = ["TEAM LEADERS", "ASSISTANT MANAGER", "TOTAL EMPLOYEES", "ANALYSED INSIGHTS", "CLASSIFIED INSIGHTS", "AVERAGE TENURE"]
      .map((label) => [label, text[text.indexOf(label) + 1]]);
    expect(pairs).toEqual([
      ["TEAM LEADERS", "2"],
      ["ASSISTANT MANAGER", "1"],
      ["TOTAL EMPLOYEES", "3"],
      ["ANALYSED INSIGHTS", "30"],
      ["CLASSIFIED INSIGHTS", "28"],
      // Average of known tenures only (10, 21), rounded like the PDF export.
      ["AVERAGE TENURE", "16 days"],
    ]);
    expect(text).toContain("Exit interview dashboard");
    expect(text).toContain("Reasons for leaving");
    expect(text).toContain("Exit types");

    expect(slides.join(" ").toLowerCase()).not.toContain("identity review");
  });
});
