"use client";

import {
  AccountTreeOutlined,
  ArrowBack,
  ArrowForward,
  BadgeOutlined,
  Check,
  CheckCircle,
  CloudUploadOutlined,
  DashboardOutlined,
  Download,
  ErrorOutline,
  EventOutlined,
  ChevronLeft,
  Close,
  ChevronRight,
  ExpandMore,
  GraphicEq,
  GroupsOutlined,
  HeadsetMicOutlined,
  HelpOutline,
  HistoryOutlined,
  HourglassBottomOutlined,
  InfoOutlined,
  PeopleAltOutlined,
  PictureAsPdfOutlined,
  QuestionAnswerOutlined,
  RestartAlt,
  Search,
  SlideshowOutlined,
  TableChartOutlined,
  TimerOutlined,
  WarningAmberRounded,
  WorkOutline,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Drawer,
  IconButton,
  InputAdornment,
  LinearProgress,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  analyseWorkbook,
  getAnalyses,
  getJob,
  getLatestDataset,
  getOverall,
  overallExportUrl,
  retrieveRecording,
  startProcessing,
} from "@/lib/api";
import { ALL_DATES, callDaySpan, filterOverallByDate, inRange, isAllDates, toDay, callDay, type DateRange } from "@/lib/dateFilter";
import { reasonColor, secondaryReasonOf } from "@/lib/reasons";
import { buildOverallDetails, median, NOT_IN_ROSTER, type OverallAgentDetail } from "@/lib/overallDetails";
import { downloadOverallInsightsPdf } from "@/lib/overallPdf";
import { countValues, downloadOverallInsightsPptx } from "@/lib/overallPpt";
import type { Analysis, Dataset, Overall, Recording } from "@/lib/types";
import { C, EmployeeDrawer, describeDays, subtitle } from "./EmployeeDrawer";

// ---------- Settings ----------

const EARLY_EXIT_DAYS = 90;
// Calls shorter than this are skipped: they are too short to hold an interview.
const MIN_CALL_SECONDS = 20;
const NOT_CLEAR = new Set(["Inconclusive", "Not analysed"]);
// Same defaults as the admin page; HR users never see these settings.
const PROCESSING_DEFAULTS = {
  transcriptionProvider: "gemini",
  transcriptionModel: "gemini-3.5-transcribe",
  analysisProvider: "gemini",
  analysisModel: "gemini-3.8-flash",
  language: "Auto-detect",
  force: false,
};

const T = {
  ...C,
  rail: "linear-gradient(180deg, #2b1c74 0%, #1d1356 100%)",
  railText: "rgba(255,255,255,.72)",
  success: "#2e8b57",
  successSoft: "#eaf7ef",
  warning: "#b7791f",
  warningSoft: "#fdf5e7",
  shadow: "0 1px 2px rgba(23,22,63,.04), 0 6px 20px rgba(40,30,110,.06)",
};

const STEPS = [
  { label: "Upload files", hint: "Add your Excel files" },
  { label: "Check your data", hint: "Vibe analyses the calls" },
  { label: "Choose analysis", hint: "Pick what you want to see" },
  { label: "View results", hint: "Read, share and download" },
];

type Category = "overview" | "teamLeader" | "assistantManager" | "process" | "early" | "employees";
const CATEGORIES: Array<{ id: Category; group: string; title: string; tab: string; text: string; icon: React.ReactNode; tint: string }> = [
  { id: "overview", group: "The big picture", title: "Overall summary", tab: "Summary", text: "Key numbers and the main findings on one page.", icon: <DashboardOutlined />, tint: "#6c4fe0" },
  { id: "teamLeader", group: "By team", title: "By Team Leader", tab: "Team Leader", text: "How many people left each Team Leader's team, and why.", icon: <GroupsOutlined />, tint: "#2f7fb5" },
  { id: "assistantManager", group: "By team", title: "By Assistant Manager", tab: "Asst. Manager", text: "Exits under each Assistant Manager.", icon: <AccountTreeOutlined />, tint: "#2f7fb5" },
  { id: "process", group: "By team", title: "By process", tab: "Process", text: "Exits in each process or client.", icon: <WorkOutline />, tint: "#2f7fb5" },
  { id: "early", group: "People", title: "Early leavers", tab: "Early leavers", text: `People who left within ${EARLY_EXIT_DAYS} days of joining.`, icon: <HourglassBottomOutlined />, tint: "#c0562f" },
  { id: "employees", group: "People", title: "Employee details", tab: "Employees", text: "Find a person, read what they said and listen to the call.", icon: <BadgeOutlined />, tint: "#c0562f" },
];

type Progress = { total: number; done: number; failed: number; current?: string; running: boolean; finished: boolean; stopped: boolean; startedAt: number };
const IDLE: Progress = { total: 0, done: 0, failed: 0, running: false, finished: false, stopped: false, startedAt: 0 };
type Details = ReturnType<typeof buildOverallDetails>;
/** Secondary reason by call ID, for the employee tables. */
const SecondaryContext = createContext<Map<string, string | undefined>>(new Map());
/** The people behind a chart slice, shown in a side panel. */
type RecordsRequest = { reason: string; scope: string; agents: OverallAgentDetail[]; base: number };
const RecordsContext = createContext<(request: RecordsRequest) => void>(() => undefined);

// ---------- Processing helpers ----------

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

async function processCall(datasetId: string, callId: string) {
  await retrieveRecording(datasetId, callId);
  for (const action of ["transcribe", "analyse"] as const) {
    let job = await startProcessing(datasetId, callId, { ...PROCESSING_DEFAULTS, action });
    const started = Date.now();
    while (job.status === "queued" || job.status === "running") {
      if (Date.now() - started > 15 * 60_000) throw new Error("This call took too long to process.");
      await sleep(1500);
      job = await getJob(job.id);
    }
    if (job.status === "failed") throw new Error(job.error ?? "Processing failed.");
  }
}

function splitCalls(dataset: Dataset, analyses: Analysis[]) {
  const done = new Set(analyses.map((item) => item.callId));
  const withAudio = dataset.recordings.filter((row) => row.hasRecording);
  const notDone = withAudio.filter((row) => !done.has(row.callId));
  const isShort = (row: Recording) => typeof row.durationSeconds === "number" && row.durationSeconds < MIN_CALL_SECONDS;
  return {
    withAudio: withAudio.length,
    analysed: withAudio.length - notDone.length,
    pending: notDone.filter((row) => !isShort(row)),
    tooShort: notDone.filter(isShort).length,
  };
}

function callName(row: Recording) {
  return row.overallAgent || row.agent || row.callerMasked || "a call";
}

// ---------- Page ----------

