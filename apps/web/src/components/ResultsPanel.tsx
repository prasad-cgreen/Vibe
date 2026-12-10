"use client";

import {
  AssessmentOutlined,
  AutoAwesomeOutlined,
  CheckRounded,
  Close,
  CodeOutlined,
  ContentCopyOutlined,
  DescriptionOutlined,
  ExpandMore,
  FileDownloadOutlined,
  GroupsOutlined,
  FormatQuote,
  InsightsOutlined,
  OpenInFull,
  PieChartOutline,
  PersonOutline,
  PictureAsPdfOutlined,
  Refresh,
  Search,
  SentimentDissatisfied,
  SentimentNeutral,
  SentimentSatisfiedAlt,
  SlideshowOutlined,
  TableChartOutlined,
  UnfoldLess,
  UnfoldMore,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Chip,
  Collapse,
  Dialog,
  Divider,
  Fade,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { useEffect, useState } from "react";
import type { Analysis, Overall, Recording, Transcript, WorkforceEmployee } from "@/lib/types";
import { CATEGORY_COLORS, EXIT_CATEGORIES } from "@/lib/types";
import { buildOverallDetails, countRecordedExits, median } from "@/lib/overallDetails";
import { downloadOverallInsightsPdf } from "@/lib/overallPdf";
import { downloadOverallInsightsPptx } from "@/lib/overallPpt";

type Props = {
  analyses: Analysis[];
  recordings: Recording[];
  workforce: WorkforceEmployee[];
  analysis?: Analysis;
  transcript?: Transcript;
  recording?: Recording;
  activeTab: number;
  onTabChange: (tab: number) => void;
  overall: Overall;
  datasetId?: string;
  onRefresh: () => void;
  onSelectRecording: (callId: string) => void;
  exportUrl: (format: "csv" | "xlsx") => string;
  overallExportUrl: (format: "xlsx" | "pdf") => string;
};

export function ResultsPanel({ analyses, recordings, workforce, analysis, transcript, recording, activeTab, onTabChange, overall, datasetId, onRefresh, onSelectRecording, exportUrl, overallExportUrl }: Props) {
  const [popupOpen, setPopupOpen] = useState(false);
  const tabLabels = ["Transcript", "Insights", "Overall Insights", "JSON"];

  // The pop-up uses the browser's real full-screen mode (like F11), so the
  // browser tabs, address bar and taskbar are hidden while it is open.
  const openPopup = () => {
    setPopupOpen(true);
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };
  const closePopup = () => {
    setPopupOpen(false);
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => undefined);
  };
  // Esc in full-screen is handled by the browser: when it leaves full-screen,
  // close the pop-up too.
  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setPopupOpen(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const tabs = (
    <Tabs value={activeTab} onChange={(_, value) => onTabChange(value)} variant="scrollable" scrollButtons={false} sx={{ flex: 1, minWidth: 0, minHeight: 45, "& .MuiTabs-indicator": { height: 3, borderRadius: "3px 3px 0 0" } }}>
      <Tab icon={<DescriptionOutlined sx={{ fontSize: 15 }} />} iconPosition="start" label="Transcript" />
      <Tab icon={<InsightsOutlined sx={{ fontSize: 15 }} />} iconPosition="start" label="Insights" />
      <Tab icon={<PieChartOutline sx={{ fontSize: 15 }} />} iconPosition="start" label="Overall Insights" />
      <Tab icon={<CodeOutlined sx={{ fontSize: 15 }} />} iconPosition="start" label="JSON" />
    </Tabs>
  );
  const content = (
    <>
      {activeTab === 0 && <TranscriptView transcript={transcript} recording={recording} />}
      {activeTab === 1 && <InsightView analysis={analysis} datasetId={datasetId} exportUrl={exportUrl} />}
      {activeTab === 2 && <OverallView analyses={analyses} recordings={recordings} workforce={workforce} overall={overall} datasetId={datasetId} onRefresh={onRefresh} onSelectRecording={onSelectRecording} exportUrl={overallExportUrl} />}
      {activeTab === 3 && <JsonView analysis={analysis} transcript={transcript} recording={recording} />}
    </>
  );
  const iconButtonSx = { flexShrink: 0, color: "#6c4fe0", border: "1px solid #e4e1f4", borderRadius: "9px", "&:hover": { bgcolor: "#f3f0ff", borderColor: "#6c4fe0" } };

  return (
    <>
      <Paper variant="outlined" sx={{ borderColor: "#e4e1f4", borderRadius: "16px", boxShadow: "0 8px 24px rgba(76, 58, 170, .06)", minHeight: 690, overflow: "hidden" }}>
        <Box sx={{ display: "flex", alignItems: "center", px: 1.15, borderBottom: "1px solid #ece9f6", bgcolor: "#fdfcff" }}>
          {tabs}
          <Tooltip title="Open full screen">
            <IconButton size="small" onClick={openPopup} aria-label="Open full screen" sx={{ ...iconButtonSx, ml: 1 }}>
              <OpenInFull sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        </Box>
        <Box sx={{ p: 1.55 }}>
          {popupOpen ? (
            <Stack alignItems="center" justifyContent="center" spacing={1.2} sx={{ minHeight: 560, color: "text.secondary" }}>
              <OpenInFull sx={{ fontSize: 30, color: "#b9addf" }} />
              <Typography sx={{ fontSize: ".85rem", fontWeight: 700, color: "#2b2350" }}>{tabLabels[activeTab]} is open in full screen</Typography>
              <Button size="small" variant="outlined" onClick={closePopup}>Close full screen</Button>
            </Stack>
          ) : content}
        </Box>
      </Paper>

      {/* Full-screen view: closes with the X button or Esc. */}
      <Dialog
        open={popupOpen}
        onClose={closePopup}
        fullScreen
        slots={{ transition: Fade }}
        aria-labelledby="results-popup-title"
        slotProps={{
          backdrop: { sx: { bgcolor: "rgba(24, 16, 64, .55)", backdropFilter: "blur(3px)" } },
          paper: { sx: { overflow: "hidden", display: "flex", flexDirection: "column" } },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, pt: 1.3, pb: 1.1, borderBottom: "1px solid #ece9f6", bgcolor: "#fdfcff", flexShrink: 0 }}>
          <Typography id="results-popup-title" sx={{ fontSize: "1rem", fontWeight: 800, color: "#1d1640", whiteSpace: "nowrap", mr: 1 }}>{tabLabels[activeTab]}</Typography>
          {tabs}
          <Tooltip title="Exit full screen (Esc)">
            <IconButton size="small" onClick={closePopup} aria-label="Exit full screen" sx={iconButtonSx}>
              <Close sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        </Box>
        <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1.55, md: 3 }, py: 2 }}>
          {content}
        </Box>
      </Dialog>
    </>
  );
}

type TranscriptLine = { speaker?: string; start?: number; end?: number; text: string };

const SEGMENT_LINE = /^\[(?:seg_\d+)\s*\|\s*([^|\]]*)\|\s*([\d.]+)\s*-\s*([\d.]+)s\]\s*(.*)$/;

function transcriptLines(transcript: Transcript): TranscriptLine[] {
  const fromSegments = (transcript.segments ?? [])
    .map((segment) => ({
      speaker: typeof segment.speaker === "string" ? segment.speaker : undefined,
      start: typeof segment.start === "number" ? segment.start : undefined,
      end: typeof segment.end === "number" ? segment.end : undefined,
      text: typeof segment.text === "string" ? segment.text.trim() : "",
    }))
    .filter((line) => line.text);
  if (fromSegments.length) return fromSegments;
  return (transcript.text || "")
    .split(/\r?\n/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => {
      const match = raw.match(SEGMENT_LINE);
      return match ? { speaker: match[1].trim(), start: Number(match[2]), end: Number(match[3]), text: match[4] } : { text: raw };
    });
}

function toParagraphs(text: string, maxChars = 420) {
  const sentences = text.split(/(?<=[.?!।])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
  const paragraphs: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > maxChars) {
      paragraphs.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) paragraphs.push(current);
  return paragraphs.length ? paragraphs : [text];
}

function clockTime(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds)) return undefined;
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlighted({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegExp(query)})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === query.toLowerCase()
          ? <Box key={index} component="mark" sx={{ bgcolor: "#ffe58a", color: "inherit", borderRadius: "3px", px: .2 }}>{part}</Box>
          : <span key={index}>{part}</span>,
      )}
    </>
  );
}

