"use client";

import {
  DescriptionOutlined,
  ExpandMore,
  HeadphonesOutlined,
  HelpOutline,
  LibraryMusicOutlined,
  ListAltOutlined,
  Search,
  TableChartOutlined,
} from "@mui/icons-material";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  ButtonGroup,
  Chip,
  CircularProgress,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { recordingAudioUrl } from "@/lib/api";
import type { Dataset, Recording } from "@/lib/types";
import { FileDrop } from "./FileDrop";
import { PanelCard } from "./PanelCard";

export type ProcessingLog = {
  id: string;
  time: string;
  level: "info" | "success" | "error";
  message: string;
};

type RetrievalState = "idle" | "loading" | "ready" | "failed";

type Props = {
  callingFile?: File;
  agentsFile?: File;
  dataset?: Dataset;
  selectedCallId?: string;
  loading: boolean;
  mode: "upload" | "sample";
  retrievalState: RetrievalState;
  retrievalError?: string;
  logs: ProcessingLog[];
  onMode: (mode: "upload" | "sample") => void;
  onCallingFile: (file?: File) => void;
  onAgentsFile: (file?: File) => void;
  onAnalyse: () => void;
  onSelect: (callId: string) => void;
};

const sectionSx = {
  border: "1px solid #e4e1f4",
  borderRadius: "12px !important",
  bgcolor: "#fdfcff",
  overflow: "hidden",
  "&:before": { display: "none" },
} as const;
const summarySx = { minHeight: 44, px: 1.2, "& .MuiAccordionSummary-content": { my: .75, minWidth: 0 } } as const;
// Sr. No | Caller No | Duration | Call ID | Call status
const GRID_COLUMNS = "24px 72px 50px 110px minmax(66px, 1fr)";
const GRID_MIN_WIDTH = 322;

