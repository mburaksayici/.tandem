---
name: local-app-security
description: Security rules for the tandem Tauri shell and its local Bun server. Use when touching the server, routes, WebSocket, spawning processes, tokens or Tauri capabilities.
---
# Local app security

- The server binds to **127.0.0.1 only**, on a random port.
- **Every HTTP request and WebSocket connection must carry the per-launch token** (`Authorization: Bearer <token>`, or `?token=` for WS and iframes). Reject anything else with 401.
- **Validate every request body with zod** before using it. Paths from the UI must be absolute and must already be registered folders, unless the route is the one that registers them.
- **Never build shell strings.** Spawn with an argument array (`Bun.spawn(["git", "-C", dir, "diff"])`).
- **Secrets** (GitHub token, API keys) live in the macOS keychain or env, are used server-side only, and **never reach the UI** or the logs.
- **Tauri capabilities are minimal:** dialog, notification, the window, and launching the sidecar. No shell-open of arbitrary URLs from the UI.
- **CORS:** allow only the Tauri origin and the Vite dev origin.
- Agent permission prompts are shown to the user. **Never auto-approve** destructive tools.