function TranscriptView({ transcript, recording }: { transcript?: Transcript; recording?: Recording }) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  if (!transcript) return <EmptyState title="No transcript selected" message="Select a recording and run transcription to view its evidence-ready transcript." />;
  const t = HEADER_THEME;
  const identity = recording?.agent || recording?.callerNo || recording?.callerMasked || "Manual identity review";
  const parsedLines = transcriptLines(transcript);
  const hasTimeline = parsedLines.some((line) => line.start != null);
  // Plain transcripts arrive as one long block; break them into readable paragraphs without changing any words.
  const lines: TranscriptLine[] = hasTimeline ? parsedLines : parsedLines.flatMap((line) => toParagraphs(line.text).map((text) => ({ text })));
  const needle = query.trim();
  const matches = needle ? lines.reduce((sum, line) => sum + (line.text.match(new RegExp(escapeRegExp(needle), "gi"))?.length ?? 0), 0) : 0;
  const words = (transcript.text || "").split(/\s+/).filter(Boolean).length;
  const duration = recording?.durationSeconds != null ? clockTime(recording.durationSeconds) : undefined;
  const engine = [transcript.provider, transcript.model].filter(Boolean).join(" · ");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((line) => line.text).join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <>
      <Box sx={{ position: "relative", overflow: "hidden", mb: 1.5, border: `1px solid ${t.line}`, borderRadius: "16px", background: `linear-gradient(180deg, ${t.surface} 0%, #f6f4fe 100%)`, boxShadow: "0 8px 24px rgba(76, 58, 170, .08)" }}>
        <Box aria-hidden sx={{ position: "absolute", top: -70, right: { xs: -160, md: 120 }, width: 360, height: 150, borderRadius: "50%", background: "radial-gradient(closest-side, rgba(150,128,240,.2), rgba(150,128,240,0))", transform: "rotate(-14deg)", pointerEvents: "none" }} />
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.2} flexWrap="wrap" sx={{ position: "relative", px: { xs: 1.4, md: 2 }, py: 1.4 }}>
          <Stack direction="row" alignItems="center" spacing={1.4} sx={{ minWidth: 0 }}>
            <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 10px rgba(92,64,210,.3)" }}>
              <DescriptionOutlined sx={{ fontSize: 19 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: { xs: "1rem", md: "1.12rem" }, fontWeight: 800, color: t.ink, letterSpacing: "-.01em" }}>Call transcript</Typography>
              <Typography sx={{ fontSize: ".66rem", color: t.muted }}>Verbatim text of the recording, used as evidence for the insight.</Typography>
            </Box>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={.7} sx={{ px: 1.3, py: .6, borderRadius: 99, bgcolor: t.primarySoft, border: "1px solid #ddd3fb", maxWidth: "100%" }}>
            <PersonOutline sx={{ fontSize: 16, color: t.primaryText }} />
            <Typography noWrap sx={{ fontSize: ".66rem", color: t.muted }}>Agent / Caller No</Typography>
            <Typography noWrap sx={{ fontSize: ".74rem", fontWeight: 800, color: t.primaryText }}>{identity}</Typography>
          </Stack>
        </Stack>
        <Box sx={{ height: "1px", bgcolor: t.line, mx: { xs: 1.4, md: 2 }, opacity: .8 }} />
        <Stack direction="row" alignItems="center" gap={.7} flexWrap="wrap" sx={{ px: { xs: 1.4, md: 2 }, py: 1.2 }}>
          {recording?.callId && <InfoPill label="Call ID" value={recording.callId} />}
          {duration && <InfoPill label="Duration" value={duration} />}
          {transcript.language && <InfoPill label="Language" value={transcript.language} />}
          <InfoPill label="Words" value={words.toLocaleString()} />
          {engine && <InfoPill label="Engine" value={engine} />}
        </Stack>
      </Box>

      <Paper variant="outlined" sx={{ overflow: "hidden", borderColor: "#e4e1f4", borderRadius: "14px", boxShadow: "0 6px 18px rgba(64, 52, 140, .05)" }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} flexWrap="wrap" sx={{ px: 1.4, py: 1, borderBottom: "1px solid #ece9f6", bgcolor: "#fdfcff" }}>
          <Stack direction="row" alignItems="baseline" spacing={.8}>
            <Typography sx={{ fontSize: ".8rem", fontWeight: 800, color: t.ink }}>Conversation</Typography>
            <Typography sx={{ fontSize: ".62rem", color: "#7d8597" }}>
              {lines.length} {hasTimeline ? "segment" : "paragraph"}{lines.length === 1 ? "" : "s"}{needle ? ` · ${matches} match${matches === 1 ? "" : "es"}` : ""}
            </Typography>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={.8}>
            <TextField
              size="small"
              placeholder="Find in transcript"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              InputProps={{ startAdornment: <Search sx={{ fontSize: 16, color: "#8a91a3", mr: .6 }} /> }}
              sx={{ width: { xs: 170, sm: 220 }, "& .MuiOutlinedInput-root": { height: 32, borderRadius: "9px", bgcolor: "#fff", fontSize: ".7rem" }, "& .MuiOutlinedInput-notchedOutline": { borderColor: t.line } }}
            />
            <Button
              size="small"
              onClick={copy}
              startIcon={copied ? <CheckRounded sx={{ fontSize: "16px !important" }} /> : <ContentCopyOutlined sx={{ fontSize: "15px !important" }} />}
              sx={{ height: 32, px: 1.3, borderRadius: "9px", border: `1px solid ${t.line}`, bgcolor: "#fff", color: copied ? "#1f9d6e" : t.ink, fontWeight: 750, fontSize: ".7rem", textTransform: "none", whiteSpace: "nowrap", "&:hover": { bgcolor: t.primarySoft } }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </Stack>
        </Stack>
        <Box sx={{ maxHeight: 540, overflow: "auto", px: { xs: 1, md: 1.4 }, py: 1.1, bgcolor: "#fff" }}>
          {lines.length === 0 ? (
            <Typography sx={{ fontSize: ".72rem", color: "text.secondary", py: 3, textAlign: "center" }}>The transcript is empty.</Typography>
          ) : (
            <Stack spacing={.2}>
              {lines.map((line, index) => {
                const time = clockTime(line.start);
                const speaker = line.speaker && line.speaker.toLowerCase() !== "unknown" ? line.speaker : undefined;
                const hit = Boolean(needle) && line.text.toLowerCase().includes(needle.toLowerCase());
                return (
                  <Stack
                    key={index}
                    direction="row"
                    spacing={1.2}
                    alignItems="flex-start"
                    sx={{ px: 1, py: .75, borderRadius: "10px", bgcolor: hit ? "#fffbea" : "transparent", "&:hover": { bgcolor: hit ? "#fff6d6" : "#f8f7fd" } }}
                  >
                    <Typography sx={{ width: 34, flexShrink: 0, pt: .2, fontSize: ".6rem", fontWeight: 700, color: "#a0a6b6", fontVariantNumeric: "tabular-nums", textAlign: "right" }}>
                      {time ?? String(index + 1).padStart(2, "0")}
                    </Typography>
                    <Box sx={{ width: 2, alignSelf: "stretch", borderRadius: 99, bgcolor: hit ? "#f5b82e" : "#e7e3f6", flexShrink: 0 }} />
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      {speaker && (
                        <Typography sx={{ fontSize: ".58rem", fontWeight: 800, color: t.primaryText, textTransform: "uppercase", letterSpacing: ".05em", mb: .2 }}>{speaker}</Typography>
                      )}
                      <Typography sx={{ fontSize: ".78rem", lineHeight: 1.75, color: "#262c3a", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                        <Highlighted text={line.text} query={needle} />
                      </Typography>
                    </Box>
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Box>
      </Paper>
    </>
  );
}

function InsightView({ analysis, datasetId, exportUrl }: { analysis?: Analysis; datasetId?: string; exportUrl: (format: "csv" | "xlsx") => string }) {
  if (!analysis) return <EmptyState title="No insight selected" message="Generate insights after a successful transcription to view the evidence-grounded analysis." />;
  const t = HEADER_THEME;
  const insight = analysis.insight;
  const reasons = [insight.primary_reason, ...insight.secondary_reasons].filter((reason): reason is NonNullable<typeof reason> => Boolean(reason));
  const identity = analysis.metadata.agent || analysis.metadata.callerNo || analysis.metadata.callerMasked || "Manual identity review";
  const primary = insight.primary_reason;
  const primaryColor = primary ? categoryColor(primary.category) : "#9aa3b2";
  const confidence = primary?.confidence_score ?? null;
  const sentiment = sentimentStyle(insight.sentiment);
  const exportButton = {
    px: 1.5, py: .65, gap: .4, fontSize: ".72rem", fontWeight: 750, color: t.ink, whiteSpace: "nowrap", textTransform: "none",
    borderColor: `${t.line} !important`, bgcolor: "#fff", "&:hover": { bgcolor: t.primarySoft },
  } as const;
  return (
    <>
      <Box sx={{ position: "relative", overflow: "hidden", mb: 1.5, border: `1px solid ${t.line}`, borderRadius: "16px", background: `linear-gradient(180deg, ${t.surface} 0%, #f6f4fe 100%)`, boxShadow: "0 8px 24px rgba(76, 58, 170, .08)" }}>
        <Box aria-hidden sx={{ position: "absolute", top: -70, right: { xs: -160, md: 120 }, width: 360, height: 150, borderRadius: "50%", background: "radial-gradient(closest-side, rgba(150,128,240,.2), rgba(150,128,240,0))", transform: "rotate(-14deg)", pointerEvents: "none" }} />
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.2} flexWrap="wrap" sx={{ position: "relative", px: { xs: 1.4, md: 2 }, py: 1.4 }}>
          <Stack direction="row" alignItems="center" spacing={1.4} sx={{ minWidth: 0 }}>
            <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 10px rgba(92,64,210,.3)" }}>
              <InsightsOutlined sx={{ fontSize: 19 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: { xs: "1rem", md: "1.12rem" }, fontWeight: 800, color: t.ink, letterSpacing: "-.01em" }}>Evidence-grounded agent insight</Typography>
              <Typography sx={{ fontSize: ".66rem", color: t.muted }}>Observed evidence is kept separate from AI interpretation.</Typography>
            </Box>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={.7} sx={{ px: 1.3, py: .6, borderRadius: 99, bgcolor: t.primarySoft, border: "1px solid #ddd3fb", maxWidth: "100%" }}>
            <PersonOutline sx={{ fontSize: 16, color: t.primaryText }} />
            <Typography noWrap sx={{ fontSize: ".66rem", color: t.muted }}>Agent / Caller No</Typography>
            <Typography noWrap sx={{ fontSize: ".74rem", fontWeight: 800, color: t.primaryText }}>{identity}</Typography>
          </Stack>
        </Stack>
        <Box sx={{ height: "1px", bgcolor: t.line, mx: { xs: 1.4, md: 2 }, opacity: .8 }} />
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1.2} flexWrap="wrap" sx={{ px: { xs: 1.4, md: 2 }, py: 1.2 }}>
          <Stack direction="row" spacing={.7} flexWrap="wrap" useFlexGap>
            <InfoPill label="Call ID" value={analysis.callId} />
            {analysis.metadata.process && <InfoPill label="Process" value={analysis.metadata.process} />}
            {insight.departure_intent && <InfoPill label="Departure intent" value={capitalize(insight.departure_intent)} />}
          </Stack>
          {datasetId && (
            <Stack direction="row" alignItems="center" spacing={1.4} sx={{ ml: "auto" }}>
              <Typography sx={{ fontSize: ".68rem", fontWeight: 800, color: t.muted, textTransform: "uppercase", letterSpacing: ".04em" }}>Download</Typography>
              <ButtonGroup variant="outlined" sx={{ borderRadius: "10px", overflow: "hidden", boxShadow: "0 1px 2px rgba(40,30,110,.05)" }}>
                <Button href={exportUrl("csv")} startIcon={<ExportBadge color="#4f6ad8"><DescriptionOutlined /></ExportBadge>} sx={exportButton}>CSV</Button>
                <Button href={exportUrl("xlsx")} startIcon={<ExportBadge color="#1d7a45"><TableChartOutlined /></ExportBadge>} sx={exportButton}>Excel</Button>
              </ButtonGroup>
            </Stack>
          )}
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.35fr 1fr 1fr" }, gap: 1.1, mb: 1.4 }}>
        <InsightStat label="Primary exit reason" accent={primaryColor}>
          <Stack direction="row" spacing={.9} alignItems="flex-start">
            <Box sx={{ mt: .55, width: 10, height: 10, borderRadius: "50%", bgcolor: primaryColor, boxShadow: `0 0 0 3px ${primaryColor}26`, flexShrink: 0 }} />
            <Typography sx={{ fontSize: ".92rem", lineHeight: 1.35, fontWeight: 800, color: t.ink }}>{primary?.category ?? "Inconclusive"}</Typography>
          </Stack>
        </InsightStat>
        <InsightStat label="Evidence confidence" accent="#6c4fe0">
          <Typography sx={{ fontSize: "1.6rem", lineHeight: 1.05, fontWeight: 800, color: t.ink }}>{confidence === null ? "—" : `${confidence}%`}</Typography>
          <ConfidenceBar value={confidence ?? 0} color="#6c4fe0" />
        </InsightStat>
        <InsightStat label="Sentiment" accent={sentiment.color}>
          <Stack direction="row" spacing={.8} alignItems="center">
            <Box sx={{ width: 30, height: 30, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: `${sentiment.color}1a`, color: sentiment.color }}>{sentiment.icon}</Box>
            <Typography sx={{ fontSize: "1.35rem", lineHeight: 1.1, fontWeight: 800, color: t.ink }}>{capitalize(insight.sentiment)}</Typography>
          </Stack>
        </InsightStat>
      </Box>

      {insight.summary && (
        <Box sx={{ mb: 1.6, p: 1.4, borderRadius: "12px", bgcolor: "#faf9ff", border: `1px solid ${t.line}`, borderLeft: "4px solid #6c4fe0" }}>
          <Stack direction="row" spacing={.6} alignItems="center" mb={.6}>
            <AutoAwesomeOutlined sx={{ fontSize: 14, color: "#6c4fe0" }} />
            <Typography sx={{ fontSize: ".62rem", fontWeight: 800, color: "#6c4fe0", textTransform: "uppercase", letterSpacing: ".06em" }}>AI summary</Typography>
          </Stack>
          <Typography sx={{ fontSize: ".76rem", lineHeight: 1.7, color: "#2f3647" }}>{insight.summary}</Typography>
        </Box>
      )}

      {reasons.length > 0 && (
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" mb={.9}>
          <Typography sx={{ fontSize: ".82rem", fontWeight: 800, color: t.ink }}>Exit reasons &amp; evidence</Typography>
          <Typography sx={{ fontSize: ".62rem", color: "#7d8597" }}>{reasons.length} reason{reasons.length === 1 ? "" : "s"} · quotes taken directly from the call</Typography>
        </Stack>
      )}
      <Stack spacing={1.1}>
        {reasons.map((reason, index) => {
          const color = categoryColor(reason.category);
          const isPrimary = index === 0 && Boolean(primary);
          return (
            <Paper key={`${reason.category}-${index}`} variant="outlined" sx={{ position: "relative", overflow: "hidden", p: 1.4, pl: 1.8, borderColor: "#e6e3f3", borderRadius: "14px", bgcolor: "#fff", boxShadow: "0 4px 14px rgba(64, 52, 140, .045)" }}>
              <Box sx={{ position: "absolute", inset: "0 auto 0 0", width: 4, bgcolor: color }} />
              <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
                <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={{ px: .9, py: .25, borderRadius: 99, fontSize: ".56rem", fontWeight: 800, letterSpacing: ".06em", textTransform: "uppercase", color: isPrimary ? "#fff" : t.primaryText, bgcolor: isPrimary ? "#6c4fe0" : t.primarySoft, flexShrink: 0 }}>
                    {isPrimary ? "Primary" : "Secondary"}
                  </Box>
                  <Typography sx={{ fontSize: ".8rem", fontWeight: 800, color: t.ink }}>{reason.category}</Typography>
                </Stack>
                <Stack direction="row" spacing={.9} alignItems="center" sx={{ minWidth: 150 }}>
                  <Box sx={{ flex: 1 }}><ConfidenceBar value={reason.confidence_score} color={color} compact /></Box>
                  <Typography sx={{ fontSize: ".68rem", fontWeight: 800, color: t.ink, whiteSpace: "nowrap" }}>{reason.confidence_score}% <Box component="span" sx={{ fontWeight: 500, color: "#7d8597" }}>confidence</Box></Typography>
                </Stack>
              </Stack>
              {reason.label && reason.label !== reason.category && (
                <Typography sx={{ fontSize: ".66rem", color: "#6b7385", mt: .5 }}>{reason.label}</Typography>
              )}
              <Stack spacing={.8} mt={1.1}>
                {reason.evidence.map((item, evidenceIndex) => (
                  <Box key={evidenceIndex} sx={{ position: "relative", p: 1.1, pl: 4, borderRadius: "10px", bgcolor: "#f8f7fd", border: "1px solid #eeecf7" }}>
                    <FormatQuote sx={{ position: "absolute", left: 9, top: 9, fontSize: 20, color }} />
                    <Typography sx={{ fontSize: ".76rem", lineHeight: 1.65, color: "#262c3a" }}>{item.quote}</Typography>
                    <Stack direction="row" spacing={.7} alignItems="center" mt={.6} flexWrap="wrap" useFlexGap>
                      {item.speaker && item.speaker.toLowerCase() !== "unknown" && (
                        <Box sx={{ px: .8, py: .15, borderRadius: 99, bgcolor: "#fff", border: "1px solid #e4e1f2", fontSize: ".58rem", fontWeight: 700, color: "#4b5468", textTransform: "capitalize" }}>{item.speaker}</Box>
                      )}
                      <Typography sx={{ fontSize: ".6rem", color: "#8a91a3" }}>Source · {item.source_reference || "Transcript"}</Typography>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            </Paper>
          );
        })}
      </Stack>
      {insight.uncertainties.length > 0 && (
        <Alert severity="warning" variant="outlined" sx={{ mt: 1.4, fontSize: ".7rem", borderRadius: "12px", bgcolor: "#fffaf0" }}>
          <Typography sx={{ fontSize: ".66rem", fontWeight: 800, mb: .3 }}>Points to verify</Typography>
          {insight.uncertainties.join(" · ")}
        </Alert>
      )}
    </>
  );
}

function InfoPill({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ px: 1, py: .4, borderRadius: "8px", bgcolor: "#fff", border: "1px solid #e4e1f2", fontSize: ".64rem", color: "#6b7385", whiteSpace: "nowrap" }}>
      {label}: <Box component="span" sx={{ fontWeight: 750, color: "#17163f" }}>{value}</Box>
    </Box>
  );
}

function InsightStat({ label, accent, children }: { label: string; accent: string; children: React.ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ position: "relative", overflow: "hidden", p: 1.4, pt: 1.6, minHeight: 96, borderColor: "#e4e1f4", borderRadius: "14px", bgcolor: "#fff", boxShadow: "0 6px 18px rgba(64, 52, 140, .05)" }}>
      <Box sx={{ position: "absolute", inset: "0 0 auto 0", height: 4, bgcolor: accent }} />
      <Typography sx={{ fontSize: ".62rem", fontWeight: 800, color: "#7d8597", textTransform: "uppercase", letterSpacing: ".05em", mb: .8 }}>{label}</Typography>
      {children}
    </Paper>
  );
}

function ConfidenceBar({ value, color, compact = false }: { value: number; color: string; compact?: boolean }) {
  return (
    <Box sx={{ mt: compact ? 0 : 1, height: compact ? 5 : 6, borderRadius: 99, bgcolor: "#efedf7", overflow: "hidden" }}>
      <Box sx={{ width: `${Math.min(100, Math.max(0, value))}%`, height: "100%", borderRadius: 99, bgcolor: color }} />
    </Box>
  );
}

function sentimentStyle(sentiment: string) {
  const value = (sentiment || "").toLowerCase();
  if (value.includes("pos")) return { color: "#1f9d6e", icon: <SentimentSatisfiedAlt sx={{ fontSize: 18 }} /> };
  if (value.includes("neg")) return { color: "#d6453d", icon: <SentimentDissatisfied sx={{ fontSize: 18 }} /> };
  return { color: "#6c7a96", icon: <SentimentNeutral sx={{ fontSize: 18 }} /> };
}

function OverallView({ analyses, recordings, workforce, overall, datasetId, onRefresh, onSelectRecording, exportUrl }: { analyses: Analysis[]; recordings: Recording[]; workforce: WorkforceEmployee[]; overall: Overall; datasetId?: string; onRefresh: () => void; onSelectRecording: (callId: string) => void; exportUrl: (format: "xlsx" | "pdf") => string }) {
  const [selectedCategory, setSelectedCategory] = useState<string>();
  const [selectedTeamLeader, setSelectedTeamLeader] = useState("");
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingPpt, setExportingPpt] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SECTION_STORAGE_KEY);
      if (saved) setOpenSections(JSON.parse(saved) as Record<string, boolean>);
    } catch {
      // Storage unavailable: every section simply starts open.
    }
  }, []);
  const saveSections = (next: Record<string, boolean>) => {
    setOpenSections(next);
    try {
      window.localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage failures; the choice still applies for this visit.
    }
  };
  const isSectionOpen = (id: string) => openSections[id] ?? true;
  const toggleSection = (id: string) => saveSections({ ...openSections, [id]: !isSectionOpen(id) });
  const setAllSections = (open: boolean) => saveSections(Object.fromEntries(OVERALL_SECTIONS.map((id) => [id, open])));
  const { agents: agentDetails, teamLeaders, assistantManagers } = buildOverallDetails(analyses, overall, recordings, workforce);
  const reportingLeaders = [...teamLeaders, ...assistantManagers];
  const visibleAgents = selectedTeamLeader ? agentDetails.filter((agent) => agent.teamLeader === selectedTeamLeader || agent.assistantManager === selectedTeamLeader) : agentDetails;
  const visibleCallIds = new Set(visibleAgents.map((agent) => agent.callId));
  const displayCategories = overall.categories.map((category) => {
    if (!selectedTeamLeader) return category;
    const agents = (category.agents ?? []).filter((agent) => visibleCallIds.has(agent.callId));
    return { ...category, agents, count: agents.length, percentage: 0 };
  });
  const displayClassifiedAgents = displayCategories.reduce((sum, category) => sum + category.count, 0);
  const categories = displayCategories.map((category) => ({
    ...category,
    percentage: displayClassifiedAgents ? Math.round(category.count * 1000 / displayClassifiedAgents) / 10 : 0,
  }));
  const knownTenures = visibleAgents.map((agent) => agent.tenureDays).filter((value): value is number => value !== null);
  const medianTenure = median(knownTenures);
  const topProcess = mostCommon(visibleAgents.map((agent) => agent.lastKnownProcess).filter((value) => value !== "Not available"));
  const topExitType = mostCommon(visibleAgents.map((agent) => agent.exitType).filter((value) => value !== "Not available"));
  const mostRepresentedLeader = selectedTeamLeader ? reportingLeaders.find((leader) => leader.teamLeader === selectedTeamLeader) : [...teamLeaders].sort((a, b) => b.totalAgents - a.totalAgents || a.teamLeader.localeCompare(b.teamLeader))[0];
  const leaderWithMostExits = teamLeaders[0];
  const earlyExitLeader = [...teamLeaders]
    .filter((leader) => leader.knownTenureCount > 0)
    .sort((a, b) => (b.earlyExitCount / b.knownTenureCount) - (a.earlyExitCount / a.knownTenureCount) || b.knownTenureCount - a.knownTenureCount)[0];
  const data = categories.filter((item) => item.count > 0).map((item, index) => ({
    id: item.category,
    label: item.category,
    value: item.count,
    color: categoryColor(item.category, index),
  }));
  const summaryMetrics = [
    { label: "Analysed insights", value: overall.analysedAgents, accent: "#6c4fe0", background: "#f7f5ff" },
    { label: "Classified insights", value: overall.classifiedAgents, accent: "#22c7a1", background: "#f1fbf8" },
    { label: "Identity review records", value: overall.identityReviewRecords, accent: "#f5b82e", background: "#fffaee" },
  ];
  const secondaryCategories = overall.secondaryCategories ?? [];
  const secondaryTotal = secondaryCategories.reduce((sum, item) => sum + item.count, 0);
  const selected = categories.find((item) => item.category === selectedCategory && item.count > 0);
  useEffect(() => {
    if (selectedCategory && !categories.some((item) => item.category === selectedCategory && item.count > 0)) setSelectedCategory(undefined);
  }, [overall, selectedCategory, selectedTeamLeader]);
  const downloadPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadOverallInsightsPdf({ overall, agents: agentDetails, teamLeaders, assistantManagers, recordingCount: recordings.filter((row) => row.hasRecording).length });
    } catch {
      window.location.assign(exportUrl("pdf"));
    } finally {
      setExportingPdf(false);
    }
  };
  const downloadPpt = async () => {
    setExportingPpt(true);
    try {
      await downloadOverallInsightsPptx({ overall, agents: agentDetails, teamLeaders, assistantManagers });
    } catch (error) {
      console.error("Unable to create the Overall Insights PowerPoint export.", error);
    } finally {
      setExportingPpt(false);
    }
  };
  return (
    <>
      <OverallHeader
        classifiedCount={selectedTeamLeader ? displayClassifiedAgents : overall.classifiedAgents}
        datasetId={datasetId}
        excelUrl={exportUrl("xlsx")}
        exportingPdf={exportingPdf}
        exportingPpt={exportingPpt}
        onPdf={downloadPdf}
        onPpt={downloadPpt}
        onRefresh={onRefresh}
        filter={
          <TextField
            select
            size="small"
            label="Reporting lead"
            value={selectedTeamLeader}
            onChange={(event) => { setSelectedTeamLeader(event.target.value); setSelectedCategory(undefined); }}
            sx={{ minWidth: 175, "& .MuiInputBase-root": { height: 34, fontSize: ".68rem" }, "& .MuiInputLabel-root": { fontSize: ".68rem" } }}
          >
            <MenuItem value="">All reporting leads</MenuItem>
            {reportingLeaders.map((leader) => {
              const reportingCount = agentDetails.filter((agent) => agent.teamLeader === leader.teamLeader || agent.assistantManager === leader.teamLeader).length;
              const role = assistantManagers.some((manager) => manager.teamLeader === leader.teamLeader) ? "Assistant Manager" : "Team Leader";
              return <MenuItem key={leader.teamLeader} value={leader.teamLeader}>{leader.teamLeader} - {role} ({reportingCount})</MenuItem>;
            })}
          </TextField>
        }
      />
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3,1fr)" }, gap: 1.1 }}>
        {summaryMetrics.map((metric) => (
          <Paper
            key={metric.label}
            variant="outlined"
            sx={{
              position: "relative",
              overflow: "hidden",
              minHeight: 92,
              p: 1.45,
              borderColor: "#e0e7ef",
              bgcolor: metric.background,
              boxShadow: "0 5px 16px rgba(47, 72, 104, .045)",
              "&::before": { content: '""', position: "absolute", inset: "0 auto 0 0", width: 4, bgcolor: metric.accent },
            }}
          >
            <Typography sx={{ fontSize: ".68rem", color: "#657386", mb: .7 }}>{metric.label}</Typography>
            <Typography sx={{ fontSize: "1.55rem", lineHeight: 1.1, fontWeight: 750, color: "#273447" }}>{metric.value}</Typography>
          </Paper>
        ))}
      </Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.4, mb: .2 }}>
        <Typography sx={{ fontSize: ".64rem", fontWeight: 800, color: "#7d8597", textTransform: "uppercase", letterSpacing: ".06em" }}>Dashboard sections</Typography>
        <Stack direction="row" spacing={.6}>
          <Button size="small" onClick={() => setAllSections(true)} startIcon={<UnfoldMore sx={{ fontSize: "15px !important" }} />} sx={{ minHeight: 28, px: 1.1, borderRadius: "8px", fontSize: ".64rem", fontWeight: 750, color: "#3a20b8", "&:hover": { bgcolor: "#ece7fd" } }}>Expand all</Button>
          <Button size="small" onClick={() => setAllSections(false)} startIcon={<UnfoldLess sx={{ fontSize: "15px !important" }} />} sx={{ minHeight: 28, px: 1.1, borderRadius: "8px", fontSize: ".64rem", fontWeight: 750, color: "#3a20b8", "&:hover": { bgcolor: "#ece7fd" } }}>Collapse all</Button>
        </Stack>
      </Stack>
      {visibleAgents.length > 0 && (
        <CollapsibleSection
          title="Workforce trend snapshot"
          subtitle={selectedTeamLeader ? `Employees under ${selectedTeamLeader}` : "All reporting leads"}
          accent="#6c4fe0"
          open={isSectionOpen("snapshot")}
          onToggle={() => toggleSection("snapshot")}
        >
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,1fr)", lg: "repeat(4,1fr)" }, gap: .8 }}>
            <TrendCard label="Median tenure" value={medianTenure === null ? "Not available" : `${formatNumber(medianTenure)} days`} />
            <TrendCard label="Largest process group" value={topProcess ? `${topProcess.label} (${topProcess.count})` : "Not available"} />
            <TrendCard label="Most common exit type" value={topExitType ? `${topExitType.label} (${topExitType.count})` : "Not available"} />
            <TrendCard label="Most represented TL" value={mostRepresentedLeader ? `${mostRepresentedLeader.teamLeader} (${mostRepresentedLeader.totalAgents})` : "Not available"} />
          </Box>
        </CollapsibleSection>
      )}
      {data.length ? (
        <>
          <CollapsibleSection
            title="Exit reason distribution"
            subtitle="Select a slice to view its records"
            accent="#22c7a1"
            badge={`${selectedTeamLeader ? displayClassifiedAgents : overall.classifiedAgents} records`}
            open={isSectionOpen("chart")}
            onToggle={() => toggleSection("chart")}
          >
            <Paper
              variant="outlined"
              sx={{
                height: 380,
                position: "relative",
                display: "grid",
                placeItems: "center",
                overflow: "hidden",
                borderRadius: 3,
                borderColor: "#ece9f6",
                background: "radial-gradient(circle at 50% 48%, #ffffff 0%, #fdfcff 58%, #f8f6ff 100%)",
                boxShadow: "none",
              }}
            >
              <PieChart
                series={[{
                  data,
                  innerRadius: 68,
                  outerRadius: 122,
                  paddingAngle: 1.2,
                  cornerRadius: 4,
                  arcLabel: (item) => {
                    const found = categories.find((category) => category.category === item.label);
                    return found ? `${found.percentage}%` : "";
                  },
                  arcLabelMinAngle: 18,
                  highlightScope: { fade: "global", highlight: "item" },
                  valueFormatter: (item) => {
                    const found = categories.find((category) => category.category === item.label);
                    return `${item.value} record${item.value === 1 ? "" : "s"} · ${found?.percentage ?? 0}%`;
                  },
                }]}
                height={360}
                hideLegend
                skipAnimation
                onItemClick={(_, __, item) => setSelectedCategory(String(item.id))}
                sx={{
                  "& .MuiPieArc-root": { stroke: "#fff", strokeWidth: 1.5 },
                  "& .MuiPieArcLabel-root": { fill: "#fff", fontSize: 11.5, fontWeight: 750, paintOrder: "stroke", stroke: "rgba(53, 63, 77, .24)", strokeWidth: 2.5 },
                }}
              />
              <Box sx={{ position: "absolute", zIndex: 1, width: 108, height: 108, borderRadius: "50%", display: "grid", placeItems: "center", textAlign: "center", pointerEvents: "none", bgcolor: "rgba(255,255,255,.97)", border: "1px solid #edf1f5", boxShadow: "0 7px 20px rgba(48, 69, 94, .09)" }}>
                <Box>
                  <Typography sx={{ fontSize: "1.55rem", lineHeight: 1, fontWeight: 760, color: "#17163f", letterSpacing: "-.03em" }}>{selectedTeamLeader ? displayClassifiedAgents : overall.classifiedAgents}</Typography>
                  <Typography sx={{ fontSize: ".68rem", color: "#6d7888", mt: .65 }}>Total records</Typography>
                </Box>
              </Box>
            </Paper>
          </CollapsibleSection>

          <CollapsibleSection
            title="Primary & secondary exit reasons"
            subtitle="Primary reason per employee, with additional reasons mentioned"
            accent="#f5b82e"
            open={isSectionOpen("reasons")}
            onToggle={() => toggleSection("reasons")}
          >
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" }, gap: 1.2, alignItems: "start" }}>
              <ReasonPanel
                title="Primary exit reason"
                caption="Select a category to view records"
                accent="#6c4fe0"
                total={selectedTeamLeader ? displayClassifiedAgents : overall.classifiedAgents}
                totalLabel="classified"
              >
                {categories
                  .map((item, index) => ({ item, color: categoryColor(item.category, index) }))
                  .sort((a, b) => b.item.count - a.item.count)
                  .map(({ item, color }) => (
                    <ReasonRow
                      key={item.category}
                      category={item.category}
                      count={item.count}
                      percentage={item.percentage}
                      color={color}
                      selected={selectedCategory === item.category}
                      onClick={item.count > 0 ? () => setSelectedCategory(item.category) : undefined}
                    />
                  ))}
              </ReasonPanel>
              <ReasonPanel
                title="Secondary exit reason"
                caption={secondaryTotal
                  ? `${overall.agentsWithSecondary ?? 0} employee${(overall.agentsWithSecondary ?? 0) === 1 ? "" : "s"} · one reason each${selectedTeamLeader ? " · all reporting leads" : ""}`
                  : "Additional reasons mentioned alongside the primary reason"}
                accent="#22c7a1"
                total={overall.agentsWithSecondary ?? 0}
                totalLabel="employees"
              >
                {secondaryTotal ? (
                  secondaryCategories
                    .filter((item) => item.count > 0)
                    .sort((a, b) => b.count - a.count)
                    .map((item) => (
                      <ReasonRow key={item.category} category={item.category} count={item.count} percentage={item.percentage} color={categoryColor(item.category)} />
                    ))
                ) : (
                  <Typography sx={{ fontSize: ".66rem", color: "text.secondary", px: 1.2, py: 1.4, border: "1px dashed #dbe3ec", borderRadius: 2, bgcolor: "#fbfcfe", lineHeight: 1.5 }}>
                    No secondary exit reasons identified yet. They appear when an analysed call shows additional reasons alongside the primary one.
                  </Typography>
                )}
              </ReasonPanel>
            </Box>
          </CollapsibleSection>

          {selectedTeamLeader && (
            <CollapsibleSection
              title={`Agents under ${selectedTeamLeader}`}
              subtitle="Team Leader mapping from the workforce sheet · click an agent to open their call"
              accent="#6c4fe0"
              badge={`${visibleAgents.length} agent${visibleAgents.length === 1 ? "" : "s"}`}
              open={isSectionOpen("agents")}
              onToggle={() => toggleSection("agents")}
            >
              <Stack spacing={.6} sx={{ maxHeight: 420, overflow: "auto", pr: .3 }}>
                {visibleAgents.map((agent) => {
                  const color = agent.hasInsight ? categoryColor(agent.primaryReason) : "#b8bdc9";
                  return (
                    <Box
                      key={agent.recordKey}
                      component={agent.hasInsight ? "button" : "div"}
                      type={agent.hasInsight ? "button" : undefined}
                      onClick={agent.hasInsight ? () => onSelectRecording(agent.callId) : undefined}
                      sx={{ display: "flex", alignItems: "center", gap: 1.2, width: "100%", px: 1.2, py: .85, border: "1px solid #e9e7f3", borderRadius: "10px", bgcolor: "#fff", font: "inherit", textAlign: "left", cursor: agent.hasInsight ? "pointer" : "default", transition: "border-color .16s ease, background-color .16s ease", "&:hover": agent.hasInsight ? { borderColor: "#6c4fe0", bgcolor: "#faf9ff" } : undefined }}
                    >
                      <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "#ece7fd", color: "#3a20b8", fontSize: ".66rem", fontWeight: 800 }}>
                        {initials(agent.agent)}
                      </Box>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography noWrap sx={{ fontSize: ".7rem", fontWeight: 800, color: "#17163f" }}>{agent.agent}</Typography>
                        <Typography noWrap sx={{ fontSize: ".58rem", color: "#7d8597" }}>
                          {agent.lastKnownProcess} · {agent.tenureDays === null ? "Tenure N/A" : `${formatNumber(agent.tenureDays)} days`} · TL: {agent.teamLeader}{agent.assistantManager ? ` · AM: ${agent.assistantManager}` : ""} · {agent.exitType}
                        </Typography>
                      </Box>
                      <Box title={agent.primaryReason} sx={{ display: "inline-flex", alignItems: "center", gap: .55, maxWidth: "40%", px: 1, py: .3, borderRadius: 99, bgcolor: `${color}14`, border: `1px solid ${color}40`, flexShrink: 1, minWidth: 0 }}>
                        <Box sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: color, flexShrink: 0 }} />
                        <Typography noWrap sx={{ fontSize: ".6rem", fontWeight: 750, color: "#3f4a5c" }}>{agent.primaryReason}</Typography>
                      </Box>
                    </Box>
                  );
                })}
              </Stack>
            </CollapsibleSection>
          )}
          {selected && (
            <CollapsibleSection
              title={selected.category}
              subtitle={`${selected.percentage}% of classified insights · click a record to open its call`}
              accent={categoryColor(selected.category)}
              badge={`${selected.count} record${selected.count === 1 ? "" : "s"}`}
              open={isSectionOpen("records")}
              onToggle={() => toggleSection("records")}
              onClose={() => setSelectedCategory(undefined)}
            >
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(2, minmax(0, 1fr))" }, gap: .6 }}>
                {(selected.agents ?? []).map((agent) => (
                  <Box
                    key={agent.callId}
                    component="button"
                    type="button"
                    onClick={() => onSelectRecording(agent.callId)}
                    sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, px: 1.2, py: .8, border: "1px solid #e9e7f3", borderRadius: "10px", bgcolor: "#fff", font: "inherit", textAlign: "left", cursor: "pointer", "&:hover": { borderColor: "#6c4fe0", bgcolor: "#faf9ff" } }}
                  >
                    <Typography noWrap sx={{ fontSize: ".68rem", fontWeight: 750, color: "#17163f" }}>{agent.agent || agent.callerNo || "Caller unavailable"}</Typography>
                    <Typography sx={{ fontSize: ".62rem", fontWeight: 800, color: "#3a20b8", flexShrink: 0 }}>{agent.confidenceScore}%</Typography>
                  </Box>
                ))}
              </Box>
            </CollapsibleSection>
          )}
        </>
      ) : (
        <EmptyState title="No classified insights yet" message="The chart will use actual analysed-agent counts after evidence-grounded insights are generated." />
      )}
      {false && agentDetails.length > 0 && (
        <>
          <Divider sx={{ my: 1.5 }} />
          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={.5} mb={.8}>
            <Box>
              <Typography sx={{ fontSize: ".76rem", fontWeight: 750, color: "#39485c" }}>Agent exit details</Typography>
              <Typography variant="caption" color="text.secondary">Latest analysed record per individual agent.</Typography>
            </Box>
            <Chip size="small" variant="outlined" label={`${agentDetails.length} agent${agentDetails.length === 1 ? "" : "s"}`} />
          </Stack>
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 390, borderColor: "#e0e7ef", borderRadius: 2 }}>
            <Table stickyHeader size="small" aria-label="Individual agent exit details">
              <TableHead>
                <TableRow>
                  {['Agent', 'Tenure Days', 'Last Known Process', 'Team Leader', 'Exit Type', 'Primary reason'].map((label) => (
                    <TableCell key={label} sx={{ bgcolor: "#eef3f8", fontSize: ".66rem", fontWeight: 750, color: "#47566a", whiteSpace: "nowrap" }}>{label}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {agentDetails.map((agent) => (
                  <TableRow key={agent.recordKey} hover>
                    <TableCell sx={{ minWidth: 165 }}>
                      <Button variant="text" size="small" onClick={() => onSelectRecording(agent.callId)} sx={{ p: 0, minWidth: 0, justifyContent: "flex-start", textTransform: "none", fontSize: ".68rem", fontWeight: 700 }}>
                        {agent.agent}
                      </Button>
                      {agent.agentId && <Typography sx={{ fontSize: ".58rem", color: "text.secondary" }}>{agent.agentId}</Typography>}
                    </TableCell>
                    <TableCell sx={{ fontSize: ".68rem", whiteSpace: "nowrap" }}>{agent.tenureDays === null ? "â€”" : formatNumber(agent.tenureDays)}</TableCell>
                    <TableCell sx={{ fontSize: ".68rem", minWidth: 130 }}>{agent.lastKnownProcess}</TableCell>
                    <TableCell sx={{ fontSize: ".68rem", minWidth: 130 }}>{agent.teamLeader}</TableCell>
                    <TableCell sx={{ fontSize: ".68rem", whiteSpace: "nowrap" }}>{agent.exitType}</TableCell>
                    <TableCell sx={{ minWidth: 190 }}>
                      <Chip size="small" variant="outlined" label={agent.primaryReason} sx={{ maxWidth: 230, height: 23, fontSize: ".6rem", "& .MuiChip-label": { overflow: "hidden", textOverflow: "ellipsis" } }} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={.5} mt={1.5} mb={.8}>
            <Box>
              <Typography sx={{ fontSize: ".76rem", fontWeight: 750, color: "#39485c" }}>Team Leader-wise analysis</Typography>
              <Typography variant="caption" color="text.secondary">Agent and exit counts use the latest analysed record; reasons use classified primary exit reasons.</Typography>
            </Box>
            <Chip size="small" variant="outlined" label={`${teamLeaders.length} Team Leader${teamLeaders.length === 1 ? "" : "s"}`} />
          </Stack>
          <TableContainer component={Paper} variant="outlined" sx={{ borderColor: "#e0e7ef", borderRadius: 2 }}>
            <Table size="small" aria-label="Team Leader-wise exit analysis">
              <TableHead>
                <TableRow>
                  {['Team Leader', 'Total agents', 'Recorded exits', 'Early exits (<90d)', 'Avg tenure', 'Exit types', 'Leading reasons'].map((label) => (
                    <TableCell key={label} align={['Total agents', 'Recorded exits', 'Early exits (<90d)', 'Avg tenure'].includes(label) ? "right" : "left"} sx={{ bgcolor: "#eef3f8", fontSize: ".64rem", fontWeight: 750, color: "#47566a", whiteSpace: "nowrap" }}>{label}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {teamLeaders.map((leader) => (
                  <TableRow key={leader.teamLeader} hover>
                    <TableCell sx={{ fontSize: ".68rem", fontWeight: 700, minWidth: 130 }}>{leader.teamLeader}</TableCell>
                    <TableCell align="right" sx={{ fontSize: ".68rem" }}>{leader.totalAgents}</TableCell>
                    <TableCell align="right" sx={{ fontSize: ".68rem" }}>{leader.exitCount}</TableCell>
                    <TableCell align="right" sx={{ fontSize: ".68rem", whiteSpace: "nowrap" }}>{leader.earlyExitCount}/{leader.knownTenureCount}</TableCell>
                    <TableCell align="right" sx={{ fontSize: ".68rem", whiteSpace: "nowrap" }}>{leader.averageTenureDays === null ? "â€”" : `${formatNumber(leader.averageTenureDays)}d`}</TableCell>
                    <TableCell sx={{ fontSize: ".64rem", minWidth: 145 }}>{formatBreakdown(leader.exitTypes)}</TableCell>
                    <TableCell sx={{ fontSize: ".64rem", minWidth: 220 }}>{formatBreakdown(leader.reasons)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {leaderWithMostExits && (
            <Alert severity="info" sx={{ mt: 1.1, py: .35, fontSize: ".68rem", alignItems: "center" }}>
              <strong>{leaderWithMostExits.teamLeader}</strong> has the most recorded exits ({leaderWithMostExits.exitCount} of {leaderWithMostExits.totalAgents} analysed agents)
              {leaderWithMostExits.reasons[0] ? `, led by ${leaderWithMostExits.reasons[0].label}` : ""}.
              {earlyExitLeader ? ` ${earlyExitLeader.teamLeader} has the highest observed under-90-day exit share (${earlyExitLeader.earlyExitCount}/${earlyExitLeader.knownTenureCount} with known tenure).` : ""}
            </Alert>
          )}
        </>
      )}
      <Divider sx={{ my: 1.4 }} />
      <Typography variant="caption" color="text.secondary">
        Classified insights appear once in the chart by primary exit reason. Workforce and Team Leader views use the latest analysed record per agent and do not represent the full employee population unless every agent has been analysed.
      </Typography>
    </>
  );
}

function EnhancedOverallView({ analyses, recordings, overall, datasetId, onRefresh, onSelectRecording, exportUrl }: { analyses: Analysis[]; recordings: Recording[]; overall: Overall; datasetId?: string; onRefresh: () => void; onSelectRecording: (callId: string) => void; exportUrl: (format: "xlsx" | "pdf") => string }) {
  const [selectedCategory, setSelectedCategory] = useState<string>();
  const [selectedTeamLeader, setSelectedTeamLeader] = useState<string>();
  const [selectedAgentCallId, setSelectedAgentCallId] = useState<string>();
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingPpt, setExportingPpt] = useState(false);
  const { agents: agentDetails, teamLeaders, assistantManagers } = buildOverallDetails(analyses, overall, recordings);
  const activeTeamLeader = teamLeaders.some((leader) => leader.teamLeader === selectedTeamLeader) ? selectedTeamLeader : teamLeaders[0]?.teamLeader;
  const activeLeader = teamLeaders.find((leader) => leader.teamLeader === activeTeamLeader);
  const leaderAgents = agentDetails.filter((agent) => agent.teamLeader === activeTeamLeader);
  const activeAgent = leaderAgents.find((agent) => agent.recordKey === selectedAgentCallId) ?? leaderAgents[0];
  const knownTenures = agentDetails.map((agent) => agent.tenureDays).filter((value): value is number => value !== null);
  const medianTenure = median(knownTenures);
  const totalExits = countRecordedExits(agentDetails);
  const reasonData = overall.categories.filter((item) => item.count > 0).map((item, index) => ({ id: item.category, label: item.category, value: item.count, color: categoryColor(item.category, index) }));
  const exitTypeData = toChartData(agentDetails.map((agent) => agent.exitType).filter((value) => value !== "Not available"));
  const teamLeaderData = teamLeaders.map((leader, index) => ({ id: leader.teamLeader, label: leader.teamLeader, value: leader.totalAgents, color: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }));
  const processData = toChartData(agentDetails.map((agent) => agent.lastKnownProcess).filter((value) => value !== "Not available"));
  const tenureData = [
    { label: "0-30d", value: knownTenures.filter((value) => value <= 30).length },
    { label: "31-90d", value: knownTenures.filter((value) => value > 30 && value <= 90).length },
    { label: "91-180d", value: knownTenures.filter((value) => value > 90 && value <= 180).length },
    { label: "181-365d", value: knownTenures.filter((value) => value > 180 && value <= 365).length },
    { label: "365d+", value: knownTenures.filter((value) => value > 365).length },
  ];
  const selected = overall.categories.find((item) => item.category === selectedCategory && item.count > 0);
  const topLeader = [...teamLeaders].sort((a, b) => b.exitCount - a.exitCount || b.totalAgents - a.totalAgents)[0];
  const earlyExitLeader = [...teamLeaders].filter((leader) => leader.knownTenureCount > 0).sort((a, b) => (b.earlyExitCount / b.knownTenureCount) - (a.earlyExitCount / a.knownTenureCount))[0];

  useEffect(() => {
    if (selectedCategory && !overall.categories.some((item) => item.category === selectedCategory && item.count > 0)) setSelectedCategory(undefined);
  }, [overall, selectedCategory]);

  const selectLeader = (teamLeader: string) => {
    setSelectedTeamLeader(teamLeader);
    setSelectedAgentCallId(agentDetails.find((agent) => agent.teamLeader === teamLeader)?.callId);
  };
  const downloadPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadOverallInsightsPdf({ overall, agents: agentDetails, teamLeaders, assistantManagers, recordingCount: recordings.filter((row) => row.hasRecording).length });
    } catch {
      window.location.assign(exportUrl("pdf"));
    } finally {
      setExportingPdf(false);
    }
  };
  const downloadPpt = async () => {
    setExportingPpt(true);
    try {
      await downloadOverallInsightsPptx({ overall, agents: agentDetails, teamLeaders, assistantManagers });
    } catch (error) {
      console.error("Unable to create the Overall Insights PowerPoint export.", error);
    } finally {
      setExportingPpt(false);
    }
  };

  return (
    <>
      <OverallHeader
        classifiedCount={overall.classifiedAgents}
        datasetId={datasetId}
        excelUrl={exportUrl("xlsx")}
        exportingPdf={exportingPdf}
        exportingPpt={exportingPpt}
        onPdf={downloadPdf}
        onPpt={downloadPpt}
        onRefresh={onRefresh}
      />

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2,1fr)", lg: "repeat(4,1fr)" }, gap: 1 }}>
        <SummaryCard label="Total Team Leaders" value={teamLeaders.length} accent="#5d83ad" />
        <SummaryCard label="Assistant Managers" value={assistantManagers.length} accent="#4f9b82" />
        <SummaryCard label="Total Agents" value={agentDetails.length} accent="#5aa572" />
        <SummaryCard label="Recorded Exits" value={totalExits} accent="#d08b55" />
        <SummaryCard label="Median Tenure" value={medianTenure === null ? "N/A" : `${formatNumber(medianTenure)} days`} accent="#9274b9" />
      </Box>

      {teamLeaders.length > 0 && (
        <Paper variant="outlined" sx={{ mt: 1.2, p: 1.25, borderColor: "#dce5f0", borderRadius: 2.5, bgcolor: "#fbfcfe" }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
            <Box><Typography sx={{ fontSize: ".78rem", fontWeight: 800, color: "#344256" }}>Team Leader dashboard</Typography><Typography variant="caption" color="text.secondary">Select a Team Leader to see their agents, exit counts, and reasons.</Typography></Box>
            <GroupsOutlined sx={{ color: "#7794b8" }} />
          </Stack>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,1fr)", lg: "repeat(3,1fr)" }, gap: .8 }}>
            {teamLeaders.map((leader) => {
              const active = leader.teamLeader === activeTeamLeader;
              return (
                <Button key={leader.teamLeader} variant="outlined" onClick={() => selectLeader(leader.teamLeader)} aria-pressed={active} sx={{ display: "block", textTransform: "none", textAlign: "left", p: 1.1, borderColor: active ? "#5d83ad" : "#dfe6ef", bgcolor: active ? "#eef5fc" : "#fff", color: "#344256", borderRadius: 2, boxShadow: active ? "0 5px 15px rgba(64,104,151,.12)" : "none" }}>
                  <Typography noWrap sx={{ fontSize: ".71rem", fontWeight: 800 }}>{leader.teamLeader}</Typography>
                  <Stack direction="row" spacing={1.5} mt={.65}><Typography sx={{ fontSize: ".64rem", color: "#617087" }}><strong>{leader.totalAgents}</strong> agents</Typography><Typography sx={{ fontSize: ".64rem", color: "#a15e3e" }}><strong>{leader.exitCount}</strong> exits</Typography></Stack>
                  <Typography noWrap sx={{ fontSize: ".59rem", color: "#7a8798", mt: .55 }}>Leading reason: {leader.reasons[0]?.label ?? "Not available"}</Typography>
                </Button>
              );
            })}
          </Box>
        </Paper>
      )}

      {activeLeader && activeAgent && (
        <Paper variant="outlined" sx={{ mt: 1.2, p: 1.25, borderColor: "#dce5f0", borderRadius: 2.5 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2}>
            <Box sx={{ width: { md: "34%" }, minWidth: 0 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" mb={.8}>
                <Box><Typography sx={{ fontSize: ".76rem", fontWeight: 800 }}>{activeLeader.teamLeader}</Typography><Typography sx={{ fontSize: ".62rem", color: "text.secondary" }}>{activeLeader.totalAgents} agents · {activeLeader.exitCount} recorded exits</Typography></Box>
                <Chip size="small" label={`${leaderAgents.length} agents`} variant="outlined" />
              </Stack>
              <Stack spacing={.6} sx={{ maxHeight: 320, overflowY: "auto", pr: .35 }}>
                {leaderAgents.map((agent) => {
                  const active = agent.recordKey === activeAgent.recordKey;
                  return (
                    <Button key={agent.recordKey} variant={active ? "contained" : "outlined"} onClick={() => setSelectedAgentCallId(agent.recordKey)} sx={{ justifyContent: "space-between", textTransform: "none", textAlign: "left", px: 1, py: .7, boxShadow: "none" }}>
                      <Box sx={{ minWidth: 0 }}><Typography noWrap sx={{ fontSize: ".67rem", fontWeight: 750 }}>{agent.agent}</Typography><Typography noWrap sx={{ fontSize: ".55rem", opacity: .8 }}>{agent.primaryReason}</Typography></Box>
                      <Typography sx={{ fontSize: ".58rem", ml: 1 }}>{agent.tenureDays === null ? "N/A" : `${formatNumber(agent.tenureDays)}d`}</Typography>
                    </Button>
                  );
                })}
              </Stack>
            </Box>
            <Divider orientation="vertical" flexItem sx={{ display: { xs: "none", md: "block" } }} />
            <Box sx={{ flex: 1, minWidth: 0, bgcolor: "#f8fafc", border: "1px solid #e6ebf2", borderRadius: 2, p: 1.2 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} mb={1}>
                <Box><Typography sx={{ fontSize: ".9rem", fontWeight: 800, color: "#2f4057" }}>{activeAgent.agent}</Typography><Typography sx={{ fontSize: ".61rem", color: "text.secondary" }}>{activeAgent.agentId || "Employee ID not available"}</Typography></Box>
                <Button size="small" onClick={() => onSelectRecording(activeAgent.callId)} sx={{ textTransform: "none" }}>Open insight</Button>
              </Stack>
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,1fr)" }, gap: .8 }}>
                <DetailField label="Tenure Days" value={activeAgent.tenureDays === null ? "Not available" : `${formatNumber(activeAgent.tenureDays)} days`} />
                <DetailField label="Last Known Process" value={activeAgent.lastKnownProcess} />
                <DetailField label="Team Leader" value={activeAgent.teamLeader} />
                <DetailField label="Exit Type" value={activeAgent.exitType} />
                <Box sx={{ gridColumn: { sm: "1 / -1" } }}><DetailField label="Reason for Leaving" value={activeAgent.primaryReason} emphasis /></Box>
              </Box>
            </Box>
          </Stack>
        </Paper>
      )}

      {agentDetails.length > 0 && (
        <>
          <Typography sx={{ fontSize: ".8rem", fontWeight: 800, color: "#344256", mt: 1.7, mb: .85 }}>Insights and visualizations</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "repeat(2,1fr)" }, gap: 1 }}>
            <InsightPieCard title="Exit reasons" subtitle="Select a slice to view classified records" data={reasonData} onSelect={setSelectedCategory} />
            <InsightPieCard title="Exit types" subtitle="Workbook exit classification" data={exitTypeData} />
            <InsightPieCard title="Team Leader-wise agent distribution" subtitle="Analysed agents reporting to each TL" data={teamLeaderData} onSelect={selectLeader} />
            <InsightPieCard title="Process-wise agent distribution" subtitle="Last known process and exit volume" data={processData} />
          </Box>
          <Paper variant="outlined" sx={{ mt: 1, p: 1.1, borderColor: "#e0e7ef", borderRadius: 2.5 }}>
            <Typography sx={{ fontSize: ".74rem", fontWeight: 800, color: "#3e4d62" }}>Tenure analysis</Typography><Typography sx={{ fontSize: ".6rem", color: "text.secondary" }}>Distribution across agents with known tenure</Typography>
            <BarChart xAxis={[{ scaleType: "band", data: tenureData.map((item) => item.label) }]} series={[{ data: tenureData.map((item) => item.value), label: "Agents", color: "#6d93bd" }]} height={230} grid={{ horizontal: true }} skipAnimation />
          </Paper>
        </>
      )}

      {reasonData.length > 0 ? (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mt={1.4} mb={.8}><Typography sx={{ fontSize: ".72rem", fontWeight: 700, color: "#48566a" }}>Primary exit reason records</Typography><Typography sx={{ fontSize: ".65rem", color: "#8792a2" }}>Select a category to view agents</Typography></Stack>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(2,1fr)" }, gap: .7 }}>
            {overall.categories.map((item, index) => {
              const color = categoryColor(item.category, index);
              const active = selectedCategory === item.category;
              return (
                <Button key={item.category} disabled={!item.count} onClick={() => setSelectedCategory(item.category)} variant="outlined" sx={{ justifyContent: "flex-start", textTransform: "none", px: 1, py: .65, borderColor: active ? color : "#e2e8f0", bgcolor: active ? `${color}12` : "#fff", color: "#536174" }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: color, mr: 1 }} /><Typography noWrap sx={{ fontSize: ".66rem", flex: 1, textAlign: "left" }}>{item.category}</Typography><Typography sx={{ fontSize: ".62rem" }}>{item.count} · {item.percentage}%</Typography>
                </Button>
              );
            })}
          </Box>
          {selected && (
            <Paper variant="outlined" sx={{ mt: 1, p: 1, borderColor: "#dce5f0", bgcolor: "#fbfcfe" }}>
              <Typography sx={{ fontSize: ".7rem", fontWeight: 750 }}>{selected.category}</Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2,1fr)" }, gap: .6, mt: .8 }}>
                {(selected.agents ?? []).map((agent) => <Button key={agent.callId} variant="outlined" size="small" onClick={() => onSelectRecording(agent.callId)} sx={{ justifyContent: "space-between", textTransform: "none" }}><span>{agent.agent || agent.callerNo || "Caller unavailable"}</span><span>{agent.confidenceScore}%</span></Button>)}
              </Box>
            </Paper>
          )}
        </>
      ) : <EmptyState title="No classified insights yet" message="Charts will appear after evidence-grounded insights are generated." />}

      {topLeader && <Alert severity="info" sx={{ mt: 1.2, py: .35, fontSize: ".68rem" }}><strong>{topLeader.teamLeader}</strong> currently has the highest recorded exit count ({topLeader.exitCount} across {topLeader.totalAgents} agents){topLeader.reasons[0] ? `, most often linked to ${topLeader.reasons[0].label}` : ""}.{earlyExitLeader ? ` ${earlyExitLeader.teamLeader} has the highest observed under-90-day exit share (${earlyExitLeader.earlyExitCount}/${earlyExitLeader.knownTenureCount}).` : ""}</Alert>}
      <Divider sx={{ my: 1.4 }} />
      <Typography variant="caption" color="text.secondary">Agent, Team Leader, process, tenure, and exit-type fields come from the uploaded workbook; the reason for leaving comes from the classified primary exit insight.</Typography>
    </>
  );
}

function SummaryCard({ label, value, accent }: { label: string; value: string | number; accent: string }) {
  return <Paper variant="outlined" sx={{ position: "relative", overflow: "hidden", minHeight: 84, p: 1.3, borderColor: "#e0e7ef", bgcolor: "#f9fbfd", "&::before": { content: '""', position: "absolute", inset: "0 auto 0 0", width: 4, bgcolor: accent } }}><Typography sx={{ fontSize: ".65rem", color: "#657386", mb: .65 }}>{label}</Typography><Typography sx={{ fontSize: "1.35rem", fontWeight: 800, color: "#273447" }}>{value}</Typography></Paper>;
}

function DetailField({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return <Box sx={{ p: .9, minHeight: 58, borderRadius: 1.5, bgcolor: emphasis ? "#eef6ff" : "#fff", border: `1px solid ${emphasis ? "#cfe0f4" : "#e5eaf1"}` }}><Typography sx={{ fontSize: ".57rem", color: "#7a8798", mb: .35 }}>{label}</Typography><Typography sx={{ fontSize: ".7rem", lineHeight: 1.4, fontWeight: emphasis ? 800 : 700, color: "#344256" }}>{value}</Typography></Box>;
}

function InsightPieCard({ title, subtitle, data, onSelect }: { title: string; subtitle: string; data: Array<{ id: string; label: string; value: number; color: string }>; onSelect?: (id: string) => void }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.1, minHeight: 310, borderColor: "#e0e7ef", borderRadius: 2.5, overflow: "hidden" }}>
      <Typography sx={{ fontSize: ".74rem", fontWeight: 800, color: "#3e4d62" }}>{title}</Typography><Typography sx={{ fontSize: ".6rem", color: "text.secondary" }}>{subtitle}</Typography>
      {data.length ? <><PieChart series={[{ data, innerRadius: 45, outerRadius: 82, paddingAngle: 2, cornerRadius: 4, highlightScope: { fade: "global", highlight: "item" } }]} height={205} hideLegend skipAnimation onItemClick={onSelect ? (_, __, item) => onSelect(String(item.id)) : undefined} /><Stack spacing={.35}>{data.slice(0, 5).map((item) => <Stack key={item.id} direction="row" alignItems="center" spacing={.6}><Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: item.color, flex: "0 0 auto" }} /><Typography noWrap title={item.label} sx={{ fontSize: ".59rem", color: "#59677a", flex: 1 }}>{item.label}</Typography><Typography sx={{ fontSize: ".58rem", color: "#7a8798" }}>{item.value}</Typography></Stack>)}</Stack></> : <Typography sx={{ fontSize: ".66rem", color: "text.secondary", mt: 4 }}>No data available.</Typography>}
    </Paper>
  );
}

