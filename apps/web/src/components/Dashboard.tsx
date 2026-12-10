"use client";

import { ChatBubbleOutline, Check, GraphicEq } from "@mui/icons-material";
import { Alert, Box, Chip, Fab, Snackbar, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  analyseSample,
  analyseWorkbook,
  exportUrl,
  getAnalyses,
  getJob,
  getOverall,
  getTranscript,
  overallExportUrl,
  retrieveRecording,
  startProcessing,
} from "@/lib/api";
import type { Analysis, Dataset, Job, Overall, Transcript } from "@/lib/types";
import { EXIT_CATEGORIES } from "@/lib/types";
import { ControlPanel } from "./ControlPanel";
import { RecordingLibrary, type ProcessingLog } from "./RecordingLibrary";
import { ResultsPanel } from "./ResultsPanel";

const EMPTY_OVERALL: Overall = {
  analysedAgents: 0,
  classifiedAgents: 0,
  inconclusiveAgents: 0,
  identityReviewRecords: 0,
  reviewRecords: [],
  categories: EXIT_CATEGORIES.map((category) => ({ category, count: 0, percentage: 0 })),
};

type Retrieval = { state: "idle" | "loading" | "ready" | "failed"; error?: string };
type ProcessAction = "transcribe" | "analyse";
type ProcessingOptions = Parameters<typeof startProcessing>[2];

