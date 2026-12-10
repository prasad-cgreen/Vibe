import { Box, Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";

export function PanelCard({ title, subtitle, icon, action, children, compact = false }: { title?: string; subtitle?: string; icon?: ReactNode; action?: ReactNode; children: ReactNode; compact?: boolean }) {
  return (
    <Paper
      variant="outlined"
      sx={{
        borderColor: "#e4e1f4",
        borderRadius: "16px",
        boxShadow: "0 8px 24px rgba(76, 58, 170, .06)",
        p: compact ? 1.25 : 1.55,
      }}
    >
      {title && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} mb={1.35}>
          <Stack direction="row" alignItems="center" spacing={1.1} sx={{ minWidth: 0 }}>
            {icon && (
              <Box sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: "9px", display: "grid", placeItems: "center", color: "#fff", background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", boxShadow: "0 4px 10px rgba(92,64,210,.28)", "& svg": { fontSize: "18px !important" } }}>
                {icon}
              </Box>
            )}
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: "1.02rem", fontWeight: 800, color: "#17163f", letterSpacing: "-.01em" }}>{title}</Typography>
              {subtitle && <Typography noWrap sx={{ fontSize: ".62rem", color: "#6b7385" }}>{subtitle}</Typography>}
            </Box>
          </Stack>
          {action}
        </Stack>
      )}
      {children}
    </Paper>
  );
}