function toChartData(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, value], index) => ({ id: label, label, value, color: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }));
}

function categoryColor(category: string, fallbackIndex = 0) {
  const categoryIndex = EXIT_CATEGORIES.indexOf(category as (typeof EXIT_CATEGORIES)[number]);
  return CATEGORY_COLORS[categoryIndex >= 0 ? categoryIndex : fallbackIndex % CATEGORY_COLORS.length];
}

const JSON_TOKEN = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function JsonHighlighted({ code }: { code: string }) {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(JSON_TOKEN)) {
    const token = match[0];
    const index = match.index ?? 0;
    if (index > last) nodes.push(code.slice(last, index));
    let color = "#f5b86b"; // numbers
    if (token.startsWith("\"")) color = token.trimEnd().endsWith(":") ? "#b9a6ff" : "#8fdcb4";
    else if (token === "true" || token === "false") color = "#7cc7ff";
    else if (token === "null") color = "#ff8fa3";
    nodes.push(<span key={index} style={{ color }}>{token}</span>);
    last = index + token.length;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return <>{nodes}</>;
}

type JsonSection = "all" | "metadata" | "transcript" | "insight";

function JsonView({ analysis, transcript, recording }: { analysis?: Analysis; transcript?: Transcript; recording?: Recording }) {
  const [section, setSection] = useState<JsonSection>("all");
  const [copied, setCopied] = useState(false);
  if (!analysis && !transcript) return <EmptyState title="No JSON payload" message="Run transcription to inspect its structured output." />;
  const t = HEADER_THEME;
  const payload = { callId: recording?.callId, metadata: recording, transcript, insight: analysis?.insight };
  const sections: Array<{ key: JsonSection; label: string; available: boolean }> = [
    { key: "all", label: "Full payload", available: true },
    { key: "metadata", label: "Metadata", available: Boolean(recording) },
    { key: "transcript", label: "Transcript", available: Boolean(transcript) },
    { key: "insight", label: "Insight", available: Boolean(analysis?.insight) },
  ];
  const active = sections.find((item) => item.key === section && item.available) ? section : "all";
  const shown = active === "all" ? payload : payload[active];
  const code = JSON.stringify(shown, null, 2) ?? "null";
  const lineCount = code.split("\n").length;
  const sizeKb = new Blob([code]).size / 1024;
  const identity = recording?.agent || recording?.callerNo || recording?.callerMasked || "Manual identity review";
  const fileName = `${recording?.callId ?? "payload"}${active === "all" ? "" : `-${active}`}.json`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  };
  const toolButton = { height: 32, px: 1.3, borderRadius: "9px", border: `1px solid ${t.line}`, bgcolor: "#fff", color: t.ink, fontWeight: 750, fontSize: ".7rem", textTransform: "none", whiteSpace: "nowrap", "&:hover": { bgcolor: t.primarySoft } } as const;
  return (
    <>
      <Box sx={{ position: "relative", overflow: "hidden", mb: 1.5, border: `1px solid ${t.line}`, borderRadius: "16px", background: `linear-gradient(180deg, ${t.surface} 0%, #f6f4fe 100%)`, boxShadow: "0 8px 24px rgba(76, 58, 170, .08)" }}>
        <Box aria-hidden sx={{ position: "absolute", top: -70, right: { xs: -160, md: 120 }, width: 360, height: 150, borderRadius: "50%", background: "radial-gradient(closest-side, rgba(150,128,240,.2), rgba(150,128,240,0))", transform: "rotate(-14deg)", pointerEvents: "none" }} />
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.2} flexWrap="wrap" sx={{ position: "relative", px: { xs: 1.4, md: 2 }, py: 1.4 }}>
          <Stack direction="row" alignItems="center" spacing={1.4} sx={{ minWidth: 0 }}>
            <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 10px rgba(92,64,210,.3)" }}>
              <CodeOutlined sx={{ fontSize: 19 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: { xs: "1rem", md: "1.12rem" }, fontWeight: 800, color: t.ink, letterSpacing: "-.01em" }}>Structured JSON output</Typography>
              <Typography sx={{ fontSize: ".66rem", color: t.muted }}>Raw record behind this call, for audits and integrations.</Typography>
            </Box>
          </Stack>
          <Stack direction="row" alignItems="center" spacing={.7} sx={{ px: 1.3, py: .6, borderRadius: 99, bgcolor: t.primarySoft, border: "1px solid #ddd3fb", maxWidth: "100%" }}>
            <PersonOutline sx={{ fontSize: 16, color: t.primaryText }} />
            <Typography noWrap sx={{ fontSize: ".66rem", color: t.muted }}>Agent / Caller No</Typography>
            <Typography noWrap sx={{ fontSize: ".74rem", fontWeight: 800, color: t.primaryText }}>{identity}</Typography>
          </Stack>
        </Stack>
        <Box sx={{ height: "1px", bgcolor: t.line, mx: { xs: 1.4, md: 2 }, opacity: .8 }} />
        <Stack direction="row" alignItems="center" gap={.7} flexWrap="wrap" sx={{ px: { xs: 1.4, md: 2 }, py: 1.2 }}>
          {recording?.callId && <InfoPill label="Call ID" value={recording.callId} />}
          <InfoPill label="Lines" value={lineCount.toLocaleString()} />
          <InfoPill label="Size" value={`${sizeKb.toFixed(1)} KB`} />
          {analysis?.insight.model_name && <InfoPill label="Insight model" value={analysis.insight.model_name} />}
        </Stack>
      </Box>

      <Paper variant="outlined" sx={{ overflow: "hidden", borderColor: "#e4e1f4", borderRadius: "14px", boxShadow: "0 6px 18px rgba(64, 52, 140, .05)" }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} flexWrap="wrap" sx={{ px: 1.4, py: 1, borderBottom: "1px solid #ece9f6", bgcolor: "#fdfcff" }}>
          <Stack direction="row" spacing={.6} flexWrap="wrap" useFlexGap>
            {sections.filter((item) => item.available).map((item) => {
              const selected = item.key === active;
              return (
                <Box
                  key={item.key}
                  component="button"
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSection(item.key)}
                  sx={{ px: 1.2, py: .45, borderRadius: 99, cursor: "pointer", font: "inherit", fontSize: ".66rem", fontWeight: 750, border: "1px solid", borderColor: selected ? "#6c4fe0" : t.line, bgcolor: selected ? "#6c4fe0" : "#fff", color: selected ? "#fff" : "#4b5468", transition: "all .16s ease", "&:hover": { borderColor: "#6c4fe0" } }}
                >
                  {item.label}
                </Box>
              );
            })}
          </Stack>
          <Stack direction="row" spacing={.8}>
            <Button size="small" onClick={copy} startIcon={copied ? <CheckRounded sx={{ fontSize: "16px !important" }} /> : <ContentCopyOutlined sx={{ fontSize: "15px !important" }} />} sx={{ ...toolButton, color: copied ? "#1f9d6e" : t.ink }}>
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button size="small" onClick={download} startIcon={<FileDownloadOutlined sx={{ fontSize: "16px !important" }} />} sx={toolButton}>
              Download .json
            </Button>
          </Stack>
        </Stack>
        <Box
          component="pre"
          sx={{ m: 0, px: 1.8, py: 1.5, bgcolor: "#1b1838", color: "#d9d6f0", fontFamily: "\"JetBrains Mono\", \"Cascadia Code\", Consolas, monospace", fontSize: ".68rem", lineHeight: 1.7, maxHeight: 560, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
        >
          <JsonHighlighted code={code} />
        </Box>
      </Paper>
    </>
  );
}

