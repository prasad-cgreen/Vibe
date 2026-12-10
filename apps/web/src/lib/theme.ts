"use client";

import { createTheme } from "@mui/material/styles";

export const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#6c4fe0", dark: "#5a3fd0", light: "#ece7fd" },
    background: { default: "#ffffff", paper: "#ffffff" },
    text: { primary: "#17163f", secondary: "#6b7385" },
    divider: "#e4e1f4",
    success: { main: "#548b69", light: "#ecf6f0" },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    h4: { fontSize: "1.78rem", fontWeight: 750, letterSpacing: "-.025em" },
    h6: { fontSize: "1.08rem", fontWeight: 720 },
    button: { fontSize: ".77rem", fontWeight: 700, textTransform: "none" },
    body2: { fontSize: ".76rem" },
    caption: { fontSize: ".7rem" },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { borderRadius: 9, minHeight: 36 } },
    },
    MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { backgroundColor: "#ffffff", fontSize: ".76rem" },
        notchedOutline: { borderColor: "#dcd8f3" },
      },
    },
    MuiTab: {
      styleOverrides: { root: { minHeight: 45, minWidth: 0, padding: "10px 12px", fontSize: ".72rem", textTransform: "none" } },
    },
    MuiChip: { styleOverrides: { root: { borderRadius: 7, height: 23, fontSize: ".68rem" } } },
  },
});
