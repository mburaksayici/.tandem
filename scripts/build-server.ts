// Compiles the server into the Tauri sidecar `src-tauri/binaries/tandem-server-<triple>[.exe]`.
// The triple is the one Tauri is building (it sets TAURI_ENV_TARGET_TRIPLE), else this machine's.
import { $ } from "bun";

const BUN_TARGET: Record<string, string> = {
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
  "x86_64-pc-windows-msvc": "bun-windows-x64",
};

const HOST: Record<string, string> = {
  "arm64-darwin": "aarch64-apple-darwin",
  "x64-darwin": "x86_64-apple-darwin",
  "x64-linux": "x86_64-unknown-linux-gnu",
  "arm64-linux": "aarch64-unknown-linux-gnu",
  "x64-win32": "x86_64-pc-windows-msvc",
};

const triple = process.env.TAURI_ENV_TARGET_TRIPLE || HOST[`${process.arch}-${process.platform}`] || "";
const target = BUN_TARGET[triple];
if (!target) throw new Error(`No Bun target for "${triple}". Known: ${Object.keys(BUN_TARGET).join(", ")}`);
const ext = triple.includes("windows") ? ".exe" : "";
await $`bun build --compile --target=${target} src/server/main.ts --outfile src-tauri/binaries/tandem-server-${triple}${ext}`;