function TrendCard({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ p: 1, borderRadius: 1.8, bgcolor: "#fff", border: "1px solid #e7ecf2", minWidth: 0 }}>
      <Typography sx={{ fontSize: ".59rem", color: "#7a8797", mb: .45 }}>{label}</Typography>
      <Typography noWrap title={value} sx={{ fontSize: ".72rem", fontWeight: 750, color: "#344256" }}>{value}</Typography>
    </Box>
  );
}

function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))[0];
}

function formatBreakdown(values: Array<{ label: string; count: number }>) {
  return values.length ? values.slice(0, 3).map((value) => `${value.label} (${value.count})`).join(" Â· ") : "Not available";
}

function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <Box sx={{ minHeight: 500, display: "grid", placeItems: "center", textAlign: "center" }}>
      <Box><PieChartOutline sx={{ fontSize: 44, color: "#9fb4d7" }} /><Typography variant="h6" mt={1}>{title}</Typography><Typography variant="body2" color="text.secondary" mt={.7}>{message}</Typography></Box>
    </Box>
  );
}

function capitalize(value: string) { return value ? value[0].toUpperCase() + value.slice(1) : "—"; }

const HEADER_THEME = {
  ink: "#17163f",
  muted: "#5d6478",
  line: "#dcd8f3",
  primary: "#6c4fe0",
  primarySoft: "#ece7fd",
  primaryText: "#3a20b8",
  surface: "#fbfaff",
};

