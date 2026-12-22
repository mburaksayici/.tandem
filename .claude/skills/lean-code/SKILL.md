---
name: lean-code
description: Write the smallest complete change in tandem. Use on every code edit, new module, or dependency choice.
---
# Lean code

1. **Does it need to exist?** Build only what the task or MOTTOS.md asks for. List what you skipped in your report.
2. **Reuse in this order:** existing code in `src/` → the platform (Bun, Web APIs, Tauri plugins) → a dependency already in package.json → a few lines of your own.
3. **Never add a dependency to save fewer than ~50 lines.** If you add one, say why in your report.
4. **No speculative code:** no options nobody asked for, no "for later" hooks, no wrapper around a single call, no class where a function works.
5. **Keep data in the form the platform gives it.** Don't convert types back and forth.
6. **Delete beats add.** Dead code, unused exports and commented-out code get removed.
7. **Known limits get a comment:** `// shortcut: <limit>, <when to upgrade>`.
8. **One-liners only if they read at a glance.**

Bad: `class ConfigManager { private static instance... }` for three settings.
Good: `export const config = { port: Number(process.env.PORT ?? 0) }`.
