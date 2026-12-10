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

export const CATEGORY_COLORS = [
  "#5d96c8", // Better Salary/Incentives - soft blue
  "#f29a4a", // Collection Target Pressure - soft orange
  "#b77a52", // Team Leader/Management Issues - soft brown
  "#d7b56d", // Difficult Portfolio/Collection Bucket - warm yellow
  "#69ae70", // Process Change/Reallocation - soft green
  "#37aeb8", // Better Job Opportunity - soft teal
  "#9bcb63", // Personal/Health/Family Reasons - light green
  "#f3b777", // Working Hours/Leave/Work Environment - light orange
  "#e45f68", // Bad Language - soft red
];

export type ExitCategory = (typeof EXIT_CATEGORIES)[number];

export type Recording = {
  callId: string;
  originalCallId: string;
  agent: string;
  agentId: string;
  process: string;
  callerNo?: string;
  callerMasked: string;
  callDate: string | null;
  durationSeconds: number | null;
  status: string;
  hasRecording: boolean;
  identityStatus: string;
  sourceReference: string;
  recordingStatus?: string;
  recordingError?: string;
  overallAgent?: string;
  overallAgentId?: string;
  tenureDays?: number | null;
  lastKnownProcess?: string;
  teamLeader?: string;
  assistantManager?: string;
  exitType?: string;
};

export type WorkforceEmployee = {
  agent: string;
  agentId: string;
  tenureDays: number | null;
  lastKnownProcess: string;
  teamLeader: string;
  assistantManager: string;
  exitType: string;
  sourceReference: string;
};

export type Dataset = {
  id: string;
  name: string;
  sheetName: string;
  metrics: Record<string, number>;
  warnings: string[];
  recordings: Recording[];
  workforce?: WorkforceEmployee[];
};

export type Evidence = {
  quote: string;
  speaker: string;
  start_seconds?: number | null;
  end_seconds?: number | null;
  source_reference: string;
};

export type Reason = {
  category: string;
  label: string;
  confidence: "high" | "medium" | "low";
  confidence_score: number;
  evidence: Evidence[];
};

export type Insight = {
  summary: string;
  departure_intent: string;
  intent_confidence: string;
  intent_evidence: Evidence[];
  primary_reason: Reason | null;
  secondary_reasons: Reason[];
  recurring_concerns: Reason[];
  detected_subtopics: Array<{ label: string; category: string; confidence_score: number; evidence: Evidence[] }>;
  sentiment: string;
  uncertainties: string[];
  recommended_follow_up_questions: string[];
  analysis_mode: string;
  evidence_status: string;
  model_name: string;
};

export type Transcript = {
  text: string;
  provider: string;
  model: string;
  language: string;
  speaker_aware: boolean;
  segments: Array<Record<string, unknown>>;
};

export type Analysis = {
  callId: string;
  metadata: Recording;
  transcript: Transcript;
  insight: Insight;
};

export type Job = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  phase: "queued" | "transcribing" | "analysing" | "completed" | "failed";
  progress: number;
  error?: string;
  result?: Analysis;
};

export type Overall = {
  /** Secondary exit reasons of classified employees (one mention per employee and category). */
  secondaryCategories?: Array<{ category: string; count: number; percentage: number }>;
  /** Classified employees with at least one secondary exit reason. */
  agentsWithSecondary?: number;
  analysedAgents: number;
  classifiedAgents: number;
  inconclusiveAgents: number;
  identityReviewRecords: number;
  reviewRecords: Array<{
    callId: string;
    agent: string;
    callerNo: string;
    category: string;
    confidenceScore: number;
    summary: string;
  }>;
  categories: Array<{
    category: string;
    count: number;
    percentage: number;
    agents?: Array<{
      callId: string;
      agent: string;
      agentId: string;
      callerNo?: string;
      identityStatus?: string;
      confidenceScore: number;
      summary: string;
    }>;
  }>;
};