function ExportBadge({ color, round = false, children }: { color: string; round?: boolean; children: React.ReactNode }) {
  return (
    <Box component="span" sx={{ width: 20, height: 20, borderRadius: round ? "50%" : "5px", bgcolor: color, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 2px rgba(0,0,0,.18)", "& svg": { fontSize: 13 } }}>
      {children}
    </Box>
  );
}

function OverallHeader({ classifiedCount, datasetId, excelUrl, exportingPdf, exportingPpt, onPdf, onPpt, onRefresh, filter }: {
  classifiedCount: number;
  datasetId?: string;
  excelUrl: string;
  exportingPdf: boolean;
  exportingPpt: boolean;
  onPdf: () => void;
  onPpt: () => void;
  onRefresh: () => void;
  filter?: React.ReactNode;
}) {
  const t = HEADER_THEME;
  const exportButton = {
    px: 1.6,
    py: .7,
    gap: .4,
    fontSize: ".74rem",
    fontWeight: 750,
    color: t.ink,
    whiteSpace: "nowrap",
    textTransform: "none",
    borderColor: `${t.line} !important`,
    bgcolor: "#fff",
    "&:hover": { bgcolor: t.primarySoft },
  } as const;
  return (
    <Box
      sx={{
        position: "relative",
        overflow: "hidden",
        mb: 1.6,
        border: `1px solid ${t.line}`,
        borderRadius: "16px",
        background: `linear-gradient(180deg, ${t.surface} 0%, #f6f4fe 100%)`,
        boxShadow: "0 8px 24px rgba(76, 58, 170, .08)",
      }}
    >
      {/* Soft decorative wave behind the top row */}
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          top: -70,
          right: { xs: -160, md: 90 },
          width: 360,
          height: 150,
          borderRadius: "50%",
          background: "radial-gradient(closest-side, rgba(150,128,240,.22), rgba(150,128,240,0))",
          transform: "rotate(-14deg)",
          pointerEvents: "none",
        }}
      />
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.2} sx={{ position: "relative", px: { xs: 1.4, md: 2 }, py: 1.4 }}>
        <Stack direction="row" alignItems="center" sx={{ minWidth: 0, gap: { xs: 1, md: 1.6 } }}>
          <Box sx={{ width: 34, height: 34, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 10px rgba(92,64,210,.3)" }}>
            <AssessmentOutlined sx={{ fontSize: 19 }} />
          </Box>
          <Typography noWrap sx={{ fontSize: { xs: "1.05rem", md: "1.2rem" }, fontWeight: 800, color: t.ink, letterSpacing: "-.01em" }}>Overall Insights</Typography>
          <Box sx={{ width: "1px", alignSelf: "stretch", my: .4, bgcolor: t.line, display: { xs: "none", sm: "block" } }} />
          <Box sx={{ px: 1.4, py: .55, borderRadius: 99, bgcolor: t.primarySoft, border: "1px solid #ddd3fb", color: t.primaryText, fontWeight: 750, fontSize: ".74rem", whiteSpace: "nowrap" }}>
            {classifiedCount} classified record{classifiedCount === 1 ? "" : "s"}
          </Box>
        </Stack>
        <Button
          onClick={onRefresh}
          startIcon={<Refresh sx={{ fontSize: "18px !important" }} />}
          sx={{ flexShrink: 0, px: 1.8, py: .7, borderRadius: "10px", border: `1px solid ${t.line}`, bgcolor: "rgba(255,255,255,.75)", color: t.ink, fontWeight: 750, fontSize: ".74rem", textTransform: "none", whiteSpace: "nowrap", "&:hover": { bgcolor: "#fff", borderColor: "#c6bdf0" } }}
        >
          Refresh analytics
        </Button>
      </Stack>
      <Box sx={{ height: "1px", bgcolor: t.line, mx: { xs: 1.4, md: 2 }, opacity: .8 }} />
      {(filter || datasetId) && (
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          gap={1.2}
          flexWrap="wrap"
          sx={{
            position: "relative",
            px: { xs: 1.4, md: 2 },
            pt: 1.4,
            "& .MuiOutlinedInput-root": { height: "38px !important", borderRadius: "10px", bgcolor: "#fff", fontSize: ".76rem !important" },
            "& .MuiOutlinedInput-notchedOutline": { borderColor: t.line },
            "& .MuiInputLabel-root": { fontSize: ".74rem !important" },
          }}
        >
          <Box sx={{ minWidth: { xs: "100%", sm: 240 } , "& .MuiTextField-root": { width: "100%" } }}>{filter}</Box>
          {datasetId && (
            <Stack direction="row" alignItems="center" spacing={1.4} sx={{ ml: "auto" }}>
              <Typography sx={{ fontSize: ".7rem", fontWeight: 800, color: t.muted, textTransform: "uppercase", letterSpacing: ".04em" }}>Download</Typography>
              <ButtonGroup variant="outlined" sx={{ borderRadius: "10px", overflow: "hidden", boxShadow: "0 1px 2px rgba(40,30,110,.05)" }}>
                <Button href={excelUrl} startIcon={<ExportBadge color="#1d7a45"><TableChartOutlined /></ExportBadge>} sx={exportButton}>Excel</Button>
                <Button disabled={exportingPdf} onClick={onPdf} startIcon={<ExportBadge color="#d93a2b"><PictureAsPdfOutlined /></ExportBadge>} sx={exportButton}>{exportingPdf ? "Preparing…" : "PDF"}</Button>
                <Button disabled={exportingPpt} onClick={onPpt} startIcon={<ExportBadge color="#e8602c" round><SlideshowOutlined /></ExportBadge>} sx={exportButton}>{exportingPpt ? "Preparing…" : "PPT"}</Button>
              </ButtonGroup>
            </Stack>
          )}
        </Stack>
      )}
      {/* Accent bars that line up with the three summary cards below */}
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1, px: { xs: 1.4, md: 2 }, pt: 1.6, pb: 1.6 }}>
        {["#6c4fe0", "#22c7a1", "#f5b82e"].map((color) => (
          <Box key={color} sx={{ height: 6, borderRadius: 99, bgcolor: color }} />
        ))}
      </Box>
    </Box>
  );
}

