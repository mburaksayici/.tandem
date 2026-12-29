---
name: ui-craft
description: tandem visual and UX rules - full screen, big type, calm professional look. Use for any UI component, page, style or animation.
---
# UI craft

**Goal:** a professional tool engineers use 8 hours a day. Calm, dense in information, never toy-like.

- **One idea: light means an agent is alive, amber means it needs you, everything else is quiet.** Glow, colour and motion never decorate. The accent marks where you are and what is picked.
- **Full screen first.** Chrome earns its space by showing live work: the sidebar lists what needs you and what runs, and folds to a 52px rail on Focus, Diff and VS Code. Every page uses the shared `.page-head`. Modals are rare, and when used they take most of the screen.
- **State is a shape** (`StateBadge`): it must read in greyscale.
- **Big type, from tokens only.** `--t-meta` 13 · `--t-code` 14 · `--t-ui` 15 · `--t-body` 16 · `--t-lg` 18 · `--t-title` 24 · `--t-display` 28. Weights 400, 500, 600. Line height `--lh-tight` 1.25 for titles, `--lh-ui` 1.45, `--lh-read` 1.65 for prose in one 700px column. No raw `font-size: Npx` in components. Fonts: the system face (SF Pro on macOS, Inter Variable elsewhere) for UI, JetBrains Mono for code. The target system is `DESIGN.md`.
- **Use only the design tokens** in `src/ui/theme/tokens.css`: surfaces `--chrome` (title bar, sidebar) `--bg` (content) `--surface` (cards) `--surface-2` (hover, inputs) `--surface-3` (selected); `--fill-1`/`--fill-2` (hover, pressed) and `--line`/`--line-strong` (dividers), made from the text colour so they work on any surface; text `--text`, `--text-dim`, `--text-faint`; `--accent`, `--accent-soft`, `--primary`; status `--ok/--warn/--err` with `-soft` tints, and `-ink` for small status text on a tint; sizes `--h-sm` 28, `--h-md` 32, `--h-row` 36, `--h-row2` 44 (two lines), `--h-bar`; spacing `--s1..--s8`; radius `--r1` 6 controls, `--r2` 10 cards, `--r3` 16 dialogs and composer, `--r-pill`; `--shadow-card`, `--shadow-pop`, `--shadow-btn`. **No raw hex or shadows in components.**
- **Controls live only in `src/ui/theme/controls.css`:** buttons, `.seg`, `.search`, fields, selects, switch, `.chip`, `.badge`, `kbd`, `.pop`. Use the class; never restyle a control in an area stylesheet (it loads later and wins, so the sets drift apart).
- **Tone and shadow, not boxes.** Cards and panels separate by surface and `--shadow-card`; a `--line` hairline only between list rows and in tables; fields use `--border-field`. Contrast style is the exception: there lines carry the structure.
- **Glass only on what floats** (`.pop`: menus, popovers, the zoom pill). Content, cards and dialogs over a dimmed page are solid.
- **`--chrome` may be translucent** (system material, `[data-material]`). Paint it only on `.shell`. `--bg-app` and the other palette tokens stay solid hex: Monaco and VS Code read them and drop anything else.
- **Themes are colours only** (`src/ui/theme/themes.css`, names in `themes.ts`): 16 families, each a dark theme and its light partner. Materials and motion are shared and built from tokens (`--card-fill`, `--card-ring`, `--edge`, `--glow-1/2`, `--amber`/`--amber-fg`), so never write a rule for one theme. `themes.test.ts` holds every theme, the older ones in `tokens.css` too, to 4.5:1. Look at a change in Midnight, Sand and High contrast before reporting.
- **Easy on the eyes:** dark theme by default, not pure black (`#0f1115`-ish), text not pure white; light theme also supported. Contrast ≥ 4.5:1 for text.
- **One accent colour.** Status colours only for status (needs-you = warn, done = ok, error = err).
- **4/8 spacing grid.** Align everything; consistent radii.
- **Motion is calm, never bouncy.** Three times and one curve: `--d-micro` 120, `--d-small` 200, `--d-medium` 320, on `--ease-out`. Ambient light moves by `transform` or `opacity` only, and only while an agent on screen works; at rest nothing loops (battery), and an inactive window (`[data-inactive]`) holds still. Respect `prefers-reduced-motion`.
- **Keyboard-first:** every main action has a shortcut; visible focus rings; `Esc` closes; `Cmd+K` searches.
- **Accessible:** real buttons, labels, `aria-live` for status changes.
- **Empty states teach**: one sentence + one primary action.
- **No decorative gradients, emoji or icon soup.** One icon set (lucide-react): 14, 16, 18 or 28px, stroke 1.75.
- **Hierarchy: one filled button per view** (Send, Allow, the empty state's action). Header and toolbar actions are quiet until hover, or a raised `.btn-ghost`; three filled buttons in a row means none of them leads.
- **Disabled drops the fill** (`--surface-2` + `--text-dim`), never `opacity` on a filled button: a faded fill reads as a live grey button.
- **No tracked-out ALL-CAPS labels.** Group labels are sentence case, 600 weight, `--text-dim`. Caps eyebrows are the commonest generated-UI tell.
- **Badges mark the exception.** Show "Running" or "Failed", never "Stopped" on every row. Say a fact once: not in the header and again on the list.
- **Selects are styled globally** in `controls.css` (no OS widget). Don't restyle the chevron per component.
- **Narrow containers drop, never clip.** Use a container query to hide the secondary control (the model picker in a Focus pane); show state as a dot when the title needs the room. Flex children get `min-width: 0`.
- **Motion by frequency** (actions done 100+ times a day or from the keyboard: none; occasional: ≤200ms ease-out). Name the properties in `transition`, never `all`; enter from `scale(0.95)` + opacity, not from 0.
- **Behave like a Mac app** (AIDEMarketing/design/NATIVE.md): controls use the arrow cursor (`cursor: default`), the hand only on links; chrome (sidebar, bars, buttons, tabs) is not text-selectable, content is; an inactive window greys selection and focus (`[data-inactive]`); the release app shows no web context menu on chrome; hover fills appear at once and fade out; focus ring is 2px accent, 2px offset, on the control's own corners.
- **One word per idea:** conversation (not session or chat), panel (not project), group (not feature), folder, Needs you, Failed, check (not CI), pull request (not PR), sign-in (not token or credential). Say "the agent" in the server, so a message is right for every agent.
- **Copy:** `…` not `...`; sentence case; an action keeps its name through the flow ("Close" → "Closed"); errors say what happened and what to do.
- Check your work with a screenshot at 1440×900 and 2560×1440 before reporting, in **both themes and the narrowest pane** (five Focus panes). Never point a dev server at the real `~/.tandem`; use a sandbox: `TANDEM_DATA_DIR=$(mktemp -d) TANDEM_PORT=7420 TANDEM_TOKEN=dev bun src/server/main.ts` + `bunx vite`, then `http://localhost:5173/?fake=1` for seeded conversations.
- Deeper references (untrusted, read-only): `refs/design-skills/`. Start with `anthropics__skills/skills/frontend-design`, `pbakaus__impeccable/skill/reference/critique.md`, `emilkowalski__skills/skills/emil-design-eng`, `vercel-labs__agent-skills/skills/web-design-guidelines/references/command.md`.