export function HrWizard() {
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [existing, setExisting] = useState<Dataset | null>();
  const [callingFile, setCallingFile] = useState<File>();
  const [exitFile, setExitFile] = useState<File>();
  const [busy, setBusy] = useState<"upload" | "saved">();
  const [error, setError] = useState<string>();
  const [dataset, setDataset] = useState<Dataset>();
  const [analyses, setAnalyses] = useState<Analysis[]>([]);
  const [overall, setOverall] = useState<Overall>();
  const [progress, setProgress] = useState<Progress>(IDLE);
  const [category, setCategory] = useState<Category>("overview");
  const [range, setRange] = useState<DateRange>(ALL_DATES);
  const stopRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getLatestDataset().then(({ dataset: latest }) => setExisting(latest)).catch(() => setExisting(null));
    return () => { stopRef.current = true; };
  }, []);

  // Warn before closing the tab while calls are still being analysed.
  useEffect(() => {
    if (!progress.running) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [progress.running]);

  const details = useMemo(
    () => (dataset && overall ? buildOverallDetails(analyses, overall, dataset.recordings, dataset.workforce ?? []) : undefined),
    [analyses, dataset, overall],
  );
  const calls = useMemo(() => (dataset ? splitCalls(dataset, analyses) : undefined), [analyses, dataset]);
  // Results for the chosen call dates. With "All dates" these are the same objects as above.
  const shownOverall = useMemo(
    () => (dataset && overall ? filterOverallByDate(overall, dataset.recordings, analyses, range) : undefined),
    [analyses, dataset, overall, range],
  );
  const shownDetails = useMemo(() => {
    if (!dataset || !shownOverall) return undefined;
    if (shownOverall === overall) return details;
    // buildOverallDetails falls back to every analysis when given no people, so skip it for an empty range.
    if (!shownOverall.classifiedAgents) return undefined;
    return buildOverallDetails(analyses, shownOverall, dataset.recordings, dataset.workforce ?? []);
  }, [analyses, dataset, details, overall, shownOverall]);

  const goTo = (next: number) => {
    setStep(next);
    setReached((current) => Math.max(current, next));
    scrollRef.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  };

  const reload = useCallback(async (target: Dataset) => {
    const [nextAnalyses, nextOverall] = await Promise.all([getAnalyses(target.id), getOverall(target.id)]);
    setAnalyses(nextAnalyses);
    setOverall(nextOverall);
    return nextAnalyses;
  }, []);

  const processPending = useCallback(async (target: Dataset, pending: Recording[]) => {
    if (!pending.length) return;
    stopRef.current = false;
    setProgress({ ...IDLE, total: pending.length, running: true, startedAt: Date.now() });
    const queue = [...pending];
    let sinceRefresh = 0;
    const worker = async () => {
      while (queue.length && !stopRef.current) {
        const row = queue.shift() as Recording;
        setProgress((current) => ({ ...current, current: callName(row) }));
        let ok = true;
        try {
          await processCall(target.id, row.callId);
        } catch {
          ok = false;
        }
        setProgress((current) => ({ ...current, done: current.done + (ok ? 1 : 0), failed: current.failed + (ok ? 0 : 1) }));
        sinceRefresh += 1;
        if (sinceRefresh >= 5) {
          sinceRefresh = 0;
          await reload(target).catch(() => undefined);
        }
      }
    };
    await Promise.all([worker(), worker()]);
    await reload(target).catch(() => undefined);
    setProgress((current) => ({ ...current, running: false, finished: true, stopped: stopRef.current, current: undefined }));
  }, [reload]);

  const openDataset = async (target: Dataset, autoProcess: boolean) => {
    setDataset(target);
    setProgress(IDLE);
    const loaded = await reload(target);
    goTo(1);
    if (autoProcess) void processPending(target, splitCalls(target, loaded).pending);
  };

  const upload = async () => {
    if (!callingFile) return;
    setBusy("upload");
    setError(undefined);
    try {
      await openDataset(await analyseWorkbook(callingFile, exitFile), true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The files could not be read. Please check they are the right Excel files.");
    } finally {
      setBusy(undefined);
    }
  };

  const useSaved = async () => {
    if (!existing) return;
    setBusy("saved");
    setError(undefined);
    try {
      await openDataset(existing, false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The saved data could not be loaded.");
    } finally {
      setBusy(undefined);
    }
  };

  const startOver = () => {
    stopRef.current = true;
    setDataset(undefined);
    setAnalyses([]);
    setOverall(undefined);
    setCallingFile(undefined);
    setExitFile(undefined);
    setProgress(IDLE);
    setError(undefined);
    setRange(ALL_DATES);
    setReached(0);
    setStep(0);
    getLatestDataset().then(({ dataset: latest }) => setExisting(latest)).catch(() => undefined);
  };

  // Once both files are added, start the upload automatically (once per pair of files).
  const autoStarted = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (step !== 0 || !callingFile || !exitFile || busy) return;
    const key = [callingFile.name, callingFile.size, callingFile.lastModified, exitFile.name, exitFile.size, exitFile.lastModified].join("|");
    if (autoStarted.current === key) return;
    const timer = window.setTimeout(() => {
      autoStarted.current = key;
      void upload();
    }, 900);
    return () => window.clearTimeout(timer);
    // upload reads the same files listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, callingFile, exitFile, busy]);
  const pickCalling = (file?: File) => { if (!file) autoStarted.current = undefined; setCallingFile(file); };
  const pickExit = (file?: File) => { if (!file) autoStarted.current = undefined; setExitFile(file); };

  const canVisit = (index: number) => index <= reached && (index === 0 || Boolean(dataset));
  const classified = details?.agents.length ?? 0;

  return (
    <Box sx={{ minHeight: "100vh", height: { md: "100vh" }, overflow: { md: "hidden" }, bgcolor: T.page, display: "flex" }}>
      <StepRail step={step} canVisit={canVisit} onGo={goTo} dataset={dataset} progress={progress} onStartOver={startOver} />

      <Box sx={{ flex: 1, minWidth: 0, height: { md: "100vh" }, display: "flex", flexDirection: "column", overflowX: "clip" }}>
        <MobileHeader step={step} progress={progress} onStartOver={step > 0 ? startOver : undefined} />

        <Box ref={scrollRef} sx={{ flex: 1, minHeight: 0, overflowY: { md: "auto" } }}>
        <Box component="main" sx={{ width: "100%", maxWidth: 1180, mx: "auto", px: { xs: 2, md: 3.5, xl: 4.5 }, pt: { xs: 2.5, md: 2.2 }, pb: 2.5 }}>
          {error && <Alert severity="error" onClose={() => setError(undefined)} sx={{ mb: 2.5, borderRadius: "12px" }}>{error}</Alert>}

          {step === 0 && (
            <UploadStep
              callingFile={callingFile}
              exitFile={exitFile}
              onCallingFile={pickCalling}
              onExitFile={pickExit}
              onError={setError}
              existing={existing}
              busy={busy}
              onUseSaved={useSaved}
            />
          )}
          {step === 1 && dataset && calls && (
            <DataStep
              dataset={dataset}
              calls={calls}
              details={details}
              progress={progress}
              onProcess={() => void processPending(dataset, calls.pending)}
              onStop={() => { stopRef.current = true; }}
            />
          )}
          {step === 2 && <ChooseStep value={category} onChange={setCategory} details={details} onPick={() => goTo(3)} />}
          {step === 3 && dataset && shownOverall && details && (
            <ResultsStep category={category} onCategory={setCategory} dataset={dataset} overall={shownOverall} details={shownDetails} analyses={analyses}
              range={range} onRange={setRange} allAgents={details.agents} />
          )}
        </Box>
        </Box>

        <ActionBar
          back={step > 0 && step < 3 ? { label: "Back", onClick: () => goTo(step - 1) } : step === 3 ? { label: "Choose a different analysis", onClick: () => goTo(2) } : undefined}
          note={
            step === 0 ? (busy === "upload" ? "Reading your files. This takes a few seconds…" : callingFile && exitFile ? "Both files added. Starting automatically…" : callingFile ? "Add the employee exit list and Vibe starts automatically, or continue with just this file." : "Add both files and Vibe starts automatically.")
              : step === 1 && progress.running ? "Calls are still being analysed. You can continue; results will update."
                : undefined
          }
          primary={
            step === 0 ? { label: busy === "upload" ? "Reading your files…" : "Upload and continue", onClick: upload, disabled: !callingFile || Boolean(busy), loading: busy === "upload" }
              : step === 1 ? { label: "Next: choose analysis", short: "Next", onClick: () => goTo(2), disabled: classified === 0 }
                : step === 2 ? { label: "Show results", onClick: () => goTo(3), disabled: classified === 0 }
                  : { label: "Start a new analysis", short: "New analysis", onClick: startOver, icon: <RestartAlt />, quiet: true }
          }
        />
      </Box>
    </Box>
  );
}

// ---------- Shell ----------

function StepRail({ step, canVisit, onGo, dataset, progress, onStartOver }: {
  step: number; canVisit: (index: number) => boolean; onGo: (index: number) => void; dataset?: Dataset; progress: Progress; onStartOver: () => void;
}) {
  return (
    <Box component="aside" sx={{ display: { xs: "none", md: "flex" }, flexDirection: "column", width: 268, flexShrink: 0, background: T.rail, color: "#fff", position: "sticky", top: 0, height: "100vh", overflowY: "auto", px: 2.75, py: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1.4} sx={{ mb: 4 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: "12px", display: "grid", placeItems: "center", bgcolor: "rgba(255,255,255,.14)", border: "1px solid rgba(255,255,255,.18)" }}>
          <GraphicEq sx={{ fontSize: 22 }} />
        </Box>
        <Box>
          <Typography sx={{ fontWeight: 800, fontSize: "1.15rem", lineHeight: 1.1 }}>Vibe</Typography>
          <Typography sx={{ fontSize: ".74rem", color: T.railText }}>Exit Insights for HR</Typography>
        </Box>
      </Stack>

      <Typography sx={{ fontSize: ".7rem", fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: "rgba(255,255,255,.5)", mb: 1.5 }}>Your progress</Typography>
      <Box component="nav" aria-label="Steps">
        {STEPS.map((item, index) => {
          const done = index < step;
          const current = index === step;
          const enabled = canVisit(index) && !current;
          return (
            <Box key={item.label} sx={{ position: "relative", pb: index < STEPS.length - 1 ? 2.2 : 0 }}>
              {index < STEPS.length - 1 && (
                <Box sx={{ position: "absolute", left: 15, top: 36, bottom: 4, width: 2, borderRadius: 1, bgcolor: done ? "#9f8cf5" : "rgba(255,255,255,.14)" }} />
              )}
              <Box
                component="button"
                type="button"
                disabled={!enabled}
                onClick={() => onGo(index)}
                aria-current={current ? "step" : undefined}
                sx={{ all: "unset", display: "flex", gap: 1.6, alignItems: "flex-start", width: "100%", cursor: enabled ? "pointer" : "default", borderRadius: "10px", "&:focus-visible": { outline: "2px solid #c9bdfc", outlineOffset: 4 } }}
              >
                <Box sx={{
                  width: 32, height: 32, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center", fontWeight: 800, fontSize: ".85rem",
                  bgcolor: done ? "#9f8cf5" : current ? "#fff" : "transparent", color: current ? T.primaryDark : "#fff",
                  border: done || current ? "none" : "2px solid rgba(255,255,255,.28)", boxShadow: current ? "0 0 0 5px rgba(255,255,255,.14)" : "none",
                }}>
                  {done ? <Check sx={{ fontSize: 18 }} /> : index + 1}
                </Box>
                <Box sx={{ pt: .3 }}>
                  <Typography sx={{ fontWeight: current ? 800 : 600, fontSize: ".92rem", color: current || done ? "#fff" : "rgba(255,255,255,.7)" }}>{item.label}</Typography>
                  <Typography sx={{ fontSize: ".76rem", color: "rgba(255,255,255,.55)" }}>{item.hint}</Typography>
                </Box>
              </Box>
            </Box>
          );
        })}
      </Box>

      <Box sx={{ mt: "auto" }}>
        {dataset && (
          <Box sx={{ p: 1.8, borderRadius: "14px", bgcolor: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.12)", mb: 1.5 }}>
            <Typography sx={{ fontSize: ".7rem", color: "rgba(255,255,255,.55)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" }}>Working on</Typography>
            <Typography sx={{ fontSize: ".86rem", fontWeight: 700, mt: .4, overflowWrap: "anywhere" }}>{dataset.name.replace(/\.xlsx?$/i, "")}</Typography>
            <Typography sx={{ fontSize: ".76rem", color: T.railText }}>{dataset.recordings.length} calls{dataset.workforce?.length ? ` · ${dataset.workforce.length} employees` : ""}</Typography>
            {progress.running && (
              <Box sx={{ mt: 1.2 }}>
                <LinearProgress variant="determinate" value={(progress.done + progress.failed) * 100 / Math.max(1, progress.total)}
                  sx={{ height: 6, borderRadius: 3, bgcolor: "rgba(255,255,255,.15)", "& .MuiLinearProgress-bar": { bgcolor: "#c9bdfc", borderRadius: 3 } }} />
                <Typography sx={{ fontSize: ".72rem", color: T.railText, mt: .6 }}>Analysing calls · {progress.done + progress.failed} of {progress.total}</Typography>
              </Box>
            )}
          </Box>
        )}
        {step > 0 && (
          <Button fullWidth startIcon={<RestartAlt />} onClick={onStartOver} sx={{ color: "#fff", justifyContent: "flex-start", px: 1.5, bgcolor: "rgba(255,255,255,.06)", "&:hover": { bgcolor: "rgba(255,255,255,.12)" } }}>
            Start over
          </Button>
        )}
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 2, color: "rgba(255,255,255,.55)" }}>
          <HelpOutline sx={{ fontSize: 16, mt: .2 }} />
          <Typography sx={{ fontSize: ".72rem", lineHeight: 1.5 }}>Each step tells you what to do. You can go back to an earlier step at any time.</Typography>
        </Stack>
      </Box>
    </Box>
  );
}

function MobileHeader({ step, progress, onStartOver }: { step: number; progress: Progress; onStartOver?: () => void }) {
  return (
    <Box component="header" sx={{ display: { xs: "block", md: "none" }, bgcolor: "#fff", borderBottom: `1px solid ${T.line}`, position: "sticky", top: 0, zIndex: 10, px: 2, pt: 1.4, pb: 1.2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Stack direction="row" alignItems="center" spacing={1}>
          <Box sx={{ width: 30, height: 30, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #4b31c4)" }}>
            <GraphicEq sx={{ fontSize: 18 }} />
          </Box>
          <Typography sx={{ fontWeight: 800, color: T.ink }}>Vibe</Typography>
        </Stack>
        {onStartOver && <Button size="small" startIcon={<RestartAlt />} onClick={onStartOver} sx={{ color: T.muted }}>Start over</Button>}
      </Stack>
      <Stack direction="row" spacing={.6} sx={{ mt: 1.2 }}>
        {STEPS.map((item, index) => (
          <Box key={item.label} sx={{ flex: 1, height: 5, borderRadius: 3, bgcolor: index <= step ? T.primary : T.track }} />
        ))}
      </Stack>
      <Typography sx={{ mt: .8, fontSize: ".76rem", color: T.muted }}>
        Step {step + 1} of {STEPS.length} · <b style={{ color: T.ink }}>{STEPS[step].label}</b>
        {progress.running && ` · analysing ${progress.done + progress.failed}/${progress.total}`}
      </Typography>
    </Box>
  );
}

type Action = { label: string; short?: string; onClick: () => void; disabled?: boolean; loading?: boolean; icon?: React.ReactNode; quiet?: boolean };

function ActionBar({ back, primary, note }: { back?: { label: string; onClick: () => void }; primary: Action; note?: string }) {
  return (
    <Box sx={{ position: { xs: "sticky", md: "static" }, bottom: 0, zIndex: 9, flexShrink: 0, bgcolor: "rgba(255,255,255,.94)", backdropFilter: "blur(8px)", borderTop: `1px solid ${T.line}` }}>
      <Stack direction="row" alignItems="center" gap={2} sx={{ maxWidth: 1180, mx: "auto", px: { xs: 2, md: 3.5, xl: 4.5 }, py: 1.2 }}>
        {back ? (
          <Button startIcon={<ArrowBack />} onClick={back.onClick} sx={{ color: T.muted, flexShrink: 0 }}>
            <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>{back.label}</Box>
            <Box component="span" sx={{ display: { xs: "inline", sm: "none" } }}>Back</Box>
          </Button>
        ) : <span />}
        <Typography sx={{ flex: 1, textAlign: "right", fontSize: ".8rem", color: T.muted, display: { xs: "none", sm: "block" } }}>{note}</Typography>
        <Button
          variant={primary.quiet ? "outlined" : "contained"}
          size="large"
          onClick={primary.onClick}
          disabled={primary.disabled}
          startIcon={primary.icon}
          endIcon={primary.icon ? undefined : primary.loading ? <CircularProgress size={16} color="inherit" /> : <ArrowForward />}
          sx={{ px: { xs: 2.2, sm: 3 }, minHeight: 44, flexShrink: 0, ml: { xs: "auto", sm: 0 }, fontSize: ".86rem", borderRadius: "11px", boxShadow: primary.quiet ? "none" : "0 6px 16px rgba(108,79,224,.28)" }}
        >
          <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>{primary.label}</Box>
          <Box component="span" sx={{ display: { xs: "inline", sm: "none" } }}>{primary.short ?? primary.label}</Box>
        </Button>
      </Stack>
    </Box>
  );
}

function PageTitle({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Typography sx={{ fontSize: ".72rem", fontWeight: 800, color: T.primary, letterSpacing: ".08em", textTransform: "uppercase" }}>{eyebrow}</Typography>
      <Typography component="h1" sx={{ fontSize: { xs: "1.45rem", md: "1.7rem" }, fontWeight: 800, color: T.ink, letterSpacing: "-.025em", mt: .4, lineHeight: 1.2 }}>{title}</Typography>
      <Typography sx={{ color: T.muted, fontSize: ".92rem", mt: .5, maxWidth: 760, lineHeight: 1.5 }}>{text}</Typography>
    </Box>
  );
}

function Panel({ title, subtitle: sub, action, children, pad = true }: { title?: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; pad?: boolean }) {
  return (
    <Box sx={{ bgcolor: "#fff", border: `1px solid ${T.line}`, borderRadius: "18px", boxShadow: T.shadow, minWidth: 0, overflow: "hidden" }}>
      {title && (
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ px: { xs: 2, md: 2.5 }, pt: 1.75, pb: pad ? 0 : 1.6 }}>
          <Box>
            <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: "1rem" }}>{title}</Typography>
            {sub && <Typography sx={{ color: T.muted, fontSize: ".8rem", mt: .2 }}>{sub}</Typography>}
          </Box>
          {action}
        </Stack>
      )}
      <Box sx={pad ? { px: { xs: 2, md: 2.5 }, py: 1.75 } : undefined}>{children}</Box>
    </Box>
  );
}

function Kpi({ icon, label, value, note, tint = T.primary, small = false }: { icon: React.ReactNode; label: string; value: string; note?: string; tint?: string; small?: boolean }) {
  return (
    <Stack direction="row" spacing={1.4} alignItems="center" sx={{ bgcolor: "#fff", border: `1px solid ${T.line}`, borderRadius: "14px", px: 1.8, py: 1.1, boxShadow: T.shadow, minWidth: 0 }}>
      <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: "11px", display: "grid", placeItems: "center", bgcolor: `${tint}14`, color: tint, "& svg": { fontSize: 20 } }}>{icon}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: ".74rem", fontWeight: 700, color: T.muted, lineHeight: 1.25 }}>{label}</Typography>
        <Stack direction="row" alignItems="baseline" columnGap={.8} flexWrap="wrap">
          <Typography sx={{ fontWeight: 800, color: T.ink, lineHeight: 1.25, fontSize: small ? ".95rem" : "1.35rem", letterSpacing: "-.02em" }}>{value}</Typography>
          {note && <Typography sx={{ fontSize: ".72rem", color: T.faint, lineHeight: 1.3 }}>{note}</Typography>}
        </Stack>
      </Box>
    </Stack>
  );
}