export function Dashboard() {
  const [mode, setMode] = useState<"upload" | "sample">("upload");
  const [callingFile, setCallingFile] = useState<File>();
  const [agentsFile, setAgentsFile] = useState<File>();
  const [dataset, setDataset] = useState<Dataset>();
  const [selectedCallId, setSelectedCallId] = useState<string>();
  const [analyses, setAnalyses] = useState<Analysis[]>([]);
  const [transcripts, setTranscripts] = useState<Record<string, Transcript>>({});
  const [overall, setOverall] = useState<Overall>(EMPTY_OVERALL);
  const [retrievals, setRetrievals] = useState<Record<string, Retrieval>>({});
  const [job, setJob] = useState<Job>();
  const [activeTab, setActiveTab] = useState(0);
  const [logs, setLogs] = useState<ProcessingLog[]>([]);
  const [loadingWorkbook, setLoadingWorkbook] = useState(false);
  const [message, setMessage] = useState<{ severity: "error" | "success" | "info"; text: string }>();
  const datasetRef = useRef<Dataset | undefined>(undefined);
  const retrievalStarted = useRef(new Set<string>());

  const addLog = useCallback((level: ProcessingLog["level"], text: string) => {
    const item: ProcessingLog = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      level,
      message: text,
    };
    setLogs((current) => [...current.slice(-49), item]);
  }, []);

  const selectedRecording = useMemo(
    () => dataset?.recordings.find((row) => row.callId === selectedCallId),
    [dataset, selectedCallId],
  );
  const selectedAnalysis = useMemo(
    () => analyses.find((item) => item.callId === selectedCallId),
    [analyses, selectedCallId],
  );
  const selectedTranscript = selectedCallId ? transcripts[selectedCallId] ?? selectedAnalysis?.transcript : undefined;
  const retrieval = selectedCallId ? retrievals[selectedCallId] ?? { state: "idle" as const } : { state: "idle" as const };

  const refresh = useCallback(async (datasetId?: string) => {
    const id = datasetId ?? datasetRef.current?.id;
    if (!id) return;
    const [nextAnalyses, nextOverall] = await Promise.all([getAnalyses(id), getOverall(id)]);
    setAnalyses(nextAnalyses);
    setOverall(nextOverall);
  }, []);

  const analyse = async () => {
    setLoadingWorkbook(true);
    setMessage(undefined);
    try {
      const result = mode === "sample"
        ? await analyseSample()
        : await analyseWorkbook(callingFile as File, agentsFile);
      const firstCall = result.recordings[0]?.callId;
      setDataset(result);
      datasetRef.current = result;
      setSelectedCallId(firstCall);
      setRetrievals({});
      retrievalStarted.current.clear();
      setAnalyses([]);
      setTranscripts({});
      setOverall(EMPTY_OVERALL);
      setJob(undefined);
      setActiveTab(0);
      setLogs([{
        id: `${Date.now()}-workbook`,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        level: "success",
        message: `Workbook analysed: ${result.recordings.length} answered call(s) with recording links.`,
      }]);
      setMessage({
        severity: result.recordings.length ? "success" : "info",
        text: result.recordings.length
          ? `Recording library created with ${result.recordings.length} answered call(s).`
          : "No answered calls with recording links were found.",
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : "Workbook analysis failed.";
      addLog("error", text);
      setMessage({ severity: "error", text });
    } finally {
      setLoadingWorkbook(false);
    }
  };

  const selectRecording = useCallback((callId: string) => {
    setSelectedCallId(callId);
    setActiveTab(0);
    setJob(undefined);
    addLog("info", `Focused recording selected: ${callId}.`);
  }, [addLog]);

  useEffect(() => {
    if (!dataset || !selectedCallId || transcripts[selectedCallId]) return;
    let active = true;
    getTranscript(dataset.id, selectedCallId)
      .then(({ transcript }) => {
        if (active && transcript) setTranscripts((current) => ({ ...current, [selectedCallId]: transcript }));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [dataset, selectedCallId, transcripts]);

  useEffect(() => {
    if (!dataset || !selectedCallId) return;
    const row = dataset.recordings.find((item) => item.callId === selectedCallId);
    const retrievalKey = `${dataset.id}:${selectedCallId}`;
    if (!row?.hasRecording || retrievalStarted.current.has(retrievalKey)) return;
    retrievalStarted.current.add(retrievalKey);
    setActiveTab(0);
    setRetrievals((current) => ({ ...current, [selectedCallId]: { state: "loading" } }));
    addLog("info", `Retrieving focused recording URL for ${selectedCallId}.`);
    retrieveRecording(dataset.id, selectedCallId)
      .then(() => {
        setRetrievals((current) => ({ ...current, [selectedCallId]: { state: "ready" } }));
        addLog("success", `Focused recording is ready: ${selectedCallId}.`);
      })
      .catch((error) => {
        const text = error instanceof Error ? error.message : "Recording retrieval failed.";
        setRetrievals((current) => ({ ...current, [selectedCallId]: { state: "failed", error: text } }));
        addLog("error", `Recording retrieval failed for ${selectedCallId}: ${text}`);
      });
  }, [addLog, dataset, selectedCallId]);

  const runProcess = async (action: ProcessAction, options: ProcessingOptions) => {
    if (!dataset || !selectedCallId) return;
    const datasetId = dataset.id;
    const callId = selectedCallId;
    setActiveTab(action === "transcribe" ? 0 : activeTab);
    addLog("info", `${action === "transcribe" ? "Transcription" : "Insight generation"} started for ${callId}.`);
    try {
      const created = await startProcessing(datasetId, callId, { ...options, action });
      setJob(created);
      await pollJob(created.id, action, datasetId, callId);
    } catch (error) {
      const text = error instanceof Error ? error.message : "Processing could not start.";
      addLog("error", text);
      setMessage({ severity: "error", text });
    }
  };

  const pollJob = async (jobId: string, action: ProcessAction, datasetId: string, callId: string) => {
    for (let attempt = 0; attempt < 1800; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      const next = await getJob(jobId);
      setJob(next);
      if (next.status === "completed") {
        if (action === "transcribe") {
          const result = await getTranscript(datasetId, callId);
          if (result.transcript) setTranscripts((current) => ({ ...current, [callId]: result.transcript as Transcript }));
          setActiveTab(0);
          addLog("success", `Transcription completed for ${callId}.`);
          setMessage({ severity: "success", text: "Transcription completed. Review the transcript, then generate insights." });
        } else {
          await refresh(datasetId);
          setActiveTab(1);
          addLog("success", `Insights generated for ${callId}.`);
          setMessage({ severity: "success", text: "Evidence-grounded insight generation completed." });
        }
        return;
      }
      if (next.status === "failed") {
        const text = next.error ?? "Processing failed.";
        addLog("error", `${callId}: ${text}`);
        setMessage({ severity: "error", text });
        return;
      }
    }
    const text = "Processing is still running. Refresh analytics later to retrieve the result.";
    addLog("error", `${callId}: ${text}`);
    setMessage({ severity: "error", text });
  };

  return (
    <Box sx={{ width: "100%", maxWidth: 1790, mx: "auto", px: { xs: 1.2, lg: 2.2 }, pt: 7.3, pb: 3 }}>
      <Box sx={{ border: "1px solid #e4e1f4", borderRadius: "15px", background: "linear-gradient(180deg, #fbfaff 0%, #f6f4fe 100%)", boxShadow: "0 8px 24px rgba(76, 58, 170, .07)", px: 1.5, py: 1.05, mb: 1.5 }}>
        <Stack direction={{ xs: "column", md: "row" }} alignItems={{ md: "center" }} justifyContent="space-between" spacing={1}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <GraphicEq sx={{ fontSize: 27 }} />
            <Typography variant="h4">Vibe</Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary">Transcription &amp; evidence-grounded insight generation</Typography>
          <Stack direction="row" spacing={.9}>
            <Chip icon={dataset ? <Check /> : undefined} label={dataset ? "Collection ready" : "New collection"} color="primary" variant="outlined" />
            <Chip label={`${overall.analysedAgents} analysed`} />
            <Chip label="v1.0.0" />
          </Stack>
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(315px,1fr) minmax(315px,1fr) minmax(620px,2.55fr)" }, gap: 1.45, alignItems: "start" }}>
        <RecordingLibrary
          callingFile={callingFile}
          agentsFile={agentsFile}
          dataset={dataset}
          selectedCallId={selectedCallId}
          loading={loadingWorkbook}
          mode={mode}
          retrievalState={retrieval.state}
          retrievalError={retrieval.error}
          logs={logs}
          onMode={setMode}
          onCallingFile={setCallingFile}
          onAgentsFile={setAgentsFile}
          onAnalyse={analyse}
          onSelect={selectRecording}
        />
        <ControlPanel
          recording={selectedRecording}
          transcript={selectedTranscript}
          analysis={selectedAnalysis}
          job={job}
          retrievalState={retrieval.state}
          retrievalError={retrieval.error}
          onTranscribe={(options) => runProcess("transcribe", options)}
          onGenerate={(options) => runProcess("analyse", options)}
        />
        <ResultsPanel
          analyses={analyses}
          recordings={dataset?.recordings ?? []}
          workforce={dataset?.workforce ?? []}
          recording={selectedRecording}
          transcript={selectedTranscript}
          analysis={selectedAnalysis}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          overall={overall}
          datasetId={dataset?.id}
          onRefresh={() => refresh().catch((error) => setMessage({ severity: "error", text: String(error) }))}
          onSelectRecording={(callId) => { selectRecording(callId); setActiveTab(1); }}
          exportUrl={(format) => dataset ? exportUrl(dataset.id, format) : "#"}
          overallExportUrl={(format) => dataset ? overallExportUrl(dataset.id, format) : "#"}
        />
      </Box>
      <Fab color="primary" aria-label="Open prompt assistant" sx={{ position: "fixed", left: 24, bottom: 24, width: 58, height: 58 }}>
        <ChatBubbleOutline />
      </Fab>
      <Snackbar open={Boolean(message)} autoHideDuration={6000} onClose={() => setMessage(undefined)} anchorOrigin={{ vertical: "bottom", horizontal: "center" }}>
        <Alert severity={message?.severity} variant="filled" onClose={() => setMessage(undefined)}>{message?.text}</Alert>
      </Snackbar>
    </Box>
  );
}
