---
name: reuse-oss
description: How to learn from codeg, obeya, infinitary and VS Code in refs/ without copying them. Use before building a canvas, chat view, agent runtime, diff or GitHub feature.
---
# Reuse OSS, don't copy it

Reference checkouts (read-only, gitignored) live in `refs/`:
- `refs/codeg` (Apache-2.0, Tauri + Next.js): infinite canvas (`@xyflow/react`), conversation view, ACP agents, diffs, git panel.
- `refs/obeya` (MIT, Tauri + Bun + React + `@anthropic-ai/claude-agent-sdk`): canvas of cards, agent runtime, demo pages, PR handling. **Closest to our stack. Read its server for agent SDK usage.**
- `refs/infinitary` (Infinitary's apps repo): orchestration, decision cards.

How to use them:
1. Before building a feature, `grep -r` the refs for how they did it. Note the approach in 2–3 lines.
2. **Write our own implementation** in our style and tokens. Don't copy their UIs, layouts or styling; the product must look like AIDE.
3. Copying a small utility (under ~40 lines) is fine **only** if its licence allows it (MIT/Apache-2.0). Keep a header comment: `// adapted from <repo>/<path> (<license>)`.
4. Never copy assets, logos, names or text.