// ---------- Step 1 ----------

function UploadStep({ callingFile, exitFile, onCallingFile, onExitFile, onError, existing, busy, onUseSaved }: {
  callingFile?: File; exitFile?: File; onCallingFile: (file?: File) => void; onExitFile: (file?: File) => void; onError: (message?: string) => void;
  existing?: Dataset | null; busy?: "upload" | "saved"; onUseSaved: () => void;
}) {
  return (
    <>
      <PageTitle eyebrow="Step 1 of 4" title="Let's find out why people are leaving" text="Add the two Excel files below. As soon as both are added, Vibe starts by itself: it listens to the exit calls, finds the reasons and prepares easy-to-read results for you." />
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "1fr 1fr" }, gap: 2.5 }}>
        <UploadCard number={1} title="Calling report" required example="Example: Calling Data.xlsx"
          help="The call report from the calling system. It lists the exit calls and links to their recordings."
          file={callingFile} onChange={onCallingFile} onError={onError} uploading={busy === "upload"} />
        <UploadCard number={2} title="Employee exit list" example="Example: Exit Interview Data.xlsx"
          help="The Exit Data sheet. It adds each person's Team Leader, Assistant Manager, process and dates."
          file={exitFile} onChange={onExitFile} onError={onError} uploading={busy === "upload"} />
      </Box>

      {existing && (
        <Box sx={{ mt: 2.5, p: { xs: 2, md: 2.5 }, borderRadius: "18px", border: `1px solid ${T.line}`, bgcolor: "#fff", boxShadow: T.shadow }}>
          <Stack direction={{ xs: "column", sm: "row" }} alignItems={{ sm: "center" }} gap={2}>
            <Box sx={{ width: 44, height: 44, borderRadius: "12px", display: "grid", placeItems: "center", bgcolor: T.primarySoft, color: T.primaryDark, flexShrink: 0 }}>
              <HistoryOutlined />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 800, color: T.ink }}>No new files? Use your saved data</Typography>
              <Typography sx={{ color: T.muted, fontSize: ".85rem", mt: .2 }}>
                {existing.name.replace(/\.xlsx?$/i, "")} · {existing.recordings.length} calls{existing.workforce?.length ? ` · ${existing.workforce.length} employees` : ""}
              </Typography>
            </Box>
            <Button variant="outlined" onClick={onUseSaved} disabled={Boolean(busy)} endIcon={busy === "saved" ? <CircularProgress size={14} /> : <ArrowForward />} sx={{ borderRadius: "11px", minHeight: 42, px: 2.2, flexShrink: 0 }}>
              Use saved data
            </Button>
          </Stack>
        </Box>
      )}
    </>
  );
}

function UploadCard({ number, title, help, example, required = false, file, onChange, onError, uploading = false }: {
  number: number; title: string; help: string; example: string; required?: boolean; file?: File; onChange: (file?: File) => void; onError: (message?: string) => void; uploading?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const accept = (picked?: File) => {
    if (!picked) return;
    if (!/\.xlsx?$/i.test(picked.name)) {
      onError(`"${picked.name}" is not an Excel file. Please choose a file ending in .xlsx or .xls.`);
      return;
    }
    onError(undefined);
    onChange(picked);
  };
  return (
    <Box sx={{ bgcolor: "#fff", border: `1px solid ${file ? "#bfe3cc" : T.line}`, borderRadius: "18px", boxShadow: T.shadow, p: { xs: 2, md: 2.5 }, display: "flex", flexDirection: "column", minWidth: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1.2}>
        <Box sx={{ width: 30, height: 30, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: file ? T.success : T.primarySoft, color: file ? "#fff" : T.primaryDark, fontWeight: 800, fontSize: ".85rem" }}>
          {file ? <Check sx={{ fontSize: 18 }} /> : number}
        </Box>
        <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: "1.06rem" }}>{title}</Typography>
        <Chip size="small" label={required ? "Required" : "Recommended"} sx={{ ml: "auto !important", bgcolor: required ? T.primarySoft : "#f1f3f6", color: required ? T.primaryDark : T.muted, fontWeight: 700 }} />
      </Stack>
      <Typography sx={{ color: T.muted, fontSize: ".86rem", mt: 1.2, mb: 2, lineHeight: 1.55 }}>{help}</Typography>

      {file ? (
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: "auto", p: 1.6, borderRadius: "14px", bgcolor: T.successSoft, border: "1px solid #cdebd8", minWidth: 0 }}>
          <ExcelIcon />
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography noWrap sx={{ fontWeight: 700, color: T.ink, fontSize: ".9rem" }}>{file.name}</Typography>
            <Typography sx={{ color: T.success, fontSize: ".76rem", fontWeight: 600 }}>{uploading ? "Uploading…" : `Ready · ${(file.size / 1024).toFixed(0)} KB`}</Typography>
          </Box>
          {uploading ? <CircularProgress size={20} sx={{ color: T.success, flexShrink: 0 }} /> : (
            <Stack direction="row" sx={{ flexShrink: 0 }}>
              <Button size="small" onClick={() => inputRef.current?.click()} sx={{ color: T.muted, minWidth: 0 }}>Replace</Button>
              <Button size="small" onClick={() => onChange(undefined)} sx={{ color: T.muted, minWidth: 0 }}>Remove</Button>
            </Stack>
          )}
        </Stack>
      ) : (
        <Box
          role="button"
          tabIndex={0}
          aria-label={`Choose the ${title} Excel file`}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); inputRef.current?.click(); } }}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); accept(event.dataTransfer.files?.[0]); }}
          sx={{
            mt: "auto", py: 3.2, px: 2, borderRadius: "14px", textAlign: "center", cursor: "pointer",
            border: `2px dashed ${dragging ? T.primary : "#d3cbf6"}`, bgcolor: dragging ? "#f1edfe" : "#faf9ff", transition: "all .15s",
            "&:hover": { borderColor: T.primary, bgcolor: "#f5f2ff" }, "&:focus-visible": { outline: `3px solid ${T.primarySoft}`, borderColor: T.primary },
          }}
        >
          <Box sx={{ width: 52, height: 52, mx: "auto", borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "#fff", boxShadow: "0 4px 12px rgba(108,79,224,.15)", mb: 1.3 }}>
            <CloudUploadOutlined sx={{ fontSize: 26, color: T.primary }} />
          </Box>
          <Typography sx={{ fontWeight: 700, color: T.ink, fontSize: ".92rem" }}>{dragging ? "Drop the file here" : "Drag the file here, or click to choose"}</Typography>
          <Typography sx={{ color: T.faint, fontSize: ".78rem", mt: .4 }}>Excel file (.xlsx or .xls) · {example}</Typography>
        </Box>
      )}
      <input ref={inputRef} hidden type="file" accept=".xlsx,.xls" onChange={(event) => { accept(event.target.files?.[0]); event.target.value = ""; }} />
    </Box>
  );
}

