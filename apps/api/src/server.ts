import { createHash, randomUUID } from "node:crypto";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import multer from "multer";
import { z } from "zod";
import { processorBinary, processorDownload, processorJson } from "./processor.js";
import { buildOverall } from "./overall.js";
import { getDataset, getJob, getLatestDataset, getTranscript, listAnalyses, publicDataset, saveAnalysis, saveDataset, saveJob, saveTranscript, updateRecording } from "./store.js";
import type { Analysis, Dataset, Job, Recording } from "./types.js";

const PORT = Number(process.env.PORT ?? 4000);
const MAX_WORKBOOK_BYTES = Number(process.env.MAX_WORKBOOK_BYTES ?? 100 * 1024 * 1024);
const MAX_AUDIO_BYTES = Number(process.env.MAX_AUDIO_BYTES ?? 25_000_000);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_WORKBOOK_BYTES, files: 2 } });
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_AUDIO_BYTES, files: 1 } });
const app = express();
const activeJobs = new Map<string, string>();

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: (process.env.WEB_ORIGIN ?? "http://localhost:3000").split(","), credentials: true }));
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => res.json({ status: "ok", service: "agent-analyser-api" }));

app.get("/api/datasets/latest", asyncHandler(async (_req, res) => {
  const dataset = await getLatestDataset();
  res.json({ dataset: dataset ? publicDataset(dataset) : null });
}));

app.post("/api/workbooks/analyse", upload.fields([{ name: "callingWorkbook", maxCount: 1 }, { name: "agentsWorkbook", maxCount: 1 }]), asyncHandler(async (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const calling = files?.callingWorkbook?.[0];
  const agents = files?.agentsWorkbook?.[0];
  if (!calling) return res.status(400).json({ error: "A calling-data workbook is required." });
  const form = new FormData();
  form.append("calling_workbook", new Blob([new Uint8Array(calling.buffer)], { type: calling.mimetype }), calling.originalname);
  if (agents) form.append("agents_workbook", new Blob([new Uint8Array(agents.buffer)], { type: agents.mimetype }), agents.originalname);
  const processed = await processorJson<ProcessorDataset>("/v1/workbooks/analyse", { method: "POST", body: form });
  const dataset = fromProcessorDataset(processed);
  await saveDataset(dataset);
  res.status(201).json(publicDataset(dataset));
}));

app.post("/api/workbooks/sample", asyncHandler(async (_req, res) => {
  const processed = await processorJson<ProcessorDataset>("/v1/workbooks/sample", { method: "POST" });
  const dataset = fromProcessorDataset(processed);
  await saveDataset(dataset);
  res.status(201).json(publicDataset(dataset));
}));

app.post("/api/datasets/:datasetId/recordings/:callId/retrieve", asyncHandler(async (req, res) => {
  const datasetId = String(req.params.datasetId ?? "");
  const callId = String(req.params.callId ?? "");
  const dataset = await getDataset(datasetId);
  const row = dataset?.recordings.find((item) => item.callId === callId);
  if (!dataset || !row) return res.status(404).json({ error: "Recording record not found." });
  if (row.assetId && row.recordingStatus === "ready") return res.json({ status: "ready", assetId: row.assetId });
  if (!row.recordingUrl) return res.status(422).json({ error: "This record has no usable recording URL. Upload audio manually." });
  try {
    await updateRecording(dataset.id, row.callId, { recordingStatus: "retrieving", recordingError: undefined });
    const result = await processorJson<{ asset_id: string }>("/v1/recordings/retrieve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call_id: row.callId, url: row.recordingUrl }),
    });
    await updateRecording(dataset.id, row.callId, { recordingStatus: "ready", assetId: result.asset_id, recordingError: undefined });
    res.json({ status: "ready", assetId: result.asset_id });
  } catch (error) {
    const message = errorMessage(error);
    await updateRecording(dataset.id, row.callId, { recordingStatus: "failed", recordingError: message });
    res.status(422).json({ error: message });
  }
}));

