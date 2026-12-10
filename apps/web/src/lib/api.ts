import type { Analysis, Dataset, Job, Overall, Transcript } from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error ?? payload.detail ?? "The request could not be completed.");
  }
  return payload as T;
}

export async function analyseWorkbook(calling: File, agents?: File): Promise<Dataset> {
  const body = new FormData();
  body.append("callingWorkbook", calling);
  if (agents) body.append("agentsWorkbook", agents);
  return request<Dataset>("/api/workbooks/analyse", { method: "POST", body });
}

export const analyseSample = () =>
  request<Dataset>("/api/workbooks/sample", { method: "POST" });

export const getLatestDataset = () =>
  request<{ dataset: Dataset | null }>("/api/datasets/latest");

export async function retrieveRecording(datasetId: string, callId: string) {
  return request<{ status: string; assetId?: string; error?: string }>(
    `/api/datasets/${datasetId}/recordings/${encodeURIComponent(callId)}/retrieve`,
    { method: "POST" },
  );
}

export async function uploadAudio(datasetId: string, callId: string, file: File) {
  const body = new FormData();
  body.append("audio", file);
  return request<{ status: string; assetId: string }>(
    `/api/datasets/${datasetId}/recordings/${encodeURIComponent(callId)}/audio`,
    { method: "POST", body },
  );
}

export async function startProcessing(
  datasetId: string,
  callId: string,
  options: Record<string, string | boolean>,
): Promise<Job> {
  return request<Job>(`/api/datasets/${datasetId}/recordings/${encodeURIComponent(callId)}/process`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
}

export const getTranscript = (datasetId: string, callId: string) =>
  request<{ transcript: Transcript | null }>(
    `/api/datasets/${datasetId}/recordings/${encodeURIComponent(callId)}/transcript`,
  );

export const getJob = (jobId: string) => request<Job>(`/api/jobs/${jobId}`);
export const getOverall = (datasetId: string) => request<Overall>(`/api/datasets/${datasetId}/overall`);
export const getAnalyses = (datasetId: string) => request<Analysis[]>(`/api/datasets/${datasetId}/analyses`);

export function recordingAudioUrl(datasetId: string, callId: string) {
  return `${API_URL}/api/datasets/${datasetId}/recordings/${encodeURIComponent(callId)}/audio`;
}

export function exportUrl(datasetId: string, format: "csv" | "xlsx") {
  return `${API_URL}/api/datasets/${datasetId}/export?format=${format}`;
}

export function overallExportUrl(datasetId: string, format: "xlsx" | "pdf") {
  return `${API_URL}/api/datasets/${datasetId}/overall/export?format=${format}`;
}