function ExcelIcon() {
  return (
    <Box sx={{ width: 40, height: 40, borderRadius: "10px", bgcolor: "#1d7a45", color: "#fff", display: "grid", placeItems: "center", flexShrink: 0, fontWeight: 900, fontSize: ".95rem", fontFamily: "Inter, sans-serif" }}>
      X
    </Box>
  );
}

// ---------- Step 2 ----------

function DataStep({ dataset, calls, details, progress, onProcess, onStop }: {
  dataset: Dataset; calls: ReturnType<typeof splitCalls>; details?: Details; progress: Progress; onProcess: () => void; onStop: () => void;
}) {
  const agents = details?.agents ?? [];
  const handled = progress.done + progress.failed;
  const percent = Math.round(handled * 100 / Math.max(1, progress.total));
  const remainingMinutes = progress.running && handled > 0
    ? Math.max(1, Math.ceil(((Date.now() - progress.startedAt) / handled) * (progress.total - handled) / 60_000))
    : null;
  const matched = agents.filter((agent) => agent.teamLeader !== NOT_IN_ROSTER).length;
  const waitingCalls = !progress.running && !progress.finished && calls.pending.length > 0;

  const stages: Array<{ label: string; text: string; state: "done" | "active" | "waiting" }> = [
    { label: "Files read", text: `${dataset.recordings.length} calls found`, state: "done" },
    {
      label: "Calls analysed",
      text: progress.running ? `${handled} of ${progress.total} new calls` : `${calls.analysed} of ${calls.withAudio} calls`,
      state: progress.running ? "active" : waitingCalls ? "waiting" : "done",
    },
    { label: "Results ready", text: agents.length ? `${agents.length} people with a clear reason` : "Waiting for analysis", state: agents.length && !progress.running ? "done" : "waiting" },
  ];

  return (
    <>
      <PageTitle eyebrow="Step 2 of 4" title={progress.running ? "Vibe is analysing your calls" : "Your data is ready"} text={progress.running ? "This happens automatically. Watch the progress here, or continue and the results will update as calls finish." : "A quick check of what Vibe found in your files."} />

      <Panel>
        <Stack direction={{ xs: "column", md: "row" }} alignItems={{ md: "center" }} gap={{ xs: 1.4, md: 0 }}>
          {stages.map((stage, index) => (
            <Stack key={stage.label} direction="row" spacing={1.3} alignItems="center" sx={{ flex: index < stages.length - 1 ? 1 : "0 0 auto", minWidth: 0 }}>
              <StageIcon state={stage.state} />
              <Box sx={{ minWidth: 0, flexShrink: 0 }}>
                <Typography sx={{ fontWeight: 800, color: stage.state === "waiting" ? T.faint : T.ink, fontSize: ".92rem", lineHeight: 1.25 }}>{stage.label}</Typography>
                <Typography sx={{ color: T.muted, fontSize: ".78rem" }}>{stage.text}</Typography>
              </Box>
              {index < stages.length - 1 && <Box sx={{ display: { xs: "none", md: "block" }, flex: 1, height: 2, mx: 2, borderRadius: 1, bgcolor: stage.state === "done" ? "#b9e2c8" : T.track }} />}
            </Stack>
          ))}
        </Stack>

        {progress.running && (
          <Box sx={{ mt: 2, pt: 2, borderTop: `1px solid ${T.line}` }}>
            <Stack direction="row" alignItems="center" gap={2}>
              <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: ".9rem", whiteSpace: "nowrap" }}>{percent}%</Typography>
              <LinearProgress variant="determinate" value={percent} sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: T.track, "& .MuiLinearProgress-bar": { borderRadius: 4, background: "linear-gradient(90deg, #7b5cf0, #4b31c4)" } }} />
              {remainingMinutes !== null && <Stack direction="row" spacing={.5} alignItems="center" sx={{ color: T.muted, whiteSpace: "nowrap" }}><TimerOutlined sx={{ fontSize: 16 }} /><Typography sx={{ fontSize: ".8rem" }}>About {remainingMinutes} min left</Typography></Stack>}
            </Stack>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ mt: 1 }}>
              <Stack direction="row" spacing={.8} alignItems="center" sx={{ color: T.muted, minWidth: 0 }}>
                <HeadsetMicOutlined sx={{ fontSize: 16 }} />
                <Typography noWrap sx={{ fontSize: ".8rem" }}>{progress.current ? `Listening to the call with ${progress.current}` : "Starting…"}</Typography>
              </Stack>
              <Button size="small" onClick={onStop} sx={{ color: T.muted, flexShrink: 0 }}>Stop and use what's ready</Button>
            </Stack>
          </Box>
        )}

        {waitingCalls && (
          <Stack direction={{ xs: "column", sm: "row" }} alignItems={{ sm: "center" }} gap={1.5} sx={{ mt: 2, p: 1.4, borderRadius: "12px", bgcolor: T.warningSoft, border: "1px solid #f3dfb8" }}>
            <InfoOutlined sx={{ color: T.warning, fontSize: 20 }} />
            <Typography sx={{ flex: 1, color: T.ink, fontSize: ".86rem" }}>
              {calls.pending.length} {calls.pending.length === 1 ? "call has" : "calls have"} not been analysed yet. Analyse now, or continue with the results you have.
            </Typography>
            <Button variant="contained" size="small" onClick={onProcess} sx={{ borderRadius: "9px", flexShrink: 0 }}>Analyse {calls.pending.length === 1 ? "it" : "them"} now</Button>
          </Stack>
        )}

        {progress.finished && (
          <Alert severity={progress.failed ? "warning" : "success"} sx={{ mt: 2, py: 0, borderRadius: "10px" }}>
            {progress.stopped ? "Stopped. " : "Finished. "}
            {progress.done} new {progress.done === 1 ? "call was" : "calls were"} analysed.
            {progress.failed > 0 && ` ${progress.failed} could not be analysed (the recording may be missing or unclear).`}
          </Alert>
        )}
      </Panel>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "1fr 1.15fr" }, gap: 2, mt: 2 }}>
        <Panel title="Your files at a glance">
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.2 }}>
            <MiniStat icon={<HeadsetMicOutlined />} label="Calls in the report" value={String(dataset.recordings.length)} />
            <MiniStat icon={<PeopleAltOutlined />} label="Employees in exit list" value={dataset.workforce?.length ? String(dataset.workforce.length) : "—"} tint="#2f7fb5" />
            <MiniStat icon={<GraphicEq />} label="Calls analysed" value={`${calls.analysed}`} note={`of ${calls.withAudio}`} tint="#7a52c7" />
            <MiniStat icon={<CheckCircle />} label="Clear reasons found" value={String(agents.length)} tint={T.success} />
          </Box>
        </Panel>
        <Panel title="Data check" subtitle="A quick health check, in plain words">
          <Stack spacing={1.1}>
            <CheckItem ok={Boolean(dataset.workforce?.length)}
              text={dataset.workforce?.length ? `Employee exit list added (${dataset.workforce.length} employees).` : "No employee exit list, so Team Leader and manager details may be missing."} />
            {agents.length > 0 && (
              <CheckItem ok={matched === agents.length}
                text={matched === agents.length ? `All ${agents.length} people were matched to the exit list.` : `${matched} of ${agents.length} people were matched to the exit list.`} />
            )}
            <CheckItem ok={agents.length > 0} text={agents.length ? `${agents.length} people gave a clear reason for leaving.` : "No clear reasons yet. Please wait for the calls to be analysed."} />
            {calls.tooShort > 0 && <CheckItem ok="info" text={`${calls.tooShort} very short ${calls.tooShort === 1 ? "call was" : "calls were"} skipped (under ${MIN_CALL_SECONDS} seconds, too short for an interview).`} />}
          </Stack>
        </Panel>
      </Box>
    </>
  );
}

function MiniStat({ icon, label, value, note, tint = T.primary }: { icon: React.ReactNode; label: string; value: string; note?: string; tint?: string }) {
  return (
    <Stack direction="row" spacing={1.3} alignItems="center" sx={{ p: 1.3, borderRadius: "12px", bgcolor: "#faf9ff", border: `1px solid ${T.line}`, minWidth: 0 }}>
      <Box sx={{ width: 34, height: 34, borderRadius: "10px", display: "grid", placeItems: "center", bgcolor: `${tint}14`, color: tint, flexShrink: 0, "& svg": { fontSize: 18 } }}>{icon}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: "1.2rem", lineHeight: 1.15 }}>{value}{note && <Typography component="span" sx={{ fontSize: ".78rem", color: T.faint, fontWeight: 600, ml: .5 }}>{note}</Typography>}</Typography>
        <Typography noWrap sx={{ fontSize: ".75rem", color: T.muted }}>{label}</Typography>
      </Box>
    </Stack>
  );
}

function StageIcon({ state }: { state: "done" | "active" | "waiting" }) {
  if (state === "done") return <Box sx={{ width: 36, height: 36, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: T.successSoft, color: T.success, flexShrink: 0 }}><Check /></Box>;
  if (state === "active") return <Box sx={{ width: 36, height: 36, display: "grid", placeItems: "center", flexShrink: 0 }}><CircularProgress size={28} thickness={5} /></Box>;
  return <Box sx={{ width: 36, height: 36, borderRadius: "50%", border: `2px dashed ${T.line}`, flexShrink: 0 }} />;
}

function CheckItem({ ok, text }: { ok: boolean | "info"; text: string }) {
  const icon = ok === "info" ? <InfoOutlined sx={{ color: T.faint }} /> : ok ? <CheckCircle sx={{ color: T.success }} /> : <WarningAmberRounded sx={{ color: T.warning }} />;
  return (
    <Stack direction="row" spacing={1.4} alignItems="flex-start">
      <Box sx={{ mt: .1, display: "flex", "& svg": { fontSize: 20 } }}>{icon}</Box>
      <Typography sx={{ color: ok === "info" ? T.muted : T.ink, fontSize: ".9rem", lineHeight: 1.5 }}>{text}</Typography>
    </Stack>
  );
}

// ---------- Step 3 ----------

