"use client";

import {
  AutoAwesomeOutlined,
  GraphicEq,
  KeyOutlined,
  PlayArrow,
  ShieldOutlined,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Collapse,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import type { Analysis, Job, Recording, Transcript } from "@/lib/types";
import { PanelCard } from "./PanelCard";

type ProcessingOptions = {
  transcriptionProvider: string;
  transcriptionModel: string;
  analysisProvider: string;
  analysisModel: string;
  language: string;
  force: boolean;
};

type Props = {
  recording?: Recording;
  transcript?: Transcript;
  analysis?: Analysis;
  job?: Job;
  retrievalState: "idle" | "loading" | "ready" | "failed";
  retrievalError?: string;
  onTranscribe: (options: ProcessingOptions) => void;
  onGenerate: (options: ProcessingOptions) => void;
};

export function ControlPanel({
  recording,
  transcript,
  analysis,
  job,
  retrievalState,
  retrievalError,
  onTranscribe,
  onGenerate,
}: Props) {
  const [transcriptionProvider, setTranscriptionProvider] = useState("gemini");
  const [analysisProvider, setAnalysisProvider] = useState("gemini");
  const [language, setLanguage] = useState("Auto-detect");
  const [settings, setSettings] = useState(false);
  const busy = job?.status === "queued" || job?.status === "running";
  const audioReady = retrievalState === "ready";
  const options = (): ProcessingOptions => ({
    transcriptionProvider,
    transcriptionModel: transcriptionProvider === "gemini" ? "gemini-3.5-transcribe" : transcriptionProvider === "openai" ? "gpt-4o-transcribe" : "small",
    analysisProvider,
    analysisModel: analysisProvider === "gemini" ? "gemini-3.8-flash" : analysisProvider === "openai" ? "gpt-4.1-mini" : "deterministic-keyword-review",
    language,
    force: false,
  });

  return (
    <Stack spacing={1.35}>
      <PanelCard title="Transcription" icon={<GraphicEq sx={{ fontSize: 20 }} />}>
        <Select fullWidth size="small" value={transcriptionProvider} onChange={(event) => setTranscriptionProvider(event.target.value)}>
          <MenuItem value="gemini">Gemini 3.5 Transcribe</MenuItem>
          <MenuItem value="openai">OpenAI GPT-4o Transcribe</MenuItem>
          <MenuItem value="local">Local faster-whisper</MenuItem>
        </Select>
        <Select fullWidth size="small" value={language} onChange={(event) => setLanguage(event.target.value)} sx={{ mt: 1.2 }}>
          <MenuItem value="Auto-detect">Auto-detect</MenuItem>
          <MenuItem value="en">English</MenuItem>
          <MenuItem value="hi">Hindi</MenuItem>
          <MenuItem value="mr">Marathi</MenuItem>
        </Select>
        <Typography sx={{ fontSize: ".66rem", color: "text.secondary", mt: 1.25 }}>
          {retrievalState === "loading" && "Retrieving the focused recording URL…"}
          {retrievalState === "ready" && "Audio ready. Run transcription when ready."}
          {retrievalState === "idle" && (recording ? "The focused recording is waiting for audio." : "Select a recording from the library.")}
          {retrievalState === "failed" && "Automatic retrieval failed for this recording URL."}
        </Typography>
        {retrievalState === "failed" && (
          <Alert severity="error" sx={{ mt: 1, py: .2, fontSize: ".68rem" }}>{retrievalError}</Alert>
        )}
        <Button
          fullWidth
          variant="contained"
          startIcon={<PlayArrow />}
          disabled={!recording || !audioReady || busy}
          onClick={() => onTranscribe({ ...options(), force: Boolean(transcript) })}
          sx={{ mt: 1.25 }}
        >
          {busy && job?.phase === "transcribing" ? `Transcribing · ${job.progress}%` : transcript ? "Re-run transcription" : "Run transcription"}
        </Button>
        {transcript && <Alert severity="success" sx={{ mt: 1.25, py: .35, fontSize: ".7rem" }}>Transcript ready. Review it before generating insights.</Alert>}
      </PanelCard>

      <PanelCard title="Insight generation" icon={<AutoAwesomeOutlined sx={{ fontSize: 20 }} />}>
        <Select fullWidth size="small" value={analysisProvider} onChange={(event) => setAnalysisProvider(event.target.value)}>
          <MenuItem value="gemini">Gemini 3.8 Flash</MenuItem>
          <MenuItem value="openai">OpenAI GPT-4.1 Mini</MenuItem>
          <MenuItem value="keyword">Evidence keyword review</MenuItem>
        </Select>
        <Button
          fullWidth
          variant="contained"
          startIcon={<AutoAwesomeOutlined />}
          disabled={!recording || !transcript || busy}
          onClick={() => onGenerate({ ...options(), force: Boolean(analysis) })}
          sx={{ mt: 1.2 }}
        >
          {busy && job?.phase === "analysing" ? `Generating insights · ${job.progress}%` : analysis ? "Re-generate insights" : "Generate insights"}
        </Button>
        <Typography sx={{ fontSize: ".66rem", color: "text.secondary", mt: 1.1 }}>
          {analysis ? "Evidence-grounded analysis is saved." : transcript ? "Click Generate insights after reviewing the transcript." : "Available after a successful transcription."}
        </Typography>
      </PanelCard>

      <PanelCard compact>
        <Button fullWidth color="inherit" startIcon={<KeyOutlined />} onClick={() => setSettings((value) => !value)} sx={{ justifyContent: "flex-start" }}>
          Provider settings
        </Button>
        <Collapse in={settings}>
          <Box pt={1}>
            <TextField fullWidth size="small" type="password" label="Session API key" helperText="Keys are sent only to the server and are never stored in the browser." />
          </Box>
        </Collapse>
      </PanelCard>

      <Alert icon={<ShieldOutlined />} severity="info" sx={{ bgcolor: "#f3f0fe", color: "#3a20b8", border: "1px solid #ddd3fb", borderRadius: "12px", "& .MuiAlert-icon": { color: "#6c4fe0" }, alignItems: "flex-start", fontSize: ".73rem" }}>
        Missing audio, silence, or call outcomes never count as evidence that an agent has no concerns.
      </Alert>
    </Stack>
  );
}
