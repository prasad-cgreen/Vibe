import type { Analysis, Overall, Recording, WorkforceEmployee } from "./types";

export type OverallAgentDetail = {
  recordKey: string;
  callId: string;
  agent: string;
  agentId: string;
  tenureDays: number | null;
  lastKnownProcess: string;
  teamLeader: string;
  assistantManager: string;
  exitType: string;
  primaryReason: string;
  confidenceScore: number;
  hasInsight: boolean;
};

export type TeamLeaderDetail = {
  teamLeader: string;
  totalAgents: number;
  exitCount: number;
  knownTenureCount: number;
  averageTenureDays: number | null;
  earlyExitCount: number;
  exitTypes: Array<{ label: string; count: number }>;
  reasons: Array<{ label: string; count: number; percentage: number }>;
};

// Fallback for datasets without an "Asst Manager" column: these reporting
// leads are known Assistant Managers. Every name found in the Asst Manager
// column is also treated as an Assistant Manager.
const ASSISTANT_MANAGER_REPORTING_LEADS = new Set(["sandeep kamble"]);
// Values used in the roster to mean "no Assistant Manager".
const EMPTY_MANAGER_VALUES = new Set(["-", "--", "na", "n/a", "nil", "none", "not available", "not applicable"]);
// Reporting groups that keep the Team Leader and Assistant Manager totals equal
// to the overall employee count.
export const NOT_IN_ROSTER = "Not in roster";
export const NO_ASSISTANT_MANAGER = "No Assistant Manager";
export const DIRECT_REPORTS_SUFFIX = " (AM direct reports)";

function clean(value?: string | null) {
  return String(value ?? "").trim();
}

function cleanManager(value?: string | null) {
  const manager = clean(value);
  return EMPTY_MANAGER_VALUES.has(manager.toLocaleLowerCase()) ? "" : manager;
}

export function isRecordedExit(agent: Pick<OverallAgentDetail, "exitType">) {
  return !["", "active", "not available"].includes(agent.exitType.toLocaleLowerCase());
}

export function countRecordedExits(agents: Array<Pick<OverallAgentDetail, "exitType">>) {
  return agents.filter(isRecordedExit).length;
}

export function summarizeReportingGroup(name: string, rows: OverallAgentDetail[]): TeamLeaderDetail {
  const knownTenures = rows.map((row) => row.tenureDays).filter((value): value is number => value !== null);
  const exits = rows.filter(isRecordedExit);
  const reasons = countValues(rows.map((row) => row.primaryReason).filter((reason) => !["Inconclusive", "Not analysed"].includes(reason)))
    .map((reason) => ({ ...reason, percentage: Math.round(reason.count * 1000 / rows.length) / 10 }));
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
  };
}

function displayExitType(value?: string | null) {
  const exitType = clean(value);
  if (exitType.toLocaleLowerCase() === "other") return "Ask to Leave";
  return exitType || "Not available";
}

function detailKey(value: Pick<OverallAgentDetail, "agentId" | "agent" | "callId">) {
  const id = clean(value.agentId).toLocaleLowerCase();
  if (id) return `id:${id}`;
  const name = clean(value.agent).toLocaleLowerCase();
  return name ? `name:${name}` : `call:${value.callId}`;
}