function ChooseStep({ value, onChange, details, onPick }: { value: Category; onChange: (value: Category) => void; details?: Details; onPick: () => void }) {
  const agents = details?.agents ?? [];
  const hasResults = agents.length > 0;
  const preview = (id: Category) => {
    const groups = (field: keyof OverallAgentDetail) => new Set(agents.map((agent) => String(agent[field]))).size;
    switch (id) {
      case "overview": return `${agents.length} people`;
      case "teamLeader": return `${groups("teamLeader")} Team Leaders`;
      case "assistantManager": return `${groups("assistantManager")} groups`;
      case "process": return `${groups("lastKnownProcess")} processes`;
      case "early": return `${agents.filter((agent) => agent.tenureDays !== null && agent.tenureDays < EARLY_EXIT_DAYS).length} people`;
      case "employees": return `${agents.length} people`;
    }
  };
  const groups = [...new Set(CATEGORIES.map((item) => item.group))];
  return (
    <>
      <PageTitle eyebrow="Step 3 of 4" title="What would you like to see?" text="Pick one view to start. You can switch to any other view on the results page." />
      {!hasResults && <Alert severity="info" sx={{ mb: 2, borderRadius: "12px" }}>No results yet. Please wait for the calls to be analysed, then come back to this step.</Alert>}
      <Box role="radiogroup" aria-label="Analysis" sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" }, gap: 2.5, alignItems: "start" }}>
        {groups.map((group) => (
          <Box key={group}>
            <Typography sx={{ fontSize: ".72rem", fontWeight: 800, color: T.muted, letterSpacing: ".08em", textTransform: "uppercase", mb: 1 }}>{group}</Typography>
            <Stack spacing={1.3}>
              {CATEGORIES.filter((item) => item.group === group).map((item) => {
                const selected = item.id === value;
                return (
                  <Box
                    key={item.id}
                    role="radio"
                    aria-checked={selected}
                    tabIndex={0}
                    onClick={() => onChange(item.id)}
                    onDoubleClick={() => { onChange(item.id); if (hasResults) onPick(); }}
                    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onChange(item.id); } }}
                    sx={{
                      display: "flex", gap: 1.5, alignItems: "flex-start", p: 1.7, borderRadius: "16px", cursor: "pointer", bgcolor: selected ? "#fbfaff" : "#fff",
                      boxShadow: selected ? `0 0 0 3px ${item.tint}1f, ${T.shadow}` : T.shadow, border: `2px solid ${selected ? item.tint : T.line}`,
                      transition: "border-color .15s, box-shadow .15s, transform .15s",
                      "&:hover": { borderColor: selected ? item.tint : `${item.tint}66`, transform: "translateY(-1px)" }, "&:focus-visible": { outline: "none", boxShadow: `0 0 0 4px ${item.tint}33` },
                    }}
                  >
                    <Box sx={{ width: 40, height: 40, borderRadius: "12px", flexShrink: 0, display: "grid", placeItems: "center", bgcolor: selected ? item.tint : `${item.tint}14`, color: selected ? "#fff" : item.tint, "& svg": { fontSize: 21 } }}>{item.icon}</Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" alignItems="center" spacing={.8}>
                        <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: ".95rem" }}>{item.title}</Typography>
                        {item.id === "overview" && <Chip size="small" label="Start here" sx={{ bgcolor: T.primarySoft, color: T.primaryDark, fontWeight: 700, height: 19, fontSize: ".62rem" }} />}
                      </Stack>
                      <Typography sx={{ color: T.muted, fontSize: ".8rem", mt: .3, lineHeight: 1.45 }}>{item.text}</Typography>
                      {hasResults && <Typography noWrap sx={{ mt: .7, fontSize: ".76rem", fontWeight: 700, color: item.tint }}>{preview(item.id)}</Typography>}
                    </Box>
                    <Box sx={{ width: 20, height: 20, mt: .2, flexShrink: 0, borderRadius: "50%", border: `2px solid ${selected ? item.tint : "#cfd3dc"}`, display: "grid", placeItems: "center" }}>
                      {selected && <Box sx={{ width: 9, height: 9, borderRadius: "50%", bgcolor: item.tint }} />}
                    </Box>
                  </Box>
                );
              })}
            </Stack>
          </Box>
        ))}
      </Box>
    </>
  );
}

// ---------- Step 4 ----------

function ResultsStep({ category, onCategory, dataset, overall, details, analyses, range, onRange, allAgents }: {
  category: Category; onCategory: (value: Category) => void; dataset: Dataset; overall: Overall; details?: Details; analyses: Analysis[];
  range: DateRange; onRange: (range: DateRange) => void; allAgents: OverallAgentDetail[];
}) {
  const [selected, setSelected] = useState<OverallAgentDetail>();
  const [records, setRecords] = useState<RecordsRequest>();
  const analysisByCall = useMemo(() => new Map(analyses.map((item) => [item.callId, item])), [analyses]);
  const meta = CATEGORIES.find((item) => item.id === category) ?? CATEGORIES[0];
  const agents = useMemo(() => details?.agents ?? [], [details]);
  // Each person's secondary reason, counted the same way as the reports.
  const secondaryByCall = useMemo(() => new Map(agents.map((agent) => [agent.callId, secondaryReasonOf(analysisByCall.get(agent.callId), agent.primaryReason)])), [agents, analysisByCall]);
  const filtered = !isAllDates(range);
  const basis = filtered
    ? `Based on ${agents.length} of ${allAgents.length} former employees, calls ${describeRange(range)}.`
    : `Based on ${agents.length} former employees who gave a clear reason.`;
  return (
    <SecondaryContext.Provider value={secondaryByCall}>
    <RecordsContext.Provider value={setRecords}>
      <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" alignItems={{ md: "flex-end" }} gap={1.5} sx={{ mb: 1 }}>
        <PageTitleCompact title={meta.title} text={`${meta.text} ${basis}`} />
        <Stack direction="row" gap={1.2} alignItems="center" flexWrap="wrap" sx={{ flexShrink: 0 }}>
          <DateFilter range={range} onChange={onRange} recordings={dataset.recordings} allAgents={allAgents} />
          {details && <DownloadMenu dataset={dataset} overall={overall} details={details} filtered={filtered} />}
        </Stack>
      </Stack>

      <Box sx={{ borderBottom: `1px solid ${T.line}`, mb: 1.5, position: { md: "sticky" }, top: { md: -1 }, zIndex: 3, bgcolor: T.page }}>
        <Tabs value={category} onChange={(_, next: Category) => onCategory(next)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile
          sx={{ minHeight: 44, "& .MuiTab-root": { minHeight: 44, fontSize: ".84rem", fontWeight: 700, color: T.muted, px: 1.6 }, "& .Mui-selected": { color: `${T.primaryDark} !important` }, "& .MuiTabs-indicator": { height: 3, borderRadius: "3px 3px 0 0" } }}>
          {CATEGORIES.map((item) => <Tab key={item.id} value={item.id} label={item.tab} icon={item.icon as React.ReactElement} iconPosition="start" sx={{ "& svg": { fontSize: 18 } }} />)}
        </Tabs>
      </Box>

      {!details && (
        <Panel>
          <Stack alignItems="center" spacing={1.2} sx={{ py: 5, textAlign: "center" }}>
            <Box sx={{ width: 52, height: 52, borderRadius: "16px", display: "grid", placeItems: "center", bgcolor: T.primarySoft, color: T.primary }}><EventOutlined /></Box>
            <Typography sx={{ fontWeight: 800, color: T.ink, fontSize: "1.05rem" }}>No calls with a clear reason {describeRange(range)}</Typography>
            <Typography sx={{ color: T.muted, fontSize: ".88rem", maxWidth: 440 }}>Try a wider date range, or show all dates.</Typography>
            <Button variant="outlined" onClick={() => onRange(ALL_DATES)} sx={{ borderRadius: "10px", mt: .5 }}>Show all dates</Button>
          </Stack>
        </Panel>
      )}
      {details && category === "overview" && <OverviewView agents={agents} overall={overall} />}
      {details && category === "teamLeader" && <GroupView agents={agents} field="teamLeader" label="Team Leader" onOpen={setSelected} />}
      {details && category === "assistantManager" && <GroupView agents={agents} field="assistantManager" label="Assistant Manager" onOpen={setSelected} />}
      {details && category === "process" && <GroupView agents={agents} field="lastKnownProcess" label="Process" onOpen={setSelected} />}
      {details && category === "early" && <EarlyView agents={agents} onOpen={setSelected} />}
      {details && category === "employees" && <EmployeesView agents={agents} onOpen={setSelected} />}

      <RecordsDrawer request={records} onClose={() => setRecords(undefined)} onOpenPerson={setSelected} />
      <EmployeeDrawer agent={selected} analysis={selected ? analysisByCall.get(selected.callId) : undefined} datasetId={dataset.id} onClose={() => setSelected(undefined)} />
    </RecordsContext.Provider>
    </SecondaryContext.Provider>
  );
}

function PageTitleCompact({ eyebrow, title, text }: { eyebrow?: string; title: string; text: string }) {
  return (
    <Box>
      {eyebrow && <Typography sx={{ fontSize: ".74rem", fontWeight: 800, color: T.primary, letterSpacing: ".08em", textTransform: "uppercase" }}>{eyebrow}</Typography>}
      <Typography component="h1" sx={{ fontSize: { xs: "1.4rem", md: "1.6rem" }, fontWeight: 800, color: T.ink, letterSpacing: "-.025em", mt: .3, lineHeight: 1.2 }}>{title}</Typography>
      <Typography sx={{ color: T.muted, fontSize: ".88rem", mt: .4 }}>{text}</Typography>
    </Box>
  );
}

const formatDay = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

function describeRange(range: DateRange) {
  if (range.from && range.to) return range.from === range.to ? `on ${formatDay(range.from)}` : `from ${formatDay(range.from)} to ${formatDay(range.to)}`;
  if (range.from) return `from ${formatDay(range.from)}`;
  if (range.to) return `up to ${formatDay(range.to)}`;
  return "on all dates";
}

/** Picks which call dates the results cover: quick choices, each month in the report, or any two dates. */
function DateFilter({ range, onChange, recordings, allAgents }: { range: DateRange; onChange: (range: DateRange) => void; recordings: Recording[]; allAgents: OverallAgentDetail[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const span = useMemo(() => callDaySpan(recordings), [recordings]);
  const dayByCall = useMemo(() => new Map(recordings.map((row) => [row.callId, callDay(row.callDate)])), [recordings]);
  const peopleIn = (option: DateRange) => allAgents.filter((agent) => inRange(dayByCall.get(agent.callId) ?? "", option)).length;

  const options = useMemo(() => {
    const today = new Date();
    const daysAgo = (count: number) => toDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - count + 1));
    const months = [...new Set(recordings.map((row) => callDay(row.callDate).slice(0, 7)).filter(Boolean))].sort().reverse();
    return [
      { label: "All dates", range: ALL_DATES },
      { label: "Last 7 days", range: { from: daysAgo(7), to: toDay(today) } },
      { label: "Last 30 days", range: { from: daysAgo(30), to: toDay(today) } },
      ...months.map((month) => {
        const [year, number] = month.split("-").map(Number);
        return {
          label: new Date(year, number - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
          range: { from: `${month}-01`, to: toDay(new Date(year, number, 0)) },
        };
      }),
    ];
  }, [recordings]);
  const current = options.find((option) => option.range.from === range.from && option.range.to === range.to);
  const label = current?.label ?? describeRange(range).replace(/^from /, "").replace(/^on /, "");
  const open = (event: React.MouseEvent<HTMLElement>) => { setFrom(range.from); setTo(range.to); setAnchor(event.currentTarget); };
  const pick = (next: DateRange) => { onChange(next); setAnchor(null); };
  const customReady = Boolean(from || to) && (!from || !to || from <= to);

  return (
    <>
      <Button variant="outlined" onClick={open} startIcon={<EventOutlined />} endIcon={<ExpandMore />}
        sx={{ borderRadius: "11px", minHeight: 40, px: 1.8, bgcolor: "#fff", color: isAllDates(range) ? T.ink : T.primaryDark, borderColor: isAllDates(range) ? T.line : T.primary, fontWeight: 700, maxWidth: 300 }}>
        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</Box>
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { mt: 1, borderRadius: "14px", width: 320, boxShadow: "0 12px 32px rgba(23,22,63,.16)" } } }}>
        <Typography sx={{ px: 2, pt: 1, pb: .6, fontSize: ".72rem", fontWeight: 800, color: T.muted, textTransform: "uppercase", letterSpacing: ".06em" }}>Show calls from</Typography>
        {options.map((option) => {
          const count = peopleIn(option.range);
          const active = option === current;
          return (
            <MenuItem key={option.label} selected={active} onClick={() => pick(option.range)} sx={{ py: .9, mx: .8, borderRadius: "9px" }}>
              <ListItemText primary={option.label} slotProps={{ primary: { sx: { fontWeight: active ? 800 : 600, fontSize: ".88rem" } } }} />
              <Typography sx={{ fontSize: ".76rem", color: count ? T.muted : T.faint }}>{count} {count === 1 ? "person" : "people"}</Typography>
            </MenuItem>
          );
        })}
        <Box sx={{ mx: 2, mt: 1, pt: 1.4, borderTop: `1px solid ${T.line}` }} onKeyDown={(event) => event.stopPropagation()}>
          <Typography sx={{ fontSize: ".78rem", fontWeight: 700, color: T.ink, mb: 1 }}>Or choose your own dates</Typography>
          <Stack direction="row" spacing={1}>
            <TextField type="date" size="small" label="From" value={from} onChange={(event) => setFrom(event.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: span?.first, max: span?.last } }} sx={{ flex: 1 }} />
            <TextField type="date" size="small" label="To" value={to} onChange={(event) => setTo(event.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: span?.first, max: span?.last } }} sx={{ flex: 1 }} />
          </Stack>
          {from && to && from > to && <Typography sx={{ fontSize: ".74rem", color: "#b3261e", mt: .6 }}>The "From" date must be before the "To" date.</Typography>}
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.2, mb: 1 }}>
            <Typography sx={{ fontSize: ".72rem", color: T.faint }}>{span ? `Calls in this report: ${formatDay(span.first)} – ${formatDay(span.last)}` : "No call dates in this report"}</Typography>
            <Button size="small" variant="contained" disabled={!customReady} onClick={() => pick({ from, to })} sx={{ borderRadius: "8px", flexShrink: 0 }}>Apply</Button>
          </Stack>
        </Box>
      </Menu>
    </>
  );
}

