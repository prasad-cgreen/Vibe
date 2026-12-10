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
  identitySource?: string;
  sourceReference: string;
  recordingUrl?: string;
  recordingStatus?: string;
  recordingError?: string;
  assetId?: string;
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

export type Analysis = {
  callId: string;
  metadata: Recording;
  transcript: Record<string, unknown> & { text: string };
  insight: Record<string, unknown> & {
    departure_intent?: string;
    evidence_status?: string;
    primary_reason?: { category: string; confidence_score: number; evidence: unknown[] } | null;
    secondary_reasons?: Array<{ category: string; confidence_score: number; evidence: unknown[] }>;
  };
};

export type Job = {
  id: string;
  datasetId: string;
  callId: string;
  status: "queued" | "running" | "completed" | "failed";
  phase: "queued" | "transcribing" | "analysing" | "completed" | "failed";
  progress: number;
  error?: string;
  result?: Analysis;
  createdAt: string;
  updatedAt: string;
};