export function RecordingLibrary(props: Props) {
  const [query, setQuery] = useState("");
  const [playbackFailed, setPlaybackFailed] = useState(false);
  // The workbook setup is only needed before a dataset is loaded, so it folds
  // into a one-line summary afterwards (and can still be reopened).
  const [setupOpen, setSetupOpen] = useState(!props.dataset);
  const datasetId = props.dataset?.id;
  useEffect(() => setSetupOpen(!datasetId), [datasetId]);
  useEffect(() => setPlaybackFailed(false), [props.selectedCallId]);

  const recordings = props.dataset?.recordings ?? [];
  // Sr. No is the call's position in the full list, so it stays the same while searching.
  const rows = useMemo(() => {
    const numbered = recordings.map((row, index) => ({ row, srNo: index + 1 }));
    const needle = query.trim().toLowerCase();
    if (!needle) return numbered;
    return numbered.filter(({ row }) =>
      [row.agent, row.callId, row.callerNo ?? "", row.status, row.process].some((value) => value.toLowerCase().includes(needle)),
    );
  }, [recordings, query]);
  const selected = recordings.find((row) => row.callId === props.selectedCallId);
  const audioSrc = props.dataset && selected ? recordingAudioUrl(props.dataset.id, selected.callId) : undefined;

  return (
    <PanelCard
      title="Recording library"
      subtitle="Calling-data workbook and call recordings"
      icon={<LibraryMusicOutlined sx={{ fontSize: 20 }} />}
    >
      <Accordion expanded={setupOpen} onChange={(_, open) => setSetupOpen(open)} disableGutters elevation={0} sx={sectionSx}>
        <AccordionSummary expandIcon={<ExpandMore />} sx={summarySx}>
          <Stack direction="row" spacing={.9} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 28, height: 28, flexShrink: 0, borderRadius: "8px", display: "grid", placeItems: "center", bgcolor: "#e7f5ec", color: "#1d7a45" }}>
              <TableChartOutlined sx={{ fontSize: 16 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: ".72rem", fontWeight: 750, color: "#17163f" }}>
                {props.dataset ? props.dataset.name : "Calling-data workbook"}
              </Typography>
              <Typography noWrap sx={{ fontSize: ".6rem", color: "text.secondary" }}>
                {props.dataset
                  ? `${props.dataset.sheetName} · ${recordings.length} answered call${recordings.length === 1 ? "" : "s"} with recordings`
                  : "Upload a workbook or use the sample"}
              </Typography>
            </Box>
          </Stack>
        </AccordionSummary>
        <AccordionDetails sx={{ pt: .2, px: 1.2, pb: 1.2 }}>
          <ButtonGroup fullWidth size="small" sx={{ mb: 1.1, borderRadius: "10px", overflow: "hidden", "& .MuiButton-root": { whiteSpace: "nowrap", fontSize: ".68rem", px: .8, borderColor: "#dcd8f3" } }}>
            <Button variant={props.mode === "upload" ? "contained" : "outlined"} onClick={() => props.onMode("upload")}>Upload Excel / CSV</Button>
            <Button variant={props.mode === "sample" ? "contained" : "outlined"} onClick={() => props.onMode("sample")}>Use sample</Button>
          </ButtonGroup>

          <FieldLabel label="Calling-data workbook" />
          {props.mode === "upload" ? (
            <FileDrop accept=".xlsx,.xlsm,.csv" file={props.callingFile} onChange={props.onCallingFile} ariaLabel="Upload calling-data workbook" />
          ) : (
            <Stack direction="row" alignItems="center" spacing={1} sx={{ minHeight: 50, bgcolor: "#f6f4fe", border: "1px solid #e4e1f4", borderRadius: "11px", px: 1.4 }}>
              <DescriptionOutlined sx={{ color: "primary.main" }} />
              <Box>
                <Typography sx={{ fontSize: ".72rem" }}>Neha_Ma&apos;am Calling Data.xlsx</Typography>
                <Typography variant="caption" color="text.secondary">Project sample workbook</Typography>
              </Box>
            </Stack>
          )}

          {(props.callingFile || props.mode === "sample" || props.dataset) && (
            <Box mt={1.1}>
              <FieldLabel label="Agents Data Sheet (optional)" />
              <FileDrop accept=".xlsx,.xlsm,.csv" file={props.agentsFile} onChange={props.onAgentsFile} ariaLabel="Upload Agents Data Sheet" />
            </Box>
          )}

          <Button
            fullWidth
            variant="contained"
            startIcon={<TableChartOutlined />}
            onClick={props.onAnalyse}
            disabled={props.loading || (props.mode === "upload" && !props.callingFile)}
            sx={{ mt: 1.2, borderRadius: "10px", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 12px rgba(92,64,210,.25)", "&.Mui-disabled": { background: "#e9e6f5" } }}
          >
            {props.loading ? "Analysing workbook…" : props.dataset ? "Re-analyse workbook" : "Analyse workbook"}
          </Button>
        </AccordionDetails>
      </Accordion>

      {props.dataset && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" mt={1.5}>
            <Typography sx={{ fontSize: ".78rem", fontWeight: 800, color: "#17163f" }}>Call recordings</Typography>
            <Box sx={{ px: 1, py: .2, borderRadius: 99, bgcolor: "#ece7fd", color: "#3a20b8", fontSize: ".6rem", fontWeight: 750 }}>
              {query.trim() ? `${rows.length} of ${recordings.length}` : `${recordings.length} calls`}
            </Box>
          </Stack>
          <TextField
            fullWidth
            size="small"
            placeholder="Search agent, call ID, caller no or status"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            sx={{ mt: .8, "& .MuiOutlinedInput-root": { borderRadius: "10px" } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><Search sx={{ fontSize: 17, color: "#8a91a3" }} /></InputAdornment> }}
          />
          <Box sx={{ mt: .9, border: "1px solid #e4e1f4", borderRadius: "12px", overflow: "auto", maxHeight: 210, bgcolor: "#fff" }}>
            <Box sx={{ display: "grid", gridTemplateColumns: GRID_COLUMNS, minWidth: GRID_MIN_WIDTH, bgcolor: "#f3f0fe", borderBottom: "1px solid #e4e1f4", position: "sticky", top: 0, zIndex: 1 }}>
              <Cell header center title="Sr. No">Sr.</Cell>
              <Cell header>Caller No</Cell>
              <Cell header center title="Call duration">Duration</Cell>
              <Cell header>Call ID</Cell>
              <Cell header title="Call status">Status</Cell>
            </Box>
            {rows.map(({ row, srNo }) => (
              <Box
                key={row.callId}
                onClick={() => props.onSelect(row.callId)}
                sx={{
                  display: "grid",
                  gridTemplateColumns: GRID_COLUMNS,
                  minWidth: GRID_MIN_WIDTH,
                  cursor: "pointer",
                  bgcolor: row.callId === props.selectedCallId ? "#f1edff" : "#fff",
                  boxShadow: row.callId === props.selectedCallId ? "inset 3px 0 0 #6c4fe0" : "none",
                  borderTop: "1px solid #f0eef8",
                  "&:hover": { bgcolor: row.callId === props.selectedCallId ? "#ece7fd" : "#faf9ff" },
                }}
              >
                <Cell center muted>{srNo}</Cell>
                <Cell strong={row.callId === props.selectedCallId} title={row.agent ? `${row.callerNo || row.callerMasked || "—"} · ${row.agent}` : undefined}>{row.callerNo || row.callerMasked || "—"}</Cell>
                <Cell center>{formatDuration(row.durationSeconds)}</Cell>
                <Cell>{row.callId}</Cell>
                <StatusCell status={row.status || "Answered"} />
              </Box>
            ))}
            {rows.length === 0 && (
              <Typography sx={{ fontSize: ".62rem", color: "text.secondary", px: 1, py: 1.2 }}>No calls match this search.</Typography>
            )}
          </Box>
          <Typography sx={{ fontSize: ".58rem", color: "text.secondary", mt: .55 }}>
            Only answered calls with a usable recording URL are listed. Click a call to focus it.
          </Typography>

          <Box sx={{ mt: 1.4, border: "1px solid #ddd3fb", background: "linear-gradient(180deg, #fbfaff 0%, #f3f0fe 100%)", borderRadius: "14px", p: 1.2, boxShadow: "0 6px 16px rgba(76, 58, 170, .07)" }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
              <Stack direction="row" spacing={.8} alignItems="center" sx={{ minWidth: 0 }}>
                <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: "50%", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 3px 8px rgba(92,64,210,.28)" }}>
                  <HeadphonesOutlined sx={{ fontSize: 16 }} />
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography noWrap sx={{ fontSize: ".72rem", fontWeight: 800, color: "#17163f" }}>
                    {selected ? recordingLabel(selected) : "Listen to recording"}
                  </Typography>
                  <Typography noWrap sx={{ fontSize: ".6rem", color: "text.secondary" }}>
                    {selected ? `${selected.callId} · ${formatDuration(selected.durationSeconds)}` : "Select a call above to play it here"}
                  </Typography>
                </Box>
              </Stack>
              {selected && <RetrievalChip state={props.retrievalState} />}
            </Stack>
            {selected && props.retrievalState === "ready" && (
              <audio
                key={audioSrc}
                controls
                preload="metadata"
                src={audioSrc}
                onError={() => setPlaybackFailed(true)}
                onLoadedMetadata={() => setPlaybackFailed(false)}
                style={{ width: "100%", height: 36, display: "block", marginTop: 10, borderRadius: 99 }}
              >
                Your browser does not support audio playback.
              </audio>
            )}
            {selected && props.retrievalState === "failed" && (
              <Alert severity="error" sx={{ mt: .9, py: .2, fontSize: ".66rem" }}>
                {props.retrievalError || "The recording could not be retrieved, so it cannot be played."}
              </Alert>
            )}
            {selected && playbackFailed && props.retrievalState === "ready" && (
              <Alert severity="error" sx={{ mt: .9, py: .2, fontSize: ".66rem" }}>This recording could not be played. Try selecting it again.</Alert>
            )}
          </Box>

          <Accordion disableGutters elevation={0} sx={{ ...sectionSx, mt: 1.2 }}>
            <AccordionSummary expandIcon={<ExpandMore />} sx={{ ...summarySx, minHeight: 38, "& .MuiAccordionSummary-content": { my: .55 } }}>
              <Stack direction="row" spacing={.8} alignItems="center">
                <ListAltOutlined sx={{ fontSize: 16, color: "#6c4fe0" }} />
                <Typography sx={{ fontSize: ".7rem", fontWeight: 700, color: "#17163f" }}>Processing status log</Typography>
                {props.logs.length > 0 && <Box sx={{ px: .8, borderRadius: 99, bgcolor: "#ece7fd", color: "#3a20b8", fontSize: ".58rem", fontWeight: 750 }}>{props.logs.length}</Box>}
              </Stack>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0, px: 1.2, maxHeight: 180, overflow: "auto" }}>
              {props.logs.length === 0 ? (
                <Typography variant="caption" color="text.secondary">No processing events yet.</Typography>
              ) : props.logs.map((item) => (
                <Stack key={item.id} direction="row" spacing={.8} alignItems="flex-start" sx={{ py: .6, borderTop: "1px solid #f0eef8" }}>
                  <Box sx={{ mt: .55, width: 7, height: 7, borderRadius: "50%", flexShrink: 0, bgcolor: item.level === "error" ? "#d6453d" : item.level === "success" ? "#1f9d6e" : "#a49bd8" }} />
                  <Typography sx={{ fontSize: ".62rem", color: item.level === "error" ? "#b3261e" : "#4b5468" }}>
                    <Box component="span" sx={{ color: "#9aa0b2", fontVariantNumeric: "tabular-nums" }}>{item.time}</Box> · {item.message}
                  </Typography>
                </Stack>
              ))}
            </AccordionDetails>
          </Accordion>
        </>
      )}
    </PanelCard>
  );
}