function DownloadMenu({ dataset, overall, details, filtered = false }: { dataset: Dataset; overall: Overall; details: Details; filtered?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (kind: "pdf" | "ppt") => {
    setAnchor(null);
    setBusy(true);
    setFailed(false);
    try {
      const input = { overall, ...details };
      if (kind === "pdf") await downloadOverallInsightsPdf(input);
      else await downloadOverallInsightsPptx(input);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box sx={{ flexShrink: 0 }}>
      <Button variant="contained" onClick={(event) => setAnchor(event.currentTarget)} disabled={busy}
        startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <Download />} endIcon={<ExpandMore />}
        sx={{ borderRadius: "11px", minHeight: 40, px: 2.2, boxShadow: "0 6px 16px rgba(108,79,224,.28)" }}>
        {busy ? "Preparing…" : "Download report"}
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { mt: 1, borderRadius: "14px", minWidth: 290, boxShadow: "0 12px 32px rgba(23,22,63,.16)" } } }}>
        <MenuItem onClick={() => run("pdf")} sx={{ py: 1.3 }}>
          <ListItemIcon><PictureAsPdfOutlined sx={{ color: "#c62828" }} /></ListItemIcon>
          <ListItemText primary="PDF report" secondary="Best for sharing and printing" slotProps={{ primary: { sx: { fontWeight: 700 } } }} />
        </MenuItem>
        <MenuItem onClick={() => run("ppt")} sx={{ py: 1.3 }}>
          <ListItemIcon><SlideshowOutlined sx={{ color: "#d24726" }} /></ListItemIcon>
          <ListItemText primary="PowerPoint slides" secondary="For meetings and presentations" slotProps={{ primary: { sx: { fontWeight: 700 } } }} />
        </MenuItem>
        <MenuItem component="a" href={overallExportUrl(dataset.id, "xlsx")} onClick={() => setAnchor(null)} sx={{ py: 1.3 }}>
          <ListItemIcon><TableChartOutlined sx={{ color: "#1d7a45" }} /></ListItemIcon>
          <ListItemText primary="Excel sheet" secondary={filtered ? "All numbers, for all dates" : "All numbers, to sort and filter"} slotProps={{ primary: { sx: { fontWeight: 700 } } }} />
        </MenuItem>
      </Menu>
      {failed && <Typography sx={{ fontSize: ".75rem", color: "#b3261e", mt: .6 }}>Download failed, please try again.</Typography>}
    </Box>
  );
}

// ---------- Pages instead of scrolling ----------

/** How many rows of this height fit on screen after the space other parts of the page take. */
function useFitCount(rowHeight: number, reserved: number, min = 4) {
  const [count, setCount] = useState(8);
  useEffect(() => {
    const update = () => setCount(Math.max(min, Math.floor((window.innerHeight - reserved) / rowHeight)));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [rowHeight, reserved, min]);
  return count;
}

type PagerState = { page: number; pages: number; from: number; to: number; total: number; onPage: (page: number) => void };

/** Splits a list into pages. When it fits with one row to spare (the pager's own space), it is shown whole. */
function usePaged<T>(items: T[], size: number, resetKey: string) {
  const [state, setState] = useState({ key: resetKey, page: 0 });
  const requested = state.key === resetKey ? state.page : 0;
  const perPage = items.length <= size + 1 ? Math.max(1, items.length) : Math.max(1, size);
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const page = Math.min(requested, pages - 1);
  const start = page * perPage;
  return {
    shown: items.slice(start, start + perPage),
    pager: { page, pages, from: items.length ? start + 1 : 0, to: Math.min(items.length, start + perPage), total: items.length, onPage: (next: number) => setState({ key: resetKey, page: next }) } as PagerState,
  };
}

function Pager({ pager, noun }: { pager: PagerState; noun: string }) {
  const { page, pages, from, to, total, onPage } = pager;
  if (pages <= 1) return null;
  // First, last and the pages around the current one; gaps become "…".
  const numbers = [...new Set([0, page - 1, page, page + 1, pages - 1])].filter((value) => value >= 0 && value < pages).sort((a, b) => a - b);
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ pt: 1.4 }}>
      <Typography sx={{ fontSize: ".78rem", color: T.muted }}>Showing <b style={{ color: T.ink }}>{from}–{to}</b> of {total} {noun}</Typography>
      <Stack direction="row" alignItems="center" spacing={.4}>
        <IconButton size="small" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft fontSize="small" /></IconButton>
        {numbers.map((value, index) => (
          <Stack key={value} direction="row" alignItems="center" spacing={.4}>
            {index > 0 && value - numbers[index - 1] > 1 && <Typography sx={{ color: T.faint, fontSize: ".8rem", px: .3 }}>…</Typography>}
            <Button size="small" variant={value === page ? "contained" : "text"} onClick={() => onPage(value)} aria-current={value === page ? "page" : undefined}
              sx={{ minWidth: 30, height: 30, px: 0, borderRadius: "8px", boxShadow: "none", fontWeight: 800, color: value === page ? "#fff" : T.muted }}>
              {value + 1}
            </Button>
          </Stack>
        ))}
        <IconButton size="small" aria-label="Next page" disabled={page === pages - 1} onClick={() => onPage(page + 1)}><ChevronRight fontSize="small" /></IconButton>
      </Stack>
    </Stack>
  );
}

// ---------- Result views ----------