app.post("/api/datasets/:datasetId/recordings/:callId/audio", audioUpload.single("audio"), asyncHandler(async (req, res) => {
  const datasetId = String(req.params.datasetId ?? "");
  const callId = String(req.params.callId ?? "");
  const dataset = await getDataset(datasetId);
  const row = dataset?.recordings.find((item) => item.callId === callId);
  if (!dataset || !row) return res.status(404).json({ error: "Recording record not found." });
  if (!req.file) return res.status(400).json({ error: "Choose an audio file to upload." });
  const form = new FormData();
  form.append("call_id", row.callId);
  form.append("audio", new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype }), req.file.originalname);
  const result = await processorJson<{ asset_id: string }>("/v1/recordings/upload", { method: "POST", body: form });
  await updateRecording(dataset.id, row.callId, { recordingStatus: "ready", assetId: result.asset_id, recordingError: undefined });
  res.status(201).json({ status: "ready", assetId: result.asset_id });
}));

// Small cache so the browser's repeated range requests while seeking don't
// re-read the whole recording from the processor each time.
const audioCache = new Map<string, { bytes: Buffer; contentType: string }>();
const AUDIO_CACHE_LIMIT = 8;

async function loadAudio(assetId: string) {
  const cached = audioCache.get(assetId);
  if (cached) return cached;
  const { bytes, contentType } = await processorDownload(`/v1/recordings/${encodeURIComponent(assetId)}/audio`);
  const entry = { bytes, contentType };
  audioCache.set(assetId, entry);
  if (audioCache.size > AUDIO_CACHE_LIMIT) audioCache.delete(audioCache.keys().next().value as string);
  return entry;
}

app.get("/api/datasets/:datasetId/recordings/:callId/audio", asyncHandler(async (req, res) => {
  const datasetId = String(req.params.datasetId ?? "");
  const callId = String(req.params.callId ?? "");
  const dataset = await getDataset(datasetId);
  const row = dataset?.recordings.find((item) => item.callId === callId);
  if (!dataset || !row) return res.status(404).json({ error: "Recording record not found." });
  if (!row.assetId || row.recordingStatus !== "ready") return res.status(409).json({ error: "The recording has not been retrieved yet." });
  let audio: { bytes: Buffer; contentType: string };
  try {
    audio = await loadAudio(row.assetId);
  } catch (error) {
    return res.status(404).json({ error: errorMessage(error) });
  }
  const total = audio.bytes.length;
  res.setHeader("Content-Type", audio.contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, max-age=3600");
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : total - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : total - 1;
    start = Math.max(0, start);
    end = Math.min(end, total - 1);
    if (start > end || start >= total) {
      res.setHeader("Content-Range", `bytes */${total}`);
      return res.status(416).end();
    }
    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
    res.setHeader("Content-Length", String(end - start + 1));
    return res.end(audio.bytes.subarray(start, end + 1));
  }
  res.setHeader("Content-Length", String(total));
  res.end(audio.bytes);
}));

const processSchema = z.object({
  action: z.enum(["transcribe", "analyse"]).default("transcribe"),
  transcriptionProvider: z.enum(["gemini", "openai", "local"]),
  transcriptionModel: z.string().min(1).max(100),
  analysisProvider: z.enum(["gemini", "openai", "keyword"]),
  analysisModel: z.string().min(1).max(100),
  language: z.string().max(30).default("Auto-detect"),
  force: z.boolean().default(false),
});

app.post("/api/datasets/:datasetId/recordings/:callId/process", asyncHandler(async (req, res) => {
  const options = processSchema.parse(req.body);
  const datasetId = String(req.params.datasetId ?? "");
  const callId = String(req.params.callId ?? "");
  const dataset = await getDataset(datasetId);
  const row = dataset?.recordings.find((item) => item.callId === callId);
  if (!dataset || !row) return res.status(404).json({ error: "Recording record not found." });
  if (options.action === "transcribe" && !row.assetId) return res.status(409).json({ error: "Audio is not ready for this recording." });
  if (options.action === "analyse" && !await getTranscript(dataset.id, row.callId)) {
    return res.status(409).json({ error: "Run transcription before generating insights." });
  }
  const existingAnalysis = (await listAnalyses(dataset.id)).find((item) => item.callId === row.callId);
  if (options.action === "analyse" && existingAnalysis && !options.force) {
    const complete = completedJob(dataset.id, row.callId, existingAnalysis);
    await saveJob(complete);
    return res.json(complete);
  }
  const activeKey = `${dataset.id}:${row.callId}`;
  const activeId = activeJobs.get(activeKey);
  if (activeId) {
    const active = await getJob(activeId);
    if (active && ["queued", "running"].includes(active.status)) return res.status(202).json(active);
  }
  const now = new Date().toISOString();
  const job: Job = { id: randomUUID(), datasetId: dataset.id, callId: row.callId, status: "queued", phase: "queued", progress: 0, createdAt: now, updatedAt: now };
  activeJobs.set(activeKey, job.id);
  await saveJob(job);
  void runProcessing(job, dataset, row, options).finally(() => activeJobs.delete(activeKey));
  res.status(202).json(job);
}));

