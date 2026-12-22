// Screenshot of a running app with the system Chrome's own headless `--screenshot` (no browser download, no library:
// a driver library would have to live beside the compiled server, which a packaged app does not have).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = {
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"],
  win32: ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"].map((v) => join(process.env[v] ?? "", "Google/Chrome/Application/chrome.exe")),
} as Record<string, string[]>;

/** The installed Chrome or Chromium, or null. */
export function findChrome(): string | null {
  return (CHROME[process.platform] ?? []).find((p) => existsSync(p))
    ?? ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((b) => Bun.which(b)).find(Boolean) ?? null;
}

/** Loads `url` headless at 1440x900 and writes a PNG to `file`. Throws if Chrome is missing or no PNG comes out. */
export async function screenshot(url: string, file: string): Promise<void> {
  const chrome = findChrome();
  if (!chrome) throw new Error("Screenshots need Google Chrome or Chromium installed");
  rmSync(file, { force: true }); // a PNG from an earlier run must not pass for this one
  const profile = mkdtempSync(join(tmpdir(), "tandem-shot-")); // its own profile: never hand off to the user's open Chrome
  try {
    const proc = Bun.spawn([chrome, "--headless", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${profile}`, "--window-size=1440,900",
      "--virtual-time-budget=1500", // dev servers often paint after load (HMR client, data fetches)
      `--screenshot=${file}`, url], { stdout: "ignore", stderr: "ignore", timeout: 30_000 });
    await proc.exited;
    if (!existsSync(file)) throw new Error(`Chrome made no screenshot of ${url} (exit ${proc.exitCode ?? proc.signalCode})`);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}