// Lets long reason names wrap after "/" instead of mid-word on small screens.
const soft = (label?: string) => (label ? label.replace(/\//g, "/​") : "—");
const pct = (count: number, of: number) => (of ? Math.round(count * 100 / of) : 0);
const clearReasons = (agents: OverallAgentDetail[]) => countValues(agents.map((agent) => agent.primaryReason).filter((reason) => !NOT_CLEAR.has(reason)));
const plural = (label: string) => (/s$/.test(label) ? `${label}es` : `${label}s`);
const knownTenures = (agents: OverallAgentDetail[]) => agents.map((agent) => agent.tenureDays).filter((value): value is number => value !== null);

// ---------- Charts ----------

type Slice = { label: string; count: number };

/** Ring chart. Hover a slice to see its numbers in the middle; click it to see the people. */
function Donut({ slices, total, size, value, caption, active, onActive, onPick }: {
  slices: Slice[]; total: number; size: number; value: number; caption: string; active?: string; onActive: (label?: string) => void; onPick?: (label: string) => void;
}) {
  const thickness = Math.round(size * .17);
  const radius = (size - thickness) / 2 - 4;
  const circumference = 2 * Math.PI * radius;
  const sum = slices.reduce((acc, slice) => acc + slice.count, 0);
  const current = slices.find((slice) => slice.label === active);
  let offset = 0;
  return (
    <Box sx={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={slices.map((slice) => `${slice.label} ${slice.count}`).join(", ")}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={T.track} strokeWidth={thickness} />
          {slices.map((slice) => {
            const length = sum ? slice.count / sum * circumference : 0;
            const gap = slices.length > 1 ? Math.min(2.5, length * .3) : 0;
            const start = offset;
            offset += length;
            return (
              <circle key={slice.label} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={reasonColor(slice.label)}
                strokeWidth={active === slice.label ? thickness + 6 : thickness} strokeDasharray={`${Math.max(0, length - gap)} ${circumference}`} strokeDashoffset={-start}
                opacity={active && active !== slice.label ? .3 : 1} style={{ transition: "stroke-width .15s, opacity .15s", cursor: onPick ? "pointer" : "default" }}
                onMouseEnter={() => onActive(slice.label)} onMouseLeave={() => onActive(undefined)} onClick={() => onPick?.(slice.label)}>
                <title>{`${slice.label}: ${slice.count} (${pct(slice.count, total)}%)${onPick ? ". Click to see the people." : ""}`}</title>
              </circle>
            );
          })}
        </g>
      </svg>
      <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", textAlign: "center" }}>
        <Box sx={{ maxWidth: size - thickness * 2 - 12 }}>
          <Typography sx={{ fontSize: size >= 140 ? "1.6rem" : "1.4rem", fontWeight: 800, color: current ? reasonColor(current.label) : T.ink, lineHeight: 1 }}>{current ? current.count : value}</Typography>
          <Typography sx={{ fontSize: ".68rem", color: T.muted, mt: .4, lineHeight: 1.2 }}>{current ? `${pct(current.count, total)}% of ${total}` : caption}</Typography>
        </Box>
      </Box>
    </Box>
  );
}

/** Donut with its legend beside it, sorted by count. With onPick, slices and legend rows open the people behind them. */
function DonutChart({ rows, total, value, caption, size = 128, empty = "Nothing to show yet.", onPick }: {
  rows: Slice[]; total: number; value: number; caption: string; size?: number; empty?: string; onPick?: (label: string) => void;
}) {
  const [active, setActive] = useState<string>();
  const slices = rows.filter((row) => row.count > 0).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  if (!slices.length) return <Typography sx={{ color: T.muted, fontSize: ".85rem", py: 3, textAlign: "center" }}>{empty}</Typography>;
  return (
    <Stack direction="row" flexWrap="wrap" alignItems="center" justifyContent="center" gap={2}>
      <Donut slices={slices} total={total} size={size} value={value} caption={caption} active={active} onActive={setActive} onPick={onPick} />
      <Stack spacing={.15} sx={{ flex: "1 1 190px", minWidth: 0 }}>
        {slices.map((slice) => (
          <Stack key={slice.label} direction="row" alignItems="center" spacing={1}
            role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined}
            onClick={() => onPick?.(slice.label)}
            onKeyDown={(event) => { if (onPick && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onPick(slice.label); } }}
            onMouseEnter={() => setActive(slice.label)} onMouseLeave={() => setActive(undefined)} onFocus={() => setActive(slice.label)} onBlur={() => setActive(undefined)}
            sx={{
              px: .8, py: .2, mx: -.8, borderRadius: "7px", cursor: onPick ? "pointer" : "default", outline: "none",
              bgcolor: active === slice.label ? "#f4f1fe" : "transparent", opacity: active && active !== slice.label ? .55 : 1, transition: "opacity .15s, background-color .15s",
              "& .pick": { opacity: active === slice.label ? 1 : 0 },
            }}>
            <Box sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: reasonColor(slice.label), flexShrink: 0 }} />
            <Typography sx={{ flex: 1, minWidth: 0, fontSize: ".76rem", color: T.ink, lineHeight: 1.2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{soft(slice.label)}</Typography>
            <Typography sx={{ fontSize: ".76rem", fontWeight: 800, color: T.ink, whiteSpace: "nowrap" }}>{slice.count} <span style={{ color: T.faint, fontWeight: 500 }}>· {pct(slice.count, total)}%</span></Typography>
            {onPick && <ChevronRight className="pick" sx={{ fontSize: 16, color: T.primary, transition: "opacity .15s", ml: "2px !important" }} />}
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

/** Side panel with the people behind a chart slice: a few key numbers and the list. */
function RecordsDrawer({ request, onClose, onOpenPerson }: { request?: RecordsRequest; onClose: () => void; onOpenPerson: (agent: OverallAgentDetail) => void }) {
  const pageSize = useFitCount(52, 330);
  const agents = request?.agents ?? [];
  const tenures = knownTenures(agents);
  const typical = median(tenures);
  const early = tenures.filter((days) => days < EARLY_EXIT_DAYS).length;
  const leader = countValues(agents.map((agent) => agent.teamLeader))[0];
  return (
    <Drawer anchor="right" open={Boolean(request)} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: "100%", md: 780 }, bgcolor: T.page } } }}>
      {request && (
        <Box sx={{ p: { xs: 2, md: 3 } }}>
          <Stack direction="row" alignItems="flex-start" justifyContent="space-between" gap={2}>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: ".72rem", fontWeight: 800, color: T.primary, letterSpacing: ".08em", textTransform: "uppercase" }}>{request.scope}</Typography>
              <Stack direction="row" alignItems="center" spacing={1.2} sx={{ mt: .5 }}>
                <Box sx={{ width: 14, height: 14, borderRadius: "4px", bgcolor: reasonColor(request.reason), flexShrink: 0 }} />
                <Typography component="h2" sx={{ fontSize: "1.3rem", fontWeight: 800, color: T.ink, lineHeight: 1.25 }}>{request.reason}</Typography>
              </Stack>
              <Typography sx={{ color: T.muted, fontSize: ".86rem", mt: .5 }}>
                {agents.length} {agents.length === 1 ? "person" : "people"} · {pct(agents.length, request.base)}% of {request.base}. Click a name to read what they said.
              </Typography>
            </Box>
            <IconButton onClick={onClose} aria-label="Close"><Close /></IconButton>
          </Stack>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.2, my: 2 }}>
            <MiniStat icon={<TimerOutlined />} label="Typical time in job" value={typical === null ? "—" : `${Math.round(typical)} days`} tint="#2f7fb5" />
            <MiniStat icon={<HourglassBottomOutlined />} label={`Left within ${EARLY_EXIT_DAYS} days`} value={String(early)} note={tenures.length ? `of ${tenures.length}` : undefined} tint="#c0562f" />
            <MiniStat icon={<GroupsOutlined />} label={leader ? `Most from this Team Leader (${leader.count})` : "Team Leader"} value={leader?.label ?? "—"} />
          </Box>
          <EmployeeRows agents={agents} onOpen={onOpenPerson} header secondary pageSize={pageSize} resetKey={`${request.scope}|${request.reason}`} />
        </Box>
      )}
    </Drawer>
  );
}

function OverviewView({ agents, overall }: { agents: OverallAgentDetail[]; overall: Overall }) {
  const showRecords = useContext(RecordsContext);
  const secondaryByCall = useContext(SecondaryContext);
  const reasons = clearReasons(agents);
  const tenures = knownTenures(agents);
  const typical = median(tenures);
  const early = tenures.filter((days) => days < EARLY_EXIT_DAYS).length;
  const exitTypes = countValues(agents.map((agent) => agent.exitType).filter((type) => type !== "Not available"));
  const leaders = countValues(agents.map((agent) => agent.teamLeader));
  const secondary = (overall.secondaryCategories ?? []).map((row) => ({ label: row.category, count: row.count })).filter((row) => row.count > 0).sort((a, b) => b.count - a.count);
  const withSecondary = overall.agentsWithSecondary ?? secondary.reduce((sum, row) => sum + row.count, 0);
  const top = reasons[0];
  const tied = top ? reasons.filter((row) => row.count === top.count) : [];
  const nextReason = reasons[tied.length];
  // Early leavers and the way people left are already in the number cards above.
  const takeaways = [
    top && (tied.length > 1
      ? `${tied.map((row) => row.label).join(" and ")} are the most common primary reasons (${top.count} people each, ${pct(top.count, agents.length)}%).`
      : `${top.label} is the most common primary reason (${top.count} of ${agents.length} people, ${pct(top.count, agents.length)}%).`),
    nextReason && `Next comes ${nextReason.label} (${nextReason.count} people).`,
    secondary[0] && `${withSecondary} people also gave a secondary reason, most often ${secondary[0].label} (${secondary[0].count}).`,
    leaders[0] && `${leaders[0].label}'s team had the most exits (${leaders[0].count}).`,
    overall.inconclusiveAgents > 0 && `${overall.inconclusiveAgents} more calls did not give a clear reason and are not counted here.`,
  ].filter(Boolean) as string[];
  return (
    <Stack spacing={2}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", lg: "repeat(4, 1fr)" }, gap: 1.5 }}>
        <Kpi icon={<PeopleAltOutlined />} label="Employees heard" value={String(agents.length)} note="Gave a clear reason" />
        <Kpi icon={<TimerOutlined />} label="Typical time in job" value={typical === null ? "—" : `${Math.round(typical)} days`} note={typical === null ? "" : `About ${describeDays(typical)}`} tint="#2f7fb5" />
        <Kpi icon={<HourglassBottomOutlined />} label={`Left within ${EARLY_EXIT_DAYS} days`} value={tenures.length ? `${pct(early, tenures.length)}%` : "—"} note={tenures.length ? `${early} of ${tenures.length} people` : ""} tint="#c0562f" />
        <Kpi icon={<ErrorOutline />} label="Most common way of leaving" value={soft(exitTypes[0]?.label)} note={exitTypes[0] ? `${exitTypes[0].count} people` : ""} tint="#7a52c7" small />
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr", lg: "1.25fr 1.25fr 1fr" }, gap: 2 }}>
        <Panel title="Primary reason" subtitle="Click a reason to see the people">
          <DonutChart rows={reasons} total={agents.length} value={agents.length} caption="people"
            onPick={(reason) => showRecords({ reason, scope: "Primary reason", agents: agents.filter((agent) => agent.primaryReason === reason), base: agents.length })} />
        </Panel>
        <Panel title="Secondary reason" subtitle={withSecondary ? `${withSecondary} of ${agents.length} people gave one · click to see them` : "A second reason people gave"}>
          <DonutChart rows={secondary} total={withSecondary} value={withSecondary} caption="people" empty="No secondary reasons yet."
            onPick={(reason) => showRecords({ reason, scope: "Secondary reason", agents: agents.filter((agent) => secondaryByCall.get(agent.callId) === reason), base: withSecondary })} />
        </Panel>
        <Box sx={{ gridColumn: { md: "1 / -1", lg: "auto" }, minWidth: 0 }}>
          <Panel title="Other things we noticed">
            <Stack spacing={1}>
              {takeaways.map((line) => (
                <Stack key={line} direction="row" spacing={1.2} alignItems="flex-start">
                  <Box sx={{ mt: .7, width: 6, height: 6, borderRadius: "50%", bgcolor: T.primary, flexShrink: 0 }} />
                  <Typography sx={{ color: T.ink, fontSize: ".82rem", lineHeight: 1.45 }}>{line}</Typography>
                </Stack>
              ))}
            </Stack>
          </Panel>
        </Box>
      </Box>
    </Stack>
  );
}

function GroupView({ agents, field, label, onOpen }: { agents: OverallAgentDetail[]; field: "teamLeader" | "assistantManager" | "lastKnownProcess"; label: string; onOpen: (agent: OverallAgentDetail) => void }) {
  const showRecords = useContext(RecordsContext);
  const groups = useMemo(() => {
    const grouped = new Map<string, OverallAgentDetail[]>();
    for (const agent of agents) grouped.set(agent[field], [...(grouped.get(agent[field]) ?? []), agent]);
    return [...grouped.entries()].map(([name, rows]) => {
      const tenures = knownTenures(rows);
      return { name, rows, early: tenures.filter((days) => days < EARLY_EXIT_DAYS).length, typical: median(tenures), topReason: clearReasons(rows)[0] };
    }).sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
  }, [agents, field]);
  // The open row's group, shown in the donut. None open: everyone.
  const [focus, setFocus] = useState<string>();
  const focused = groups.find((group) => group.name === focus);
  const inView = focused?.rows ?? agents;
  const biggest = groups[0];
  const { shown, pager } = usePaged(groups, useFitCount(54, 470), field);
  return (
    <Stack spacing={2}>
      {biggest && (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(3, 1fr)" }, gap: 1.5 }}>
          <Kpi icon={<GroupsOutlined />} label={`${plural(label)} with exits`} value={String(groups.length)} tint="#2f7fb5" />
          <Kpi icon={<PeopleAltOutlined />} label="Most exits" value={soft(biggest.name)} note={`${biggest.rows.length} people · ${pct(biggest.rows.length, agents.length)}%`} small />
          <Kpi icon={<QuestionAnswerOutlined />} label="Their primary reason" value={soft(biggest.topReason?.label)} note={biggest.topReason ? `${biggest.topReason.count} of ${biggest.rows.length} people` : ""} tint="#7a52c7" small />
        </Box>
      )}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1.5fr) minmax(0,1fr)" }, gap: 2, alignItems: "start" }}>
        <Panel title={`Exits by ${label}`} subtitle="Click a row to see the people and their reasons.">
          {shown.map((group) => (
            <ExpandRow
              key={group.name}
              title={group.name}
              caption={[
                group.topReason ? `Mostly ${group.topReason.label}` : "No clear reason",
                group.early ? `${group.early} left within ${EARLY_EXIT_DAYS} days` : "",
                group.typical !== null ? `typical stay ${Math.round(group.typical)} days` : "",
              ].filter(Boolean).join(" · ")}
              right={`${group.rows.length} · ${pct(group.rows.length, agents.length)}%`}
              selected={focus === group.name}
              onToggle={(open) => setFocus((current) => (open ? group.name : current === group.name ? undefined : current))}
            >
              <EmployeeRows agents={group.rows} onOpen={onOpen} pageSize={5} />
            </ExpandRow>
          ))}
          <Pager pager={pager} noun={plural(label)} />
        </Panel>
        <Panel
          title={focused ? soft(focused.name) : `All ${plural(label)}`}
          subtitle={`${inView.length} ${inView.length === 1 ? "person" : "people"} · click a slice to see them`}
          action={focused && <Button size="small" onClick={() => setFocus(undefined)} sx={{ fontWeight: 700 }}>Show all</Button>}
        >
          <DonutChart rows={clearReasons(inView)} total={inView.length} value={inView.length} caption={inView.length === 1 ? "person" : "people"} size={140}
            onPick={(reason) => showRecords({ reason, scope: focused ? `${label}: ${focused.name}` : `All ${plural(label)}`, agents: inView.filter((agent) => agent.primaryReason === reason), base: inView.length })} />
        </Panel>
      </Box>
    </Stack>
  );
}

