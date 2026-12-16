/// <reference types="vite/client" />
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./theme/tokens.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// inside the Tauri window the top bar also hosts the macOS traffic lights
if ("__TAURI_INTERNALS__" in window) document.documentElement.dataset.tauri = "";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
