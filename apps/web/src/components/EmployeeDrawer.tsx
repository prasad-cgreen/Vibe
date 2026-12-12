"use client";

import { Close, FormatQuote, HeadphonesOutlined, TipsAndUpdatesOutlined } from "@mui/icons-material";
import { Box, Chip, CircularProgress, Drawer, IconButton, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { recordingAudioUrl, retrieveRecording } from "@/lib/api";
import type { OverallAgentDetail } from "@/lib/overallDetails";
import { secondaryReasonOf } from "@/lib/reasons";
import type { Analysis } from "@/lib/types";

/** Colours shared by the HR screens. */
export const C = {
  ink: "#17163f",
  muted: "#5d6478",
  faint: "#8a90a3",
  line: "#e4e1f4",
  primary: "#6c4fe0",
  primaryDark: "#4b31c4",
  primarySoft: "#ece7fd",
  track: "#f1eefb",
  page: "#f7f6fc",
};

const MISSING = new Set(["<na>", "na", "nan", "none", "-", "not available"]);

/** Side panel for one former employee: facts, reasons, summary, quotes, follow-up questions and the call audio. */
export function EmployeeDrawer({ agent, analysis, datasetId, onClose }: { agent?: OverallAgentDetail; analysis?: Analysis; datasetId: string; onClose: () => void }) {
  const insight = analysis?.insight;
  const quotes = insight
    ? [insight.primary_reason, ...insight.secondary_reasons].flatMap((reason) => reason?.evidence ?? []).filter((item) => item.quote).slice(0, 4)
    : [];
  const secondaryReason = agent ? secondaryReasonOf(analysis, agent.primaryReason) : undefined;
  const callDate = analysis?.metadata.callDate ? new Date(analysis.metadata.callDate.replace(" ", "T")) : null;
  return (
    <Drawer anchor="right" open={Boolean(agent)} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: "100%", sm: 520 } } } }}>
      {agent && (
        <Box sx={{ p: { xs: 2, sm: 3 } }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
            <Box>
              <Typography sx={{ fontSize: "1.25rem", fontWeight: 800, color: C.ink }}>{agent.agent}</Typography>
              <Typography sx={{ fontSize: ".8rem", color: C.muted }}>{subtitle(agent)}</Typography>
            </Box>
            <IconButton aria-label="Close" onClick={onClose}><Close /></IconButton>
          </Stack>

          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.2, my: 2.2 }}>
            <Fact label="Team Leader" value={agent.teamLeader} />
            <Fact label="Assistant Manager" value={agent.assistantManager} />
            <Fact label="Time in job" value={agent.tenureDays === null ? "Not known" : `${agent.tenureDays} days (${describeDays(agent.tenureDays)})`} />
            <Fact label="How they left" value={agent.exitType} />
            {callDate && !Number.isNaN(callDate.getTime()) && <Fact label="Exit call on" value={callDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} />}
          </Box>

          <Section title="Reason for leaving">
            <Typography sx={{ fontSize: ".75rem", color: C.muted, mb: .6 }}>Primary reason</Typography>
            <Chip label={agent.primaryReason} sx={{ bgcolor: C.primarySoft, color: C.primaryDark, fontWeight: 800, height: 28, fontSize: ".8rem" }} />
            <Typography sx={{ fontSize: ".75rem", color: C.muted, mt: 1.4, mb: .6 }}>Secondary reason</Typography>
            {secondaryReason
              ? <Chip label={secondaryReason} variant="outlined" sx={{ borderColor: C.line, color: C.ink, fontWeight: 700 }} />
              : <Typography sx={{ fontSize: ".85rem", color: C.faint }}>None given</Typography>}
          </Section>

          {insight?.summary && (
            <Section title="What they told us">
              <Typography sx={{ fontSize: ".9rem", color: C.ink, lineHeight: 1.6 }}>{insight.summary}</Typography>
            </Section>
          )}

          {quotes.length > 0 && (
            <Section title="In their own words">
              <Stack spacing={1}>
                {quotes.map((quote, index) => (
                  <Stack key={index} direction="row" spacing={1} sx={{ p: 1.3, borderRadius: "10px", bgcolor: "#faf9ff", border: `1px solid ${C.line}` }}>
                    <FormatQuote sx={{ fontSize: 18, color: C.primary, flexShrink: 0, mt: .2 }} />
                    <Typography sx={{ fontSize: ".86rem", color: C.ink, lineHeight: 1.55 }}>{quote.quote}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Section>
          )}

          {(insight?.recommended_follow_up_questions.length ?? 0) > 0 && (
            <Section title="Suggested follow-up">
              <Stack spacing={.8}>
                {insight!.recommended_follow_up_questions.map((question) => (
                  <Stack key={question} direction="row" spacing={1}>
                    <TipsAndUpdatesOutlined sx={{ fontSize: 17, color: "#b7791f", mt: .2, flexShrink: 0 }} />
                    <Typography sx={{ fontSize: ".86rem", color: C.ink, lineHeight: 1.5 }}>{question}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Section>
          )}

          <Section title="Listen to the call" icon={<HeadphonesOutlined sx={{ fontSize: 18, color: C.primary }} />}>
            <CallPlayer key={agent.callId} datasetId={datasetId} callId={agent.callId} />
          </Section>

          {!insight && <Typography sx={{ fontSize: ".82rem", color: C.muted, mt: 2 }}>The detailed notes for this call are not available.</Typography>}
        </Box>
      )}
    </Drawer>
  );
}

function CallPlayer({ datasetId, callId }: { datasetId: string; callId: string }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let cancelled = false;
    // The recording has to be fetched from storage once before it can play.
    retrieveRecording(datasetId, callId)
      .then((result) => { if (!cancelled) setState(result.status === "ready" ? "ready" : "failed"); })
      .catch(() => { if (!cancelled) setState("failed"); });
    return () => { cancelled = true; };
  }, [datasetId, callId]);
  if (state === "loading") {
    return <Stack direction="row" spacing={1} alignItems="center" sx={{ color: C.muted }}><CircularProgress size={16} /><Typography sx={{ fontSize: ".84rem" }}>Preparing the recording…</Typography></Stack>;
  }
  if (state === "failed") return <Typography sx={{ fontSize: ".84rem", color: C.muted }}>The recording for this call is not available.</Typography>;
  return <audio controls preload="metadata" src={recordingAudioUrl(datasetId, callId)} style={{ width: "100%" }} />;
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ p: 1.2, borderRadius: "10px", border: `1px solid ${C.line}`, minWidth: 0 }}>
      <Typography sx={{ fontSize: ".7rem", color: C.muted, fontWeight: 700 }}>{label}</Typography>
      <Typography sx={{ fontSize: ".86rem", color: C.ink, fontWeight: 700, mt: .3, overflowWrap: "anywhere" }}>{value}</Typography>
    </Box>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Box sx={{ mt: 2.4 }}>
      <Stack direction="row" alignItems="center" spacing={.8} sx={{ mb: 1 }}>
        {icon}
        <Typography sx={{ fontSize: ".78rem", fontWeight: 800, color: C.muted, textTransform: "uppercase", letterSpacing: ".05em" }}>{title}</Typography>
      </Stack>
      {children}
    </Box>
  );
}

export function subtitle(agent: OverallAgentDetail) {
  return [agent.agentId, agent.lastKnownProcess].filter((value) => value && !MISSING.has(value.toLocaleLowerCase())).join(" · ");
}

export function describeDays(days: number) {
  if (days < 14) return `${Math.round(days)} days`;
  if (days < 60) return `${Math.round(days / 7)} weeks`;
  const months = Math.round(days / 30.4);
  return `${months} month${months === 1 ? "" : "s"}`;
}