function EarlyView({ agents, onOpen }: { agents: OverallAgentDetail[]; onOpen: (agent: OverallAgentDetail) => void }) {
  const showRecords = useContext(RecordsContext);
  const known = agents.filter((agent) => agent.tenureDays !== null);
  const early = known.filter((agent) => (agent.tenureDays as number) < EARLY_EXIT_DAYS).sort((a, b) => (a.tenureDays as number) - (b.tenureDays as number));
  const firstMonth = early.filter((agent) => (agent.tenureDays as number) <= 30).length;
  const reasons = clearReasons(early);
  const pageSize = useFitCount(52, 470);
  return (
    <Stack spacing={2}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1.1fr) minmax(0,1.8fr)" }, gap: 2, alignItems: "start" }}>
        <Panel title="Why early leavers left" subtitle={`${early.length} of ${known.length} people (${pct(early.length, known.length)}%) left within ${EARLY_EXIT_DAYS} days · click a reason to see them`}>
          <DonutChart rows={reasons} total={early.length} value={early.length} caption="early leavers" size={116}
            onPick={(reason) => showRecords({ reason, scope: "Early leavers", agents: early.filter((agent) => agent.primaryReason === reason), base: early.length })} />
        </Panel>
        <Panel title={`${early.length} early leavers`} subtitle={`${firstMonth} left in the first month (30 days or less). Shortest time in job first; click a name to read what they said.`}>
          <EmployeeRows agents={early} onOpen={onOpen} header secondary pageSize={pageSize} noun="early leavers" />
        </Panel>
      </Box>
    </Stack>
  );
}

function EmployeesView({ agents, onOpen }: { agents: OverallAgentDetail[]; onOpen: (agent: OverallAgentDetail) => void }) {
  const secondaryByCall = useContext(SecondaryContext);
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const pageSize = useFitCount(52, 440);
  const rows = query
    ? agents.filter((agent) => [agent.agent, agent.agentId, agent.teamLeader, agent.assistantManager, agent.lastKnownProcess, agent.primaryReason, secondaryByCall.get(agent.callId) ?? ""].some((value) => value.toLocaleLowerCase().includes(query)))
    : agents;
  return (
    <Panel
      title={`${rows.length} ${rows.length === 1 ? "employee" : "employees"}`}
      subtitle="Click a name to read what they said and listen to the call."
      action={
        <TextField size="small" placeholder="Search by name, ID, team or reason" value={search} onChange={(event) => setSearch(event.target.value)}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><Search sx={{ fontSize: 18 }} /></InputAdornment>, sx: { borderRadius: "11px" } } }}
          sx={{ width: { xs: "100%", sm: 320 } }} />
      }
    >
      <EmployeeRows agents={rows} onOpen={onOpen} empty={`No employee matches "${search}".`} header secondary pageSize={pageSize} resetKey={query} />
    </Panel>
  );
}

function ExpandRow({ title, caption, right, bar, dot, children, selected = false, onToggle }: {
  title: string; caption?: string | string[]; right: string; bar?: React.ReactNode; dot?: string; children: React.ReactNode; selected?: boolean; onToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = () => { const next = !open; setOpen(next); onToggle?.(next); };
  return (
    <Box sx={{ borderTop: `1px solid ${T.line}`, "&:first-of-type": { borderTop: 0 } }}>
      <Box
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } }}
        sx={{ py: .85, px: 1, mx: -1, borderRadius: "10px", cursor: "pointer", bgcolor: selected ? "#f6f3ff" : "transparent", boxShadow: selected ? `inset 3px 0 0 ${T.primary}` : "none", "&:hover": { bgcolor: selected ? "#f1edff" : "#faf9ff" }, "&:focus-visible": { outline: `2px solid ${T.primarySoft}` } }}
      >
        <Stack direction="row" alignItems="center" gap={2}>
          {dot && <Box sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: dot, flexShrink: 0 }} />}
          <Box sx={{ minWidth: 0, flex: bar ? { xs: 1, md: "0 0 40%" } : 1 }}>
            <Typography sx={{ fontSize: ".9rem", fontWeight: 700, color: T.ink, lineHeight: 1.35 }}>{title}</Typography>
            {/* One line each, cut with "…" so every row keeps the same height; the full text shows on hover. */}
            {(Array.isArray(caption) ? caption : caption ? [caption] : []).filter(Boolean).map((line) => (
              <Typography key={line} noWrap title={line} sx={{ fontSize: ".74rem", color: T.muted, lineHeight: 1.45 }}>{line}</Typography>
            ))}
          </Box>
          {bar && <Box sx={{ flex: 1, display: { xs: "none", md: "flex" } }}>{bar}</Box>}
          <Typography sx={{ fontSize: ".84rem", fontWeight: 800, color: T.ink, whiteSpace: "nowrap", minWidth: 76, textAlign: "right" }}>{right}</Typography>
          <IconButton size="small" tabIndex={-1} aria-hidden sx={{ bgcolor: open ? T.primarySoft : "transparent", transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }}><ExpandMore /></IconButton>
        </Stack>
      </Box>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ pb: 1.5, pt: .3 }}>{children}</Box>
      </Collapse>
    </Box>
  );
}

function ReasonChip({ label, secondary = false }: { label?: string; secondary?: boolean }) {
  if (!label) return <Typography sx={{ fontSize: ".8rem", color: T.faint }}>—</Typography>;
  return (
    <Chip size="small" label={label}
      icon={<Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: `${reasonColor(label)} !important`, ml: "8px !important" }} />}
      sx={{ maxWidth: "100%", fontWeight: 700, ...(secondary ? { bgcolor: "#fff", border: `1px solid ${T.line}`, color: T.ink } : { bgcolor: T.primarySoft, color: T.primaryDark }) }} />
  );
}

function EmployeeRows({ agents, onOpen, empty = "No employees.", header = false, secondary = false, pageSize = Infinity, noun = "employees", resetKey = "" }: {
  agents: OverallAgentDetail[]; onOpen: (agent: OverallAgentDetail) => void; empty?: string; header?: boolean; secondary?: boolean; pageSize?: number; noun?: string; resetKey?: string;
}) {
  const secondaryByCall = useContext(SecondaryContext);
  const { shown, pager } = usePaged(agents, pageSize, resetKey);
  if (!agents.length) return <Typography sx={{ color: T.muted, fontSize: ".85rem", py: 1 }}>{empty}</Typography>;
  const columns = {
    xs: "1fr auto",
    md: secondary ? "minmax(0,1.3fr) minmax(0,.9fr) 82px minmax(0,1.15fr) minmax(0,1.15fr) 20px" : "minmax(0,1.3fr) minmax(0,1fr) 90px minmax(0,1.3fr) 20px",
  };
  const headings = ["Employee", "Team Leader", "Time in job", "Primary reason", ...(secondary ? ["Secondary reason"] : []), ""];
  return (
    <>
    <Box sx={{ border: `1px solid ${T.line}`, borderRadius: "14px", overflow: "hidden" }}>
      {header && (
        <Box sx={{ display: { xs: "none", md: "grid" }, gridTemplateColumns: columns.md, gap: 1.5, px: 1.8, py: 1, bgcolor: "#faf9ff", borderBottom: `1px solid ${T.line}` }}>
          {headings.map((heading) => <Typography key={heading} noWrap sx={{ fontSize: ".72rem", fontWeight: 800, color: T.muted, textTransform: "uppercase", letterSpacing: ".04em" }}>{heading}</Typography>)}
        </Box>
      )}
      {shown.map((agent, index) => (
        <Box
          key={agent.recordKey}
          role="button"
          tabIndex={0}
          onClick={() => onOpen(agent)}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(agent); } }}
          sx={{
            display: "grid", gridTemplateColumns: columns, gap: 1.5, alignItems: "center",
            px: 1.8, py: .8, borderTop: index ? `1px solid ${T.line}` : 0, bgcolor: "#fff", cursor: "pointer",
            "&:hover": { bgcolor: "#faf9ff" }, "&:hover .open-arrow": { color: T.primary, transform: "translateX(2px)" }, "&:focus-visible": { outline: `2px solid ${T.primarySoft}`, outlineOffset: -2 },
          }}
        >
          <Stack direction="row" alignItems="center" spacing={1.3} sx={{ minWidth: 0 }}>
            <Box sx={{ width: 30, height: 30, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center", bgcolor: T.primarySoft, color: T.primaryDark, fontWeight: 800, fontSize: ".74rem" }}>{initials(agent.agent)}</Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: ".88rem", fontWeight: 700, color: T.ink }}>{agent.agent}</Typography>
              <Typography noWrap sx={{ fontSize: ".73rem", color: T.faint }}>{subtitle(agent)}</Typography>
            </Box>
          </Stack>
          <Typography noWrap sx={{ fontSize: ".82rem", color: T.ink, display: { xs: "none", md: "block" } }}>{agent.teamLeader}</Typography>
          <Typography sx={{ fontSize: ".82rem", color: T.ink, textAlign: { xs: "right", md: "left" } }}>{agent.tenureDays === null ? "—" : `${agent.tenureDays} days`}</Typography>
          <Box sx={{ minWidth: 0, display: { xs: "none", md: "block" } }}><ReasonChip label={agent.primaryReason} /></Box>
          {secondary && <Box sx={{ minWidth: 0, display: { xs: "none", md: "block" } }}><ReasonChip label={secondaryByCall.get(agent.callId)} secondary /></Box>}
          <ArrowForward className="open-arrow" sx={{ display: { xs: "none", md: "block" }, fontSize: 18, color: "#c4c8d2", transition: "all .15s" }} />
        </Box>
      ))}
    </Box>
    <Pager pager={pager} noun={noun} />
    </>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}
