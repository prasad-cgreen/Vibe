import { describe, expect, it } from "vitest";
import { buildOverallDetails } from "./overallDetails";
import type { Analysis, Overall, Recording, WorkforceEmployee } from "./types";

function analysis(callId: string, agentId: string, teamLeader: string, tenureDays: number, exitType: string, reason: string): Analysis {
  return {
    callId,
    metadata: {
      callId,
      originalCallId: callId,
      agent: "",
      agentId: "",
      overallAgent: `Agent ${agentId}`,
      overallAgentId: agentId,
      process: "",
      lastKnownProcess: "Collections",
      teamLeader,
      tenureDays,
      exitType,
      callerMasked: "",
      callDate: null,
      durationSeconds: 60,
      status: "Answered",
      hasRecording: true,
      identityStatus: "matched",
      sourceReference: `Calls!${callId}`,
    },
    transcript: { text: "Evidence", provider: "test", model: "test", language: "en", speaker_aware: false, segments: [] },
    insight: {
      summary: reason,
      departure_intent: "explicit",
      intent_confidence: "high",
      intent_evidence: [],
      primary_reason: { category: reason, label: reason, confidence: "high", confidence_score: 80, evidence: [] },
      secondary_reasons: [],
      recurring_concerns: [],
      detected_subtopics: [],
      sentiment: "negative",
      uncertainties: [],
      recommended_follow_up_questions: [],
      analysis_mode: "test",
      evidence_status: "grounded",
      model_name: "test",
    },
  };
}

function classifiedOverall(rows: Array<[callId: string, agentId: string, agent: string]>): Overall {
  return {
    analysedAgents: rows.length,
    classifiedAgents: rows.length,
    inconclusiveAgents: 0,
    identityReviewRecords: 0,
    reviewRecords: [],
    categories: [{
      category: "Better Job Opportunity",
      count: rows.length,
      percentage: 100,
      agents: rows.map(([callId, agentId, agent]) => ({ callId, agent, agentId, confidenceScore: 80, summary: "" })),
    }],
  };
}