function countValues(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function canonicalLabels(values: string[]) {
  const variants = new Map<string, Map<string, number>>();
  for (const value of values) {
    const key = value.toLocaleLowerCase();
    const counts = variants.get(key) ?? new Map<string, number>();
    counts.set(value, (counts.get(value) ?? 0) + 1);
    variants.set(key, counts);
  }
  return new Map([...variants.entries()].map(([key, counts]) => [
    key,
    [...counts.entries()].sort((a, b) => {
      const casingScore = (value: string) => value.split(/\s+/).filter((word) => /^[A-Z]/.test(word)).length;
      return casingScore(b[0]) - casingScore(a[0]) || b[1] - a[1] || a[0].localeCompare(b[0]);
    })[0][0],
  ]));
}

export function buildOverallDetails(analyses: Analysis[], overall: Overall, recordings: Recording[] = [], workforce: WorkforceEmployee[] = []) {
  const authoritativeRecords: Array<{
    callId: string;
    agent: string;
    agentId: string;
    category: string;
    confidenceScore: number;
    classified: boolean;
  }> = [];
  for (const category of overall.categories) {
    for (const agent of category.agents ?? []) {
      authoritativeRecords.push({
        callId: agent.callId,
        agent: agent.agent || agent.callerNo || "",
        agentId: agent.agentId,
        category: category.category,
        confidenceScore: agent.confidenceScore,
        classified: true,
      });
    }
  }
  for (const record of overall.reviewRecords) {
    authoritativeRecords.push({
      callId: record.callId,
      agent: record.agent || record.callerNo || "",
      agentId: "",
      category: record.category || "Inconclusive",
      confidenceScore: record.confidenceScore,
      classified: false,
    });
  }

  const analysisByCallId = new Map(analyses.map((analysis) => [analysis.callId, analysis]));
  const recordingByCallId = new Map(recordings.map((recording) => [recording.callId, recording]));

  // Persistent Overall Insights is the authoritative population. The locally
  // loaded analyses can be a smaller cache, so only use them as enrichment.
  if (!authoritativeRecords.length) {
    for (const analysis of analyses) {
      const primary = analysis.insight.primary_reason;
      authoritativeRecords.push({
        callId: analysis.callId,
        agent: analysis.metadata.overallAgent || analysis.metadata.agent || analysis.metadata.callerNo || analysis.metadata.callerMasked,
        agentId: analysis.metadata.overallAgentId || analysis.metadata.agentId,
        category: analysis.insight.primary_reason?.category || "Inconclusive",
        confidenceScore: analysis.insight.primary_reason?.confidence_score ?? 0,
        classified: Boolean(primary?.category && primary.confidence_score >= 50 && analysis.insight.evidence_status !== "insufficient"),
      });
    }
  }

  const uniqueAgents = new Map<string, OverallAgentDetail>();
  for (const record of authoritativeRecords) {
    // Inconclusive calls carry no exit reason and are not part of the analysed
    // population (they are listed separately as review records).
    if (!record.classified) continue;
    const analysis = analysisByCallId.get(record.callId);
    const analysed = analysis?.metadata;
    const source = recordingByCallId.get(record.callId);
    const rawTenure = analysed?.tenureDays ?? source?.tenureDays;
    const tenureDays = typeof rawTenure === "number" && Number.isFinite(rawTenure) ? rawTenure : null;
    const detail: OverallAgentDetail = {
      recordKey: `analysis:${record.callId}`,
      callId: record.callId,
      agent: clean(analysed?.overallAgent || source?.overallAgent || record.agent || analysed?.agent || source?.agent || analysed?.callerNo || source?.callerNo || analysed?.callerMasked || source?.callerMasked) || "Manual identity review",
      agentId: clean(analysed?.overallAgentId || source?.overallAgentId || record.agentId || analysed?.agentId || source?.agentId),
      tenureDays,
      lastKnownProcess: clean(analysed?.lastKnownProcess || source?.lastKnownProcess || analysed?.process || source?.process) || "Not available",
      teamLeader: clean(analysed?.teamLeader || source?.teamLeader) || "Unassigned",
      assistantManager: cleanManager(analysed?.assistantManager) || cleanManager(source?.assistantManager),
      exitType: displayExitType(analysed?.exitType || source?.exitType),
      primaryReason: record.category || analysis?.insight.primary_reason?.category || "Inconclusive",
      confidenceScore: record.confidenceScore || analysis?.insight.primary_reason?.confidence_score || 0,
      hasInsight: true,
    };
    const key = detailKey(detail);
    if (!uniqueAgents.has(key)) uniqueAgents.set(key, detail);
  }

  // The population is the employees with a classified exit reason, one row
  // each. The roster (Exit Data sheet) only adds Team Leader, Assistant
  // Manager, tenure, process and exit type; a classified insight that is not in
  // the roster is still counted, under "Not in roster".
  let rawAgents: OverallAgentDetail[];
  if (workforce.length) {
    const rosterById = new Map<string, WorkforceEmployee>();
    const rosterByName = new Map<string, WorkforceEmployee>();
    for (const member of workforce) {
      const id = clean(member.agentId).toLocaleLowerCase();
      const name = clean(member.agent).toLocaleLowerCase();
      if (id && !rosterById.has(id)) rosterById.set(id, member);
      if (name && !rosterByName.has(name)) rosterByName.set(name, member);
    }
    const seen = new Set<string>();
    rawAgents = [];
    for (const insight of uniqueAgents.values()) {
      const member = (insight.agentId && rosterById.get(insight.agentId.toLocaleLowerCase())) || rosterByName.get(insight.agent.toLocaleLowerCase());
      const detail: OverallAgentDetail = member
        ? {
          ...insight,
          agent: clean(member.agent) || insight.agent,
          agentId: clean(member.agentId) || insight.agentId,
          tenureDays: typeof member.tenureDays === "number" && Number.isFinite(member.tenureDays) ? member.tenureDays : insight.tenureDays,
          lastKnownProcess: clean(member.lastKnownProcess) || insight.lastKnownProcess,
          teamLeader: clean(member.teamLeader) || insight.teamLeader,
          assistantManager: cleanManager(member.assistantManager) || insight.assistantManager,
          exitType: displayExitType(member.exitType || insight.exitType),
        }
        : { ...insight, teamLeader: insight.teamLeader === "Unassigned" ? NOT_IN_ROSTER : insight.teamLeader };
      // Two calls resolved to the same roster employee count once.
      const key = detailKey(detail);
      if (seen.has(key)) continue;
      seen.add(key);
      rawAgents.push(detail);
    }
  } else {
    rawAgents = [...uniqueAgents.values()];
  }
  const teamLeaderLabels = canonicalLabels(rawAgents.map((agent) => agent.teamLeader));
  const assistantManagerLabels = canonicalLabels(rawAgents.map((agent) => agent.assistantManager).filter(Boolean));
  const processLabels = canonicalLabels(rawAgents.map((agent) => agent.lastKnownProcess));
  const exitTypeLabels = canonicalLabels(rawAgents.map((agent) => agent.exitType));
  const labelled = rawAgents.map((agent) => ({
    ...agent,
    teamLeader: teamLeaderLabels.get(agent.teamLeader.toLocaleLowerCase()) ?? agent.teamLeader,
    assistantManager: assistantManagerLabels.get(agent.assistantManager.toLocaleLowerCase()) ?? agent.assistantManager,
    lastKnownProcess: processLabels.get(agent.lastKnownProcess.toLocaleLowerCase()) ?? agent.lastKnownProcess,
    exitType: exitTypeLabels.get(agent.exitType.toLocaleLowerCase()) ?? agent.exitType,
  }));

  // Assistant Managers come from the roster's Asst Manager column, plus known
  // Assistant Managers who appear only as a reporting lead.
  const managerNames = new Map<string, string>();
  for (const agent of labelled) {
    if (agent.assistantManager) managerNames.set(agent.assistantManager.toLocaleLowerCase(), agent.assistantManager);
  }
  for (const agent of labelled) {
    const key = agent.teamLeader.toLocaleLowerCase();
    if (ASSISTANT_MANAGER_REPORTING_LEADS.has(key) && !managerNames.has(key)) managerNames.set(key, agent.teamLeader);
  }

  // Every employee belongs to exactly one Team Leader row and one Assistant
  // Manager row, so both breakdowns add up to the overall employee count:
  // - an Assistant Manager's direct reports form their own row in the Team
  //   Leader breakdown ("<AM> (AM direct reports)") and count under that AM;
  // - employees with no Assistant Manager count under "No Assistant Manager".
  const agents = labelled.map((agent) => {
    const manager = managerNames.get(agent.teamLeader.toLocaleLowerCase());
    if (manager) {
      return { ...agent, teamLeader: `${agent.teamLeader}${DIRECT_REPORTS_SUFFIX}`, assistantManager: agent.assistantManager || manager };
    }
    if (!agent.assistantManager) {
      return { ...agent, assistantManager: agent.teamLeader === NOT_IN_ROSTER ? NOT_IN_ROSTER : NO_ASSISTANT_MANAGER };
    }
    return agent;
  })
    .sort((a, b) => a.teamLeader.localeCompare(b.teamLeader) || a.agent.localeCompare(b.agent));

  const byExitsThenSize = (a: TeamLeaderDetail, b: TeamLeaderDetail) =>
    b.exitCount - a.exitCount || b.totalAgents - a.totalAgents || a.teamLeader.localeCompare(b.teamLeader);
  const groupBy = (field: "teamLeader" | "assistantManager") => {
    const grouped = new Map<string, OverallAgentDetail[]>();
    for (const agent of agents) {
      const rows = grouped.get(agent[field]) ?? [];
      rows.push(agent);
      grouped.set(agent[field], rows);
    }
    return [...grouped.entries()].map(([name, rows]) => summarizeReportingGroup(name, rows)).sort(byExitsThenSize);
  };

  const teamLeaders = groupBy("teamLeader");
  const assistantManagers = groupBy("assistantManager");

  return { agents, teamLeaders, assistantManagers };
}

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