function ReasonPanel({ title, caption, accent, total, totalLabel, children }: { title: string; caption: string; accent: string; total: number; totalLabel: string; children: React.ReactNode }) {
  return (
    <Paper
      variant="outlined"
      sx={{ position: "relative", overflow: "hidden", p: 1.3, pt: 1.45, height: "100%", borderColor: "#e4e1f4", borderRadius: "14px", bgcolor: "#fdfcff", boxShadow: "0 6px 18px rgba(64, 52, 140, .05)" }}
    >
      <Box sx={{ position: "absolute", inset: "0 0 auto 0", height: 4, bgcolor: accent }} />
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} mb={1.1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: ".8rem", fontWeight: 800, color: "#17163f" }}>{title}</Typography>
          <Typography sx={{ fontSize: ".62rem", color: "#7d8597", mt: .25 }}>{caption}</Typography>
        </Box>
        <Box sx={{ flexShrink: 0, textAlign: "right", px: 1.1, py: .45, borderRadius: "10px", bgcolor: `${accent}14`, border: `1px solid ${accent}33` }}>
          <Typography sx={{ fontSize: ".9rem", lineHeight: 1.1, fontWeight: 800, color: "#17163f" }}>{total}</Typography>
          <Typography sx={{ fontSize: ".55rem", color: "#6b7385", textTransform: "uppercase", letterSpacing: ".04em" }}>{totalLabel}</Typography>
        </Box>
      </Stack>
      <Stack spacing={.7}>{children}</Stack>
    </Paper>
  );
}