describe("Overall Insights workforce details", () => {
  it("builds individual rows and Team Leader aggregates", () => {
    const first = analysis("c1", "E1", "TL North", 15, "Absconded", "Better Salary/Incentives");
    const second = analysis("c2", "E2", "TL North", 75, "Other", "Better Salary/Incentives");
    const third = analysis("c3", "E3", "TL South", 200, "Resigned", "Team Leader/Management Issues");
    const overall: Overall = {
      analysedAgents: 3,
      classifiedAgents: 3,
      inconclusiveAgents: 0,
      identityReviewRecords: 0,
      reviewRecords: [],
      categories: [
        { category: "Better Salary/Incentives", count: 2, percentage: 66.7, agents: [
          { callId: "c1", agent: "Agent E1", agentId: "E1", confidenceScore: 80, summary: "" },
          { callId: "c2", agent: "Agent E2", agentId: "E2", confidenceScore: 80, summary: "" },
        ] },
        { category: "Team Leader/Management Issues", count: 1, percentage: 33.3, agents: [
          { callId: "c3", agent: "Agent E3", agentId: "E3", confidenceScore: 80, summary: "" },
        ] },
      ],
    };

    const result = buildOverallDetails([first, second, third], overall);

    expect(result.agents).toHaveLength(3);
    expect(result.agents[0]).toMatchObject({ agent: "Agent E1", tenureDays: 15, lastKnownProcess: "Collections", teamLeader: "TL North", exitType: "Absconded" });
    expect(result.agents.find((agent) => agent.agentId === "E2")?.exitType).toBe("Ask to Leave");
    expect(result.teamLeaders[0]).toMatchObject({ teamLeader: "TL North", totalAgents: 2, exitCount: 2, averageTenureDays: 45, earlyExitCount: 2 });
    expect(result.teamLeaders[0].exitTypes).toContainEqual({ label: "Ask to Leave", count: 1 });
    expect(result.teamLeaders[0].reasons[0]).toEqual({ label: "Better Salary/Incentives", count: 2, percentage: 100 });
  });

  it("uses the complete Overall population when the local analysis cache is smaller", () => {
    const first = analysis("c1", "E1", "TL North", 15, "Absconded", "Better Salary/Incentives");
    const secondRecording: Recording = {
      callId: "c2",
      originalCallId: "c2",
      agent: "",
      agentId: "",
      overallAgent: "Agent E2",
      overallAgentId: "E2",
      process: "",
      lastKnownProcess: "DMI Collections",
      teamLeader: "TL South",
      tenureDays: 120,
      exitType: "Resigned",
      callerMasked: "",
      callDate: null,
      durationSeconds: 60,
      status: "Answered",
      hasRecording: true,
      identityStatus: "matched",
      sourceReference: "Calls!c2",
    };
    const overall: Overall = {
      analysedAgents: 2,
      classifiedAgents: 2,
      inconclusiveAgents: 0,
      identityReviewRecords: 0,
      reviewRecords: [],
      categories: [{
        category: "Better Job Opportunity",
        count: 2,
        percentage: 100,
        agents: [
          { callId: "c1", agent: "Agent E1", agentId: "E1", confidenceScore: 82, summary: "" },
          { callId: "c2", agent: "Agent E2", agentId: "E2", confidenceScore: 88, summary: "" },
        ],
      }],
    };

    const result = buildOverallDetails([first], overall, [first.metadata, secondRecording]);

    expect(result.agents).toHaveLength(2);
    expect(result.agents.find((agent) => agent.agentId === "E2")).toMatchObject({
      agent: "Agent E2",
      tenureDays: 120,
      lastKnownProcess: "DMI Collections",
      teamLeader: "TL South",
      exitType: "Resigned",
      primaryReason: "Better Job Opportunity",
    });
  });

  it("enriches classified employees from the roster and leaves out roster-only and inconclusive employees", () => {
    const rohit: WorkforceEmployee = {
      agent: "ROHIT CHOUGULE",
      agentId: "CNTR0353",
      tenureDays: 91,
      lastKnownProcess: "Bandhan Bank",
      teamLeader: "Darshan Kadam",
      assistantManager: "Sandeep Kamble",
      exitType: "Absconded",
      sourceReference: "Exit Data!row 2",
    };
    const notAnalysed: WorkforceEmployee = { ...rohit, agent: "Not Called", agentId: "CNTR0999", sourceReference: "Exit Data!row 3" };
    const inconclusive: WorkforceEmployee = { ...rohit, agent: "Short Call", agentId: "CNTR0998", sourceReference: "Exit Data!row 4" };
    const overall: Overall = {
      ...classifiedOverall([["c1", "CNTR0353", "ROHIT CHOUGULE"]]),
      inconclusiveAgents: 1,
      reviewRecords: [{ callId: "c2", agent: "Short Call", callerNo: "", category: "Inconclusive", confidenceScore: 0, summary: "" }],
    };

    const result = buildOverallDetails([], overall, [], [rohit, notAnalysed, inconclusive]);

    expect(result.agents).toEqual([expect.objectContaining({
      agent: "ROHIT CHOUGULE",
      agentId: "CNTR0353",
      tenureDays: 91,
      lastKnownProcess: "Bandhan Bank",
      teamLeader: "Darshan Kadam",
      assistantManager: "Sandeep Kamble",
      exitType: "Absconded",
      primaryReason: "Better Job Opportunity",
      hasInsight: true,
    })]);
  });

  it("counts an employee once when the Exit Data sheet repeats them once per call", () => {
    const duplicateRows: WorkforceEmployee[] = [2, 3].map((row) => ({
      agent: "Duplicate Employee",
      agentId: "E-DUP",
      tenureDays: 30,
      lastKnownProcess: "Home Credit",
      teamLeader: "Akash Hivale",
      assistantManager: "Snehal Tupe",
      exitType: "Absconded",
      sourceReference: `Exit Data!row ${row}`,
    }));
    // Two analysed calls resolved to the same employee.
    const overall = classifiedOverall([["c1", "E-DUP", "Duplicate Employee"], ["c2", "", "Duplicate Employee"]]);

    const result = buildOverallDetails([], overall, [], duplicateRows);

    expect(result.agents).toHaveLength(1);
    expect(result.teamLeaders).toEqual([expect.objectContaining({
      teamLeader: "Akash Hivale",
      totalAgents: 1,
      exitCount: 1,
    })]);
  });

  it("keeps Sandeep Kamble an Assistant Manager and lists his direct reports as their own row", () => {
    const workforce: WorkforceEmployee[] = [
      ...Array.from({ length: 13 }, (_, index) => ({
        agent: `Agent ${index + 1}`,
        agentId: `E${index + 1}`,
        tenureDays: 30,
        lastKnownProcess: "Collections",
        teamLeader: `Team Leader ${index + 1}`,
        assistantManager: "Abhishek Belnekar",
        exitType: "Resigned",
        sourceReference: `Exit Data!row ${index + 2}`,
      })),
      {
        agent: "Direct report",
        agentId: "E14",
        tenureDays: 30,
        lastKnownProcess: "Collections",
        teamLeader: "Sandeep Kamble",
        assistantManager: "-",
        exitType: "Resigned",
        sourceReference: "Exit Data!row 15",
      },
    ];
    const overall = classifiedOverall(workforce.map((member, index) => [`c${index}`, member.agentId, member.agent]));

    const result = buildOverallDetails([], overall, [], workforce);

    expect(result.teamLeaders).toHaveLength(14);
    expect(result.teamLeaders.map((leader) => leader.teamLeader)).not.toContain("Sandeep Kamble");
    expect(result.teamLeaders.find((leader) => leader.teamLeader === "Sandeep Kamble (AM direct reports)")?.totalAgents).toBe(1);
    expect(result.assistantManagers.map((manager) => [manager.teamLeader, manager.totalAgents])).toEqual([
      ["Abhishek Belnekar", 13],
      ["Sandeep Kamble", 1],
    ]);
  });

  it("makes the Team Leader and Assistant Manager totals add up to every classified employee", () => {
    const row = (agentId: string, teamLeader: string, assistantManager: string, exitType = "Absconded"): WorkforceEmployee => ({
      agent: `Agent ${agentId}`,
      agentId,
      tenureDays: 30,
      lastKnownProcess: "Home Credit",
      teamLeader,
      assistantManager,
      exitType,
      sourceReference: `Exit Data!row ${agentId}`,
    });
    const workforce: WorkforceEmployee[] = [
      row("1", "Umesh Salunkhe", "Abhishek Belnekar"),
      row("2", "Daulat Tupere", "Abhishek Belnekar"),
      row("3", "Darshan Kadam", "Sandeep Kamble"),
      row("4", "Sandeep Kamble", "Sandeep Kamble"),
      row("5", "Akash Hivale", "Snehal Tupe", "Terminated"),
      row("6", "Bhagyashri Jadhav", "Shakti Yadav", "Resigned"),
      row("7", "Girish Bharda", "-"),
    ];
    const overall = classifiedOverall([
      ...workforce.map((member): [string, string, string] => [`c${member.agentId}`, member.agentId, member.agent]),
      ["c8", "CNTR0999", "Unknown Caller"],
    ]);

    const result = buildOverallDetails([], overall, [], workforce);
    const total = (groups: Array<{ totalAgents: number }>) => groups.reduce((sum, group) => sum + group.totalAgents, 0);

    expect(result.agents).toHaveLength(8);
    expect(total(result.teamLeaders)).toBe(8);
    expect(total(result.assistantManagers)).toBe(8);
    expect(result.assistantManagers.map((manager) => [manager.teamLeader, manager.totalAgents]).sort()).toEqual([
      ["Abhishek Belnekar", 2],
      ["No Assistant Manager", 1],
      ["Not in roster", 1],
      ["Sandeep Kamble", 2],
      ["Shakti Yadav", 1],
      ["Snehal Tupe", 1],
    ]);
    expect(result.teamLeaders.map((leader) => leader.teamLeader).sort()).toEqual([
      "Akash Hivale", "Bhagyashri Jadhav", "Darshan Kadam", "Daulat Tupere", "Girish Bharda", "Not in roster",
      "Sandeep Kamble (AM direct reports)", "Umesh Salunkhe",
    ]);
    expect(result.agents.find((agent) => agent.agentId === "7")?.assistantManager).toBe("No Assistant Manager");
  });
});