function RetrievalChip({ state }: { state: RetrievalState }) {
  const config = {
    ready: { label: "Ready", color: "success" as const, icon: undefined },
    loading: { label: "Retrieving", color: "primary" as const, icon: <CircularProgress size={10} color="inherit" /> },
    failed: { label: "Unavailable", color: "error" as const, icon: undefined },
    idle: { label: "Waiting", color: "default" as const, icon: undefined },
  }[state];
  return (
    <Chip
      size="small"
      variant="outlined"
      color={config.color}
      icon={config.icon}
      label={config.label}
      sx={{ height: 22, flexShrink: 0, bgcolor: "#fff", borderRadius: 99, fontSize: ".6rem", fontWeight: 750, "& .MuiChip-icon": { ml: .7 } }}
    />
  );
}

function FieldLabel({ label }: { label: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" mb={.55}>
      <Typography sx={{ fontSize: ".64rem", fontWeight: 750, color: "#4b5468", textTransform: "uppercase", letterSpacing: ".04em" }}>{label}</Typography>
      <HelpOutline sx={{ fontSize: 14, color: "#a49bd8" }} />
    </Stack>
  );
}

function Cell({ children, header = false, center = false, muted = false, strong = false, title }: { children: React.ReactNode; header?: boolean; center?: boolean; muted?: boolean; strong?: boolean; title?: string }) {
  return (
    <Typography
      title={title ?? String(children)}
      noWrap
      sx={{
        fontSize: header ? ".6rem" : ".62rem",
        fontWeight: header ? 800 : strong ? 750 : 500,
        color: header ? "#4b3fa0" : muted ? "#9aa0b2" : "#262c3a",
        px: center ? .2 : .6,
        py: header ? .8 : .85,
        textAlign: center ? "center" : "left",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {children}
    </Typography>
  );
}

function StatusCell({ status }: { status: string }) {
  const ok = /answer/i.test(status);
  return (
    <Box sx={{ px: .45, display: "flex", alignItems: "center", minWidth: 0 }}>
      <Box title={status} sx={{ display: "inline-flex", alignItems: "center", gap: .45, maxWidth: "100%", px: .65, py: .1, borderRadius: 99, bgcolor: ok ? "#e7f6ef" : "#fdf0e6", color: ok ? "#1b7a55" : "#b4561c", fontSize: ".58rem", fontWeight: 750 }}>
        <Box sx={{ width: 5, height: 5, borderRadius: "50%", bgcolor: "currentColor", flexShrink: 0 }} />
        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{status}</Box>
      </Box>
    </Box>
  );
}

function recordingLabel(row: Recording) {
  return row.agent || row.callerNo || row.callerMasked || "Manual review";
}

function formatDuration(seconds: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}