function ReasonRow({ category, count, percentage, color, selected = false, onClick }: { category: string; count: number; percentage: number; color: string; selected?: boolean; onClick?: () => void }) {
  const active = count > 0;
  return (
    <Box
      component={onClick ? "button" : "div"}
      type={onClick ? "button" : undefined}
      aria-pressed={onClick ? selected : undefined}
      onClick={onClick}
      sx={{
        display: "block",
        width: "100%",
        py: .75,
        px: 1.1,
        border: "1px solid",
        borderColor: selected ? color : "#e9e7f3",
        borderRadius: "10px",
        bgcolor: selected ? `${color}12` : "#fff",
        boxShadow: selected ? `0 4px 12px ${color}1f` : "0 1px 4px rgba(55, 73, 96, .04)",
        font: "inherit",
        textAlign: "left",
        opacity: active ? 1 : .55,
        cursor: onClick ? "pointer" : "default",
        transition: "border-color .16s ease, background-color .16s ease, box-shadow .16s ease",
        "&:hover": onClick ? { borderColor: color, bgcolor: `${color}0d` } : undefined,
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1}>
        <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: color, boxShadow: `0 0 0 3px ${color}22`, flex: "0 0 auto" }} />
        <Typography noWrap title={category} sx={{ fontSize: ".69rem", color: "#3f4a5c", flex: 1, minWidth: 0 }}>{category}</Typography>
        <Typography sx={{ fontSize: ".68rem", fontWeight: 750, color: "#17163f", flexShrink: 0 }}>{count}</Typography>
        <Typography sx={{ fontSize: ".62rem", color: "#7d8597", width: 40, textAlign: "right", flexShrink: 0 }}>{percentage}%</Typography>
      </Stack>
      <Box sx={{ mt: .55, ml: 2.25, height: 4, borderRadius: 99, bgcolor: "#f0eef8", overflow: "hidden" }}>
        <Box sx={{ width: `${Math.min(100, Math.max(0, percentage))}%`, height: "100%", borderRadius: 99, bgcolor: color }} />
      </Box>
    </Box>
  );
}

