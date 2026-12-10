"use client";

import { AttachFile, Close, InsertDriveFileOutlined } from "@mui/icons-material";
import { Box, IconButton, Typography } from "@mui/material";
import { useRef } from "react";

type Props = {
  accept: string;
  file?: File;
  onChange: (file?: File) => void;
  ariaLabel: string;
};

export function FileDrop({ accept, file, onChange, ariaLabel }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <Box
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(event) => event.key === "Enter" && inputRef.current?.click()}
      sx={{
        minHeight: 58,
        border: "1.5px dashed #cfc5f5",
        bgcolor: "#faf9ff",
        transition: "border-color .16s ease, background-color .16s ease",
        "&:hover": { borderColor: "#6c4fe0", bgcolor: "#f3f0fe" },
        borderRadius: "11px",
        px: 1.4,
        py: 1,
        display: "flex",
        alignItems: "center",
        gap: 1,
        cursor: "pointer",
      }}
    >
      <input
        ref={inputRef}
        hidden
        type="file"
        accept={accept}
        onChange={(event) => onChange(event.target.files?.[0])}
      />
      {file ? (
        <Box sx={{ display: "flex", alignItems: "center", minWidth: 0, bgcolor: "white", border: "1px solid #e4e1f4", borderRadius: 2, px: 1, py: .55 }}>
          <Box sx={{ width: 28, height: 28, borderRadius: 1.2, background: "linear-gradient(135deg, #7b5cf0, #5a3fd0)", color: "white", display: "grid", placeItems: "center", mr: .8 }}>
            <InsertDriveFileOutlined sx={{ fontSize: 17 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography noWrap sx={{ maxWidth: 160, fontSize: ".69rem" }}>{file.name}</Typography>
            <Typography sx={{ fontSize: ".58rem", color: "text.secondary" }}>{(file.size / 1024).toFixed(1)}KB</Typography>
          </Box>
          <IconButton
            size="small"
            aria-label="Remove file"
            onClick={(event) => { event.stopPropagation(); onChange(undefined); }}
            sx={{ ml: .4, p: .25 }}
          >
            <Close sx={{ fontSize: 14 }} />
          </IconButton>
        </Box>
      ) : (
        <>
          <AttachFile sx={{ fontSize: 18, color: "#6c4fe0" }} />
          <Typography variant="caption" color="text.secondary">Choose a file</Typography>
          <Typography sx={{ fontSize: 18, color: "#6c4fe0", ml: "auto" }}>+</Typography>
        </>
      )}
    </Box>
  );
}