app.get("/api/jobs/:jobId", asyncHandler(async (req, res) => {
  const job = await getJob(String(req.params.jobId ?? ""));
  if (!job) return res.status(404).json({ error: "Job not found." });
  res.json(job);
}));

app.get("/api/datasets/:datasetId/recordings/:callId/transcript", asyncHandler(async (req, res) => {
  const datasetId = String(req.params.datasetId ?? "");
  const callId = String(req.params.callId ?? "");
  const dataset = await getDataset(datasetId);
  if (!dataset) return res.status(404).json({ error: "Dataset not found." });
  let transcript = await getTranscript(datasetId, callId);
  if (!transcript) {
    const saved = await hydrateSavedAnalyses(dataset);
    transcript = saved.find((item) => item.callId === callId)?.transcript;
  }
  res.json({ transcript: transcript ?? null });
}));

app.get("/api/datasets/:datasetId/analyses", asyncHandler(async (req, res) => {
  const datasetId = String(req.params.datasetId ?? "");
  const dataset = await getDataset(datasetId);
  if (!dataset) return res.status(404).json({ error: "Dataset not found." });
  res.json(await hydrateSavedAnalyses(dataset));
}));

app.get("/api/datasets/:datasetId/overall", asyncHandler(async (req, res) => {
  const dataset = await getDataset(String(req.params.datasetId ?? ""));
  if (!dataset) return res.status(404).json({ error: "Dataset not found." });
  try {
    const query = new URLSearchParams({ dataset_name: dataset.name, sheet_name: dataset.sheetName });
    const saved = await processorJson<{
      secondary_categories?: Array<{ category: string; count: number; percentage: number }>;
      agents_with_secondary?: number;
      analysed_agents: number;
      classified_agents: number;
      inconclusive_agents: number;
      identity_review_records: number;
      review_records: Array<{
        call_id: string; agent: string; caller_no: string; category: string;
        confidence_score: number; summary: string;
      }>;
      categories: Array<{
        category: string;
        count: number;
        percentage: number;
        agents: Array<{
          call_id: string; agent: string; agent_id: string; caller_no: string; identity_status: string;
          confidence_score: number; summary: string;
        }>;
      }>;
    }>(`/v1/insights/overall?${query}`);
    const recordingByCallId = new Map(dataset.recordings.map((recording) => [recording.callId, recording]));
    const displayName = (callId: string, agent: string, callerNo: string) => {
      const recording = recordingByCallId.get(callId);
      return agent || recording?.agent || callerNo || recording?.callerNo || recording?.callerMasked || "Manual identity review";
    };
    return res.json({
      secondaryCategories: (saved.secondary_categories ?? []).map(({ category, count, percentage }) => ({ category, count, percentage })),
      agentsWithSecondary: saved.agents_with_secondary ?? 0,
      analysedAgents: saved.analysed_agents,
      classifiedAgents: saved.classified_agents,
      inconclusiveAgents: saved.inconclusive_agents,
      identityReviewRecords: saved.identity_review_records,
      reviewRecords: saved.review_records.map((record) => ({
        callId: record.call_id,
        agent: displayName(record.call_id, record.agent, record.caller_no),
        callerNo: record.caller_no || recordingByCallId.get(record.call_id)?.callerNo || recordingByCallId.get(record.call_id)?.callerMasked || "",
        category: record.category,
        confidenceScore: record.confidence_score,
        summary: record.summary,
      })),
      categories: saved.categories.map((category) => ({
        category: category.category,
        count: category.count,
        percentage: category.percentage,
        agents: category.agents.map((agent) => ({
          callId: agent.call_id,
          agent: displayName(agent.call_id, agent.agent, agent.caller_no),
          agentId: agent.agent_id,
          callerNo: agent.caller_no || recordingByCallId.get(agent.call_id)?.callerNo || recordingByCallId.get(agent.call_id)?.callerMasked || "",
          identityStatus: agent.identity_status,
          confidenceScore: agent.confidence_score,
          summary: agent.summary,
        })),
      })),
    });
  } catch (error) {
    console.warn("Persistent Overall Insights unavailable; using the active session.", errorMessage(error));
    return res.json(buildOverall(await hydrateSavedAnalyses(dataset)));
  }
}));