const SECTION_STORAGE_KEY = "overall-insights-sections";
const OVERALL_SECTIONS = ["snapshot", "chart", "reasons", "agents", "records"];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function CollapsibleSection({ title, subtitle, accent, badge, open, onToggle, onClose, children }: {
  title: string;
  subtitle?: string;
  accent: string;
  badge?: string;
  open: boolean;
  onToggle: () => void;
  onClose?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Paper variant="outlined" sx={{ mt: 1.1, overflow: "hidden", borderColor: "#e4e1f4", borderRadius: "14px", bgcolor: "#fff", boxShadow: "0 6px 18px rgba(64, 52, 140, .05)" }}>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1.1}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); } }}
        sx={{ px: 1.4, py: 1.05, cursor: "pointer", userSelect: "none", bgcolor: open ? "#fdfcff" : "#fff", borderBottom: open ? "1px solid #ece9f6" : "1px solid transparent", "&:hover": { bgcolor: "#faf9ff" }, "&:focus-visible": { outline: "2px solid #6c4fe0", outlineOffset: -2 } }}
      >
        <Box sx={{ width: 4, height: 22, borderRadius: 99, bgcolor: accent, flexShrink: 0 }} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography noWrap sx={{ fontSize: ".78rem", fontWeight: 800, color: "#17163f" }}>{title}</Typography>
          {subtitle && <Typography noWrap sx={{ fontSize: ".6rem", color: "#7d8597" }}>{subtitle}</Typography>}
        </Box>
        {badge && <Box sx={{ px: 1, py: .25, borderRadius: 99, bgcolor: "#ece7fd", color: "#3a20b8", fontSize: ".6rem", fontWeight: 750, whiteSpace: "nowrap", flexShrink: 0 }}>{badge}</Box>}
        {onClose && (
          <IconButton size="small" aria-label={`Close ${title}`} onClick={(event) => { event.stopPropagation(); onClose(); }} sx={{ p: .4, color: "#7d8597" }}>
            <Close sx={{ fontSize: 16 }} />
          </IconButton>
        )}
        <Box sx={{ width: 26, height: 26, flexShrink: 0, borderRadius: "8px", display: "grid", placeItems: "center", border: "1px solid #e4e1f4", bgcolor: "#fff", color: "#3a20b8" }}>
          <ExpandMore sx={{ fontSize: 18, transition: "transform .2s ease", transform: open ? "rotate(180deg)" : "none" }} />
        </Box>
      </Stack>
      <Collapse in={open} timeout="auto" unmountOnExit>
        <Box sx={{ p: 1.3 }}>{children}</Box>
      </Collapse>
    </Paper>
  );
}
