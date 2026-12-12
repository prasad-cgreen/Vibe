import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import type { Analysis, Dataset, Job, Recording } from "./types.js";

// Relative data paths in .env are resolved from the folder that holds the .env
// file (the project root), not from the API workspace folder npm runs it in.
let envDir = process.cwd();
for (const candidate of [path.resolve(process.cwd(), ".env"), path.resolve(process.cwd(), "../../.env")]) {
  try {
    process.loadEnvFile?.(candidate);
    envDir = path.dirname(candidate);
    break;
  } catch {
    // Try the monorepo root when the API workspace is the current directory.
  }
}

type Transcript = Record<string, unknown> & { text: string };
type PersistedState = {
  version: 1;
  updatedAt: string;
  latestDatasetId?: string;
  datasets: Dataset[];
  jobs: Job[];
  analyses: Record<string, Analysis[]>;
  transcripts: Record<string, Transcript>;
};

const datasets = new Map<string, Dataset>();
const jobs = new Map<string, Job>();
const analyses = new Map<string, Map<string, Analysis>>();
const transcripts = new Map<string, Transcript>();
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : undefined;
const filesRoot = path.resolve(envDir, process.env.FILES_ROOT ?? "Files");
const statePath = path.resolve(envDir, process.env.LOCAL_STATE_PATH ?? path.join(filesRoot, "data", "api-state.json"));
let latestDatasetId: string | undefined;
let loadPromise: Promise<void> | undefined;
let writeQueue: Promise<void> = Promise.resolve();

function analysisMap(datasetId: string) {
  let values = analyses.get(datasetId);
  if (!values) {
    values = new Map();
    analyses.set(datasetId, values);
  }
  return values;
}