app.get("/api/datasets/:datasetId/export", asyncHandler(async (req, res) => {
  const dataset = await getDataset(String(req.params.datasetId ?? ""));
  if (!dataset) return res.status(404).json({ error: "Dataset not found." });
  const values = await hydrateSavedAnalyses(dataset);
  const format = req.query.format === "xlsx" ? "xlsx" : "csv";
  if (format === "csv") {
    const header = ["Call ID", "Agent", "Agent ID", "Process", "Identity status", "Departure intent", "Primary category", "Confidence %", "Evidence status", "Summary"];
    const rows = values.map((item) => {
      const primary = item.insight.primary_reason;
      return [item.callId, item.metadata.agent || item.metadata.callerNo || item.metadata.callerMasked, item.metadata.agentId, item.metadata.process, item.metadata.identityStatus, item.insight.departure_intent, primary?.category ?? "Inconclusive", primary?.confidence_score ?? "", item.insight.evidence_status, item.insight.summary];
    });
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName(dataset.name)}_analysis.csv"`);
    return res.send(`\uFEFF${csv}`);
  }
  const result = await processorBinary("/v1/export/xlsx", { dataset_name: dataset.name, analyses: values });
  res.setHeader("Content-Type", result.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${safeName(dataset.name)}_analysis.xlsx"`);
  res.send(result.bytes);
}));

app.get("/api/datasets/:datasetId/overall/export", asyncHandler(async (req, res) => {
  const dataset = await getDataset(String(req.params.datasetId ?? ""));
  if (!dataset) return res.status(404).json({ error: "Dataset not found." });
  const format = req.query.format === "pdf" ? "pdf" : "xlsx";
  const query = new URLSearchParams({
    dataset_name: dataset.name,
    sheet_name: dataset.sheetName,
    format,
  });
  const result = await processorDownload(`/v1/insights/overall/export?${query}`);
  res.setHeader("Content-Type", result.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${safeName(dataset.name)}_overall_insights.${format}"`);
  res.send(result.bytes);
}));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues.map((issue) => issue.message).join("; ") });
  if (error instanceof multer.MulterError) return res.status(413).json({ error: error.message });
  console.error(error);
  res.status(500).json({ error: errorMessage(error) });
});

app.listen(PORT, () => console.log(`Vibe API listening on http://localhost:${PORT}`));

async function runProcessing(job: Job, dataset: Dataset, row: Recording, options: z.infer<typeof processSchema>) {
  try {
    if (options.action === "transcribe") {
      let transcript = options.force ? undefined : await getTranscript(dataset.id, row.callId);
      if (!transcript) {
        Object.assign(job, { status: "running", phase: "transcribing", progress: 15, updatedAt: new Date().toISOString() });
        await saveJob(job);
        transcript = await processorJson<Record<string, unknown> & { text: string }>("/v1/transcriptions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ asset_id: row.assetId, call_id: row.callId, provider: options.transcriptionProvider, model: options.transcriptionModel, language: options.language }),
        });
        await saveTranscript(dataset.id, row.callId, transcript);
      }
      Object.assign(job, { status: "completed", phase: "completed", progress: 100, updatedAt: new Date().toISOString() });
      await saveJob(job);
      return;
    }

    const transcript = await getTranscript(dataset.id, row.callId);
    if (!transcript) throw new Error("Run transcription before generating insights.");
    Object.assign(job, { status: "running", phase: "analysing", progress: 65, updatedAt: new Date().toISOString() });
    await saveJob(job);
    const insight = await processorJson<Analysis["insight"]>("/v1/insights", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transcript: transcript.text,
        context: row,
        provider: options.analysisProvider,
        model: options.analysisModel,
        dataset_name: dataset.name,
        sheet_name: dataset.sheetName,
        recording_reference: row.assetId,
      }),
    });
    const analysis: Analysis = { callId: row.callId, metadata: row, transcript, insight };
    await saveAnalysis(dataset.id, analysis);
    Object.assign(job, { status: "completed", phase: "completed", progress: 100, result: analysis, updatedAt: new Date().toISOString() });
    await saveJob(job);
  } catch (error) {
    Object.assign(job, { status: "failed", phase: "failed", error: errorMessage(error), updatedAt: new Date().toISOString() });
    await saveJob(job);
  }
}

