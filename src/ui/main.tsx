/// <reference types="vite/client" />
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./theme/tokens.css";
import "./theme/themes.css";
import "./theme/controls.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// inside the Tauri window the top bar also hosts the macOS traffic lights
if ("__TAURI_INTERNALS__" in window) document.documentElement.dataset.tauri = "";
// the shell put a system material behind the window (main.rs window_material), so --chrome may be translucent
if (window.__TANDEM__?.material) document.documentElement.dataset.material = "";

// an inactive window greys its selection and focus ring, as AppKit does (tokens.css [data-inactive])
const html = document.documentElement;
addEventListener("blur", () => { html.dataset.inactive = ""; });
addEventListener("focus", () => { delete html.dataset.inactive; });

// the release app has no web page menu (Reload) on chrome; fields and selected text keep the system Copy/Paste menu
if (import.meta.env.PROD) {
  addEventListener("contextmenu", (e) => {
    const editable = (e.target as Element).closest?.("input, textarea, [contenteditable=''], [contenteditable='true']");
    if (!editable && !getSelection()?.toString()) e.preventDefault();
  });
}

// the cards arrive once, when the app opens; every later page change is instant (canvas.css)
html.dataset.launch = "";
setTimeout(() => { delete html.dataset.launch; }, 3000);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
