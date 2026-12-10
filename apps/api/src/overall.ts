import type { Analysis } from "./types.js";

export const EXIT_CATEGORIES = [
  "Better Salary/Incentives",
  "Collection Target Pressure",
  "Team Leader/Management Issues",
  "Difficult Portfolio/Collection Bucket",
  "Process Change/Reallocation",
  "Better Job Opportunity",
  "Personal/Health/Family Reasons",
  "Working Hours/Leave/Work Environment",
  "Bad Language",
] as const;

type Category = (typeof EXIT_CATEGORIES)[number];

function agentKey(value: Analysis) {
  const status = value.metadata.identityStatus || "not_attempted";
  if (!["matched", "not_attempted"].includes(status)) return undefined;
  const agentId = value.metadata.agentId.trim().toLowerCase();
  if (agentId) return `id:${agentId}`;
  const agent = value.metadata.agent.trim().toLowerCase();
  return agent ? `name:${agent}` : undefined;
}

/** Allocate one-decimal percentages with the largest-remainder method. */
export function normalizedPercentages(counts: Record<Category, number>, total: number) {
  const result = Object.fromEntries(EXIT_CATEGORIES.map((category) => [category, 0])) as Record<Category, number>;
  if (total <= 0) return result;

  const rawTenths = EXIT_CATEGORIES.map((category, index) => {
    const exact = counts[category] * 1000 / total;
    const floor = Math.floor(exact);
    return { category, index, floor, remainder: exact - floor };
  });
  let tenthsLeft = 1000 - rawTenths.reduce((sum, item) => sum + item.floor, 0);
  const allocationOrder = [...rawTenths].sort((a, b) => b.remainder - a.remainder || b.floor - a.floor || a.index - b.index);
  for (let index = 0; index < tenthsLeft; index += 1) {
    const target = allocationOrder[index % allocationOrder.length];
    if (target) target.floor += 1;
  }
  for (const item of rawTenths) result[item.category] = item.floor / 10;
  return result;
}

function phoneKey(value: Analysis) {
  const digits = String(value.metadata.callerNo ?? "").replace(/\D+/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

function isReliable(value: Analysis) {
  const primary = value.insight.primary_reason;
  const category = primary?.category as Category | undefined;
  return Boolean(
    ["explicit", "implied"].includes(value.insight.departure_intent ?? "")
    && value.insight.evidence_status !== "insufficient"
    && primary
    && primary.confidence_score >= 50
    && primary.evidence.length > 0
    && category
    && EXIT_CATEGORIES.includes(category),
  );
}

export function buildOverall(values: Analysis[]) {
  // Calls from the same phone number belong to the same employee, even when
  // only one of them was matched to a name: reuse that employee's key.
  const keyByPhone = new Map<string, string>();
  for (const value of values) {
    const number = phoneKey(value);
    const key = agentKey(value);
    if (number && key && !keyByPhone.has(number)) keyByPhone.set(number, key);
  }
  const latest = new Map<string, Analysis>();
  for (const value of values) {
    const number = phoneKey(value);
    let key = agentKey(value) ?? keyByPhone.get(number) ?? (number ? `phone:${number}` : undefined);
    if (!key) {
      // A missing agent match must not turn a successfully analysed call into
      // an identity-review record. Keep the call as its own analysed record.
      key = `review:${value.callId}`;
    }
    // listAnalyses returns newest records first. Keep the newest classified
    // call; a later inconclusive call (e.g. a short call that said nothing)
    // only wins when the employee has no classified call at all.
    const existing = latest.get(key);
    if (!existing || (isReliable(value) && !isReliable(existing))) latest.set(key, value);
  }

  const counts = Object.fromEntries(EXIT_CATEGORIES.map((category) => [category, 0])) as Record<Category, number>;
  const agents = {} as Record<Category, Array<{
    callId: string;
    agent: string;
    agentId: string;
    confidenceScore: number;
    summary: string;
  }>>;
  for (const category of EXIT_CATEGORIES) agents[category] = [];
  const secondaryCounts = Object.fromEntries(EXIT_CATEGORIES.map((category) => [category, 0])) as Record<Category, number>;
  let agentsWithSecondary = 0;
  let inconclusiveAgents = 0;
  const reviewRecords: Analysis[] = [];
  for (const value of latest.values()) {
    const primary = value.insight.primary_reason;
    const category = primary?.category as Category | undefined;
    if (!isReliable(value) || !primary || !category) {
      inconclusiveAgents += 1;
      reviewRecords.push(value);
      continue;
    }
    counts[category] += 1;
    // Secondary reason: one per agent, the most confident supported reason other
    // than the primary (the first listed wins a tie), so mentions equal agents.
    const validSecondary = (value.insight.secondary_reasons ?? [])
      .filter((reason) => reason.category !== category
        && EXIT_CATEGORIES.includes(reason.category as Category)
        && reason.confidence_score >= 50
        && reason.evidence.length > 0);
    if (validSecondary.length) {
      const best = validSecondary.reduce((top, reason) => (reason.confidence_score > top.confidence_score ? reason : top));
      secondaryCounts[best.category as Category] += 1;
      agentsWithSecondary += 1;
    }
    agents[category].push({
      callId: value.callId,
      agent: value.metadata.agent || value.metadata.callerNo || value.metadata.callerMasked || "Manual identity review",
      agentId: value.metadata.agentId,
      confidenceScore: primary.confidence_score,
      summary: String(value.insight.summary ?? ""),
    });
  }

  const classifiedAgents = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const percentages = normalizedPercentages(counts, classifiedAgents);
  const secondaryTotal = Object.values(secondaryCounts).reduce((sum, count) => sum + count, 0);
  const secondaryPercentages = normalizedPercentages(secondaryCounts, secondaryTotal);
  return {
    secondaryCategories: EXIT_CATEGORIES.map((category) => ({
      category,
      count: secondaryCounts[category],
      percentage: secondaryPercentages[category],
    })),
    agentsWithSecondary,
    // Inconclusive calls carry no usable exit reason, so they are not counted as
    // analysed insights or identity-review records. They stay in reviewRecords
    // so employee views can still mark them Inconclusive.
    analysedAgents: classifiedAgents,
    classifiedAgents,
    inconclusiveAgents,
    identityReviewRecords: reviewRecords.length - inconclusiveAgents,
    reviewRecords: reviewRecords.map((value) => ({
      callId: value.callId,
      agent: value.metadata.agent || value.metadata.callerNo || value.metadata.callerMasked || "Manual identity review",
      callerNo: value.metadata.callerNo || value.metadata.callerMasked || "",
      category: value.insight.primary_reason?.category ?? "Inconclusive",
      confidenceScore: value.insight.primary_reason?.confidence_score ?? 0,
      summary: String(value.insight.summary ?? ""),
    })),
    categories: EXIT_CATEGORIES.map((category) => ({
      category,
      count: counts[category],
      percentage: percentages[category],
      agents: agents[category],
    })),
  };
}