type ProcessorDataset = {
  name: string;
  sheet_name: string;
  metrics: Record<string, number>;
  warnings: string[];
  recordings: Array<{
    call_id: string; original_call_id: string; agent: string; agent_id: string; process: string;
    caller_no: string; caller_masked: string; call_date: string | null; duration_seconds: number | null; status: string; has_recording: boolean;
    identity_status: string; identity_source?: string; source_reference: string; recording_url?: string;
    overall_agent?: string | null; overall_agent_id?: string | null; tenure_days?: number | null;
    last_known_process?: string | null; team_leader?: string | null; assistant_manager?: string | null; exit_type?: string | null;
  }>;
  workforce?: Array<{
    agent: string; agent_id: string; tenure_days: number | null; last_known_process?: string | null;
    team_leader?: string | null; assistant_manager?: string | null; exit_type?: string | null; source_reference: string;
  }>;
};

function fromProcessorDataset(value: ProcessorDataset): Dataset {
  const stableId = `dataset-${createHash("sha256").update(`${value.name}\0${value.sheet_name}`).digest("hex").slice(0, 24)}`;
  return {
    id: stableId, name: value.name, sheetName: value.sheet_name, metrics: value.metrics, warnings: value.warnings,
    recordings: value.recordings.map((row) => ({
      callId: row.call_id, originalCallId: row.original_call_id, agent: row.agent, agentId: row.agent_id,
      process: row.process, callerNo: row.caller_no, callerMasked: row.caller_masked, callDate: row.call_date, durationSeconds: row.duration_seconds, status: row.status,
      hasRecording: row.has_recording, identityStatus: row.identity_status, identitySource: row.identity_source,
      sourceReference: row.source_reference, recordingUrl: row.recording_url,
      overallAgent: row.overall_agent ?? undefined, overallAgentId: row.overall_agent_id ?? undefined,
      tenureDays: row.tenure_days ?? null, lastKnownProcess: row.last_known_process ?? undefined,
      teamLeader: row.team_leader ?? undefined, assistantManager: row.assistant_manager ?? undefined, exitType: row.exit_type ?? undefined,
    })),
    workforce: (value.workforce ?? []).map((row) => ({
      agent: row.agent, agentId: row.agent_id, tenureDays: row.tenure_days ?? null,
      lastKnownProcess: row.last_known_process ?? "Not available", teamLeader: row.team_leader ?? "Unassigned",
      assistantManager: row.assistant_manager ?? "", exitType: row.exit_type ?? "Not available", sourceReference: row.source_reference,
    })),
  };
}

function completedJob(datasetId: string, callId: string, result: Analysis): Job {
  const now = new Date().toISOString();
  return { id: randomUUID(), datasetId, callId, status: "completed", phase: "completed", progress: 100, result, createdAt: now, updatedAt: now };
}

async function hydrateSavedAnalyses(dataset: Dataset): Promise<Analysis[]> {
  const existing = await listAnalyses(dataset.id);
  if (existing.length) return enrichAnalysisMetadata(dataset, existing);
  const query = new URLSearchParams({ dataset_name: dataset.name, sheet_name: dataset.sheetName });
  const saved = await processorJson<{
    analyses: Array<{
      call_id: string;
      metadata: Recording;
      transcript: Analysis["transcript"];
      insight: Analysis["insight"];
    }>;
  }>(`/v1/insights/saved?${query}`);
  for (const item of [...saved.analyses].reverse()) {
    const analysis: Analysis = {
      callId: item.call_id,
      metadata: item.metadata,
      transcript: item.transcript,
      insight: item.insight,
    };
    await saveAnalysis(dataset.id, analysis);
    if (analysis.transcript.text) await saveTranscript(dataset.id, analysis.callId, analysis.transcript);
  }
  return enrichAnalysisMetadata(dataset, await listAnalyses(dataset.id));
}

function enrichAnalysisMetadata(dataset: Dataset, analyses: Analysis[]): Analysis[] {
  const recordingByCallId = new Map(dataset.recordings.map((recording) => [recording.callId, recording]));
  return analyses.map((analysis) => {
    const current = recordingByCallId.get(analysis.callId);
    return current ? { ...analysis, metadata: { ...analysis.metadata, ...current } } : analysis;
  });
}

function asyncHandler(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => Promise.resolve(handler(req, res, next)).catch(next);
}

function errorMessage(error: unknown) { return error instanceof Error ? error.message : "Unexpected server error."; }
function safeName(value: string) { return value.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "_") || "agent_analysis"; }
function csvCell(value: unknown) { return `"${String(value ?? "").replaceAll('"', '""')}"`; }