async function ensureLoaded() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const state = JSON.parse(await readFile(statePath, "utf8")) as PersistedState;
      for (const dataset of state.datasets ?? []) datasets.set(dataset.id, dataset);
      for (const job of state.jobs ?? []) jobs.set(job.id, job);
      for (const [datasetId, values] of Object.entries(state.analyses ?? {})) {
        const map = analysisMap(datasetId);
        for (const value of values) map.set(value.callId, value);
      }
      for (const [key, value] of Object.entries(state.transcripts ?? {})) transcripts.set(key, value);
      latestDatasetId = state.latestDatasetId;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(`Could not load local application state from ${statePath}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  })();
  return loadPromise;
}

function persistLocalState() {
  const state: PersistedState = {
    version: 1,
    updatedAt: new Date().toISOString(),
    latestDatasetId,
    datasets: [...datasets.values()],
    jobs: [...jobs.values()].slice(-250),
    analyses: Object.fromEntries([...analyses].map(([datasetId, values]) => [datasetId, [...values.values()]])),
    transcripts: Object.fromEntries(transcripts),
  };
  const payload = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.catch(() => undefined).then(async () => {
    await mkdir(path.dirname(statePath), { recursive: true });
    const temporary = `${statePath}.${process.pid}.tmp`;
    await writeFile(temporary, payload, "utf8");
    try {
      await rename(temporary, statePath);
    } catch (error) {
      if (!["EEXIST", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await unlink(statePath).catch((unlinkError) => {
        if ((unlinkError as NodeJS.ErrnoException).code !== "ENOENT") throw unlinkError;
      });
      await rename(temporary, statePath);
    }
  });
  return writeQueue;
}

export async function saveDataset(dataset: Dataset) {
  await ensureLoaded();
  const existing = datasets.get(dataset.id);
  if (existing) {
    const previousByCall = new Map(existing.recordings.map((row) => [row.callId, row]));
    dataset.recordings = dataset.recordings.map((row) => {
      const previous = previousByCall.get(row.callId);
      return previous ? {
        ...row,
        assetId: previous.assetId,
        recordingStatus: previous.recordingStatus,
        recordingError: previous.recordingError,
      } : row;
    });
  }
  datasets.set(dataset.id, dataset);
  latestDatasetId = dataset.id;
  await persistLocalState();
  if (!pool) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO datasets(id,name,sheet_name,metrics,warnings) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,sheet_name=EXCLUDED.sheet_name,metrics=EXCLUDED.metrics,warnings=EXCLUDED.warnings`,
      [dataset.id, dataset.name, dataset.sheetName, dataset.metrics, dataset.warnings],
    );
    for (const row of dataset.recordings) {
      await client.query(
        `INSERT INTO recordings(id,dataset_id,call_id,metadata,status,asset_id,error)
         VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6)
         ON CONFLICT(dataset_id,call_id) DO UPDATE SET metadata=EXCLUDED.metadata,status=EXCLUDED.status,asset_id=EXCLUDED.asset_id,error=EXCLUDED.error,updated_at=NOW()`,
        [dataset.id, row.callId, row, row.recordingStatus ?? "available", row.assetId ?? null, row.recordingError ?? null],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getLatestDataset(): Promise<Dataset | undefined> {
  await ensureLoaded();
  return latestDatasetId ? datasets.get(latestDatasetId) : undefined;
}

export async function getDataset(id: string): Promise<Dataset | undefined> {
  await ensureLoaded();
  const cached = datasets.get(id);
  if (cached || !pool) return cached;
  const datasetResult = await pool.query("SELECT * FROM datasets WHERE id=$1", [id]);
  if (!datasetResult.rowCount) return undefined;
  const recordingResult = await pool.query("SELECT metadata,status,asset_id,error FROM recordings WHERE dataset_id=$1 ORDER BY created_at", [id]);
  const value = datasetResult.rows[0];
  const dataset: Dataset = {
    id: value.id,
    name: value.name,
    sheetName: value.sheet_name,
    metrics: value.metrics,
    warnings: value.warnings,
    recordings: recordingResult.rows.map((row) => ({ ...row.metadata, recordingStatus: row.status, assetId: row.asset_id, recordingError: row.error })),
  };
  datasets.set(id, dataset);
  latestDatasetId = id;
  await persistLocalState();
  return dataset;
}

export async function updateRecording(datasetId: string, callId: string, patch: Partial<Recording>) {
  const dataset = await getDataset(datasetId);
  const row = dataset?.recordings.find((item) => item.callId === callId);
  if (!row) return undefined;
  Object.assign(row, patch);
  await persistLocalState();
  if (pool) {
    await pool.query(
      "UPDATE recordings SET metadata=$3,status=$4,asset_id=$5,error=$6,updated_at=NOW() WHERE dataset_id=$1 AND call_id=$2",
      [datasetId, callId, row, row.recordingStatus ?? "available", row.assetId ?? null, row.recordingError ?? null],
    );
  }
  return row;
}

export async function saveJob(job: Job) {
  await ensureLoaded();
  jobs.set(job.id, job);
  await persistLocalState();
  if (!pool) return;
  await pool.query(
    `INSERT INTO jobs(id,dataset_id,call_id,status,phase,progress,error,result,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,phase=EXCLUDED.phase,progress=EXCLUDED.progress,error=EXCLUDED.error,result=EXCLUDED.result,updated_at=EXCLUDED.updated_at`,
    [job.id, job.datasetId, job.callId, job.status, job.phase, job.progress, job.error ?? null, job.result ?? null, job.createdAt, job.updatedAt],
  );
}

export async function getJob(id: string): Promise<Job | undefined> {
  await ensureLoaded();
  const cached = jobs.get(id);
  if (cached || !pool) return cached;
  const result = await pool.query("SELECT * FROM jobs WHERE id=$1", [id]);
  if (!result.rowCount) return undefined;
  const row = result.rows[0];
  const job: Job = {
    id: row.id,
    datasetId: row.dataset_id,
    callId: row.call_id,
    status: row.status,
    phase: row.phase,
    progress: row.progress,
    error: row.error ?? undefined,
    result: row.result ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
  jobs.set(id, job);
  await persistLocalState();
  return job;
}

export async function saveAnalysis(datasetId: string, analysis: Analysis) {
  await ensureLoaded();
  analysisMap(datasetId).set(analysis.callId, analysis);
  await persistLocalState();
  if (!pool) return;
  await pool.query(
    `INSERT INTO analyses(id,dataset_id,call_id,transcript,insight,metadata)
     VALUES(gen_random_uuid(),$1,$2,$3,$4,$5)
     ON CONFLICT(dataset_id,call_id) DO UPDATE SET transcript=EXCLUDED.transcript,insight=EXCLUDED.insight,metadata=EXCLUDED.metadata,updated_at=NOW()`,
    [datasetId, analysis.callId, analysis.transcript, analysis.insight, analysis.metadata],
  );
}

export async function saveTranscript(datasetId: string, callId: string, transcript: Transcript) {
  await ensureLoaded();
  transcripts.set(`${datasetId}:${callId}`, transcript);
  await persistLocalState();
  if (!pool) return;
  await pool.query(
    `INSERT INTO transcripts(dataset_id,call_id,transcript) VALUES($1,$2,$3)
     ON CONFLICT(dataset_id,call_id) DO UPDATE SET transcript=EXCLUDED.transcript,updated_at=NOW()`,
    [datasetId, callId, transcript],
  );
}

export async function getTranscript(datasetId: string, callId: string): Promise<Transcript | undefined> {
  await ensureLoaded();
  const key = `${datasetId}:${callId}`;
  const cached = transcripts.get(key);
  if (cached || !pool) return cached;
  const result = await pool.query("SELECT transcript FROM transcripts WHERE dataset_id=$1 AND call_id=$2", [datasetId, callId]);
  const transcript = result.rows[0]?.transcript as Transcript | undefined;
  if (transcript) {
    transcripts.set(key, transcript);
    await persistLocalState();
  }
  return transcript;
}

export async function listAnalyses(datasetId: string): Promise<Analysis[]> {
  await ensureLoaded();
  const cached = analyses.get(datasetId);
  if (cached?.size || !pool) return [...(cached?.values() ?? [])].reverse();
  const result = await pool.query("SELECT call_id,transcript,insight,metadata FROM analyses WHERE dataset_id=$1 ORDER BY updated_at DESC", [datasetId]);
  const values = result.rows.map((row) => ({ callId: row.call_id, transcript: row.transcript, insight: row.insight, metadata: row.metadata })) as Analysis[];
  const map = analysisMap(datasetId);
  values.forEach((value) => map.set(value.callId, value));
  await persistLocalState();
  return values;
}

export function publicDataset(dataset: Dataset): Dataset {
  return {
    ...dataset,
    recordings: dataset.recordings.map(({ recordingUrl: _recordingUrl, assetId: _assetId, ...row }) => row),
  };
}
