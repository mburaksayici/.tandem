# AIDE design plan

Direction: a **hybrid workspace**, a command center for many agents, projects, terminals and code, in a **light and a dark theme, each designed on its own**.
Visual DNA: Linear's restraint and grouped lists, Zed's density, Raycast's compact controls, Warp's command blocks, VS Code's title bar search.
It must stay inside the mottos: full screen, big text, one accent, calm.

Rules for the builder live in `.claude/skills/ui-craft`. This file is the target, written down before any CSS is touched.

---

## 1. What is wrong today (audit of the live app, 1440×900, fake data, both themes)

| # | Problem | Where you see it |
|---|---|---|
| 1 | **Everything is a 40px bordered button.** Connect folders, New conversation, +, Recent, Group, Since last commit, Branch vs main, Full screen all weigh the same. Nothing leads. | Canvas toolbar, chat header |
| 2 | **The chrome says nothing.** The top bar holds one "Panel 1" tab and a pill; 1,200px of it is empty. The rail is ten unlabeled look-alike glyphs (Focus, Timeline and Diff are hard to tell apart). | Shell |
| 3 | **Cards float in a void.** 360px cards with ~70px gutters on a dotted field; the needs-you card has a soft amber glow that looks like a rendering bug. | Canvas |
| 4 | **Titles lose to buttons.** The chat header truncates "Refund webhook retries" to "Refund ..." to fit four labelled buttons. | Expanded chat |
| 5 | **Tool calls are a flat list.** Absolute `/tmp/project/...` paths, a red "failed" pill, no duration, no exit code, no grouping of reads. | Chat |
| 6 | **The composer is two things.** "No folder" sits loose under the box; the box toolbar mixes a mascot icon, two dropdowns and three round buttons. | Chat, Focus |
| 7 | **State is colour plus a word.** "● Working", "● Done" in coloured text. No shapes, so it fails for colour-blind users and is noisy in lists. | Cards, panes |
| 8 | **No type scale.** 13 different font sizes in CSS (12–28px, plus a 14.5px). No size tokens. | Everywhere |
| 9 | **Too thin a surface ramp.** Four tokens (`--bg --surface --surface-2 --border`) can't express sidebar vs content vs card vs hover vs selected, so pages reuse the same grey for different jobs. | tokens.css |
| 10 | **Four styles × two themes, none finished.** Classic, Graphite, Studio, Console dilute the effort; none has a designed light theme. | Settings → Appearance |
| 11 | **Fake mode shows empty pages.** Timeline, History, Repos, Tasks render empty states, so their real density has never been designed or reviewed. | `?fake=1` |

Not wrong, keep: Inter + JetBrains Mono, the 4/8 grid, dark-by-default, big body text, the needs-you bell, keyboard shortcuts, the Focus split, the reference pills.

---

## 2. Principles (the test every screen must pass)

1. **One focal point per screen.** Squint: the thing you act on next (needs-you, the composer, the failing check) is the brightest thing.
2. **Hierarchy from weight and colour, not boxes.** Before adding a border, try spacing, then `--text-dim`, then a surface step. Max one level of nested boxes.
3. **Chrome earns its space by showing live work.** Any bar or sidebar that is always on screen must carry state (who needs me, what is running), not only navigation.
4. **Shape + colour for state.** Every status has an icon that reads in greyscale.
5. **Paths relative, numbers tabular, titles never truncated while there is room.**
6. **Dark and light are separate designs.** Dark gets elevation from lighter surfaces; light gets it from a border plus a soft shadow.

---

## 3. Design system v2 (tokens)

Token *names* below replace and extend `tokens.css`. Old names stay as aliases for one release so components keep working while we migrate.

### 3.1 Colour

Neutral, slightly cool. Elevation goes up as surfaces get lighter (dark) or whiter-with-shadow (light).

| Token | Job | Dark | Light |
|---|---|---|---|
| `--bg-app` | title bar, sidebar | `#0e0f12` | `#f3f4f6` |
| `--bg` | content area | `#131418` | `#ffffff` |
| `--surface` | cards, list groups, composer | `#191a1f` | `#ffffff` (+ border + shadow) |
| `--surface-2` | hover, inputs, code blocks | `#1f2127` | `#f5f6f8` |
| `--surface-3` | selected, pressed | `#272a31` | `#eceef2` |
| `--border` | hairlines | `#24262c` | `#e6e7eb` |
| `--border-strong` | inputs, focusable edges | `#32353d` | `#d4d6dc` |
| `--text` | primary | `#e6e7ea` | `#1a1b1f` |
| `--text-dim` | secondary, meta | `#9a9ca5` | `#5d6069` |
| `--text-faint` | timestamps, placeholders, disabled | `#6b6e78` | `#8b8e97` |
| `--accent` | the one brand colour: focus, selection, links, primary button | `#7b83ff` (Iris) | `#555ce0` |
| `--accent-soft` | selected row tint, pill backgrounds | accent 14% | accent 10% |
| `--ok` / `--warn` / `--err` | status only | `#4cc38a` / `#e5a23b` / `#ef6461` | `#1f8a5b` / `#a86400` / `#cf3b37` |
| `--ok-soft` etc. | status tints (permission card, failed row) | 12% | 8% |
| `--diff-add` / `--diff-del` | +/− counts and diff lines | ok / err | ok / err |

Accent choice (see §8): Iris is the default because it stays clear of the three status colours (amber needs-you, green done, red error). Primary button in dark = accent fill, not white.

All text pairs ≥ 4.5:1; `--text-faint` only on 13px meta at ≥ 4.5:1 against `--bg` (measured in P1).

### 3.2 Type

Inter Variable for UI (opsz on, `tnum` for numbers), JetBrains Mono for code. Big text stays: chat prose 16px.

| Token | Size | Use |
|---|---|---|
| `--t-meta` | 13 | timestamps, counts, kbd, badges, group labels |
| `--t-sm` | 14 | secondary controls, chips, inline code, header tools |
| `--t-ui` | 15 | rows, buttons, inputs, sidebar, tabs |
| `--t-body` | 16 | chat prose, summaries, row titles that lead |
| `--t-lg` | 18 | page titles in the header, card titles |
| `--t-title` | 20 | chat title, section titles, empty states |
| `--t-hero` | 24 | prose `h1` only |

Seven sizes. Any `font-size: Npx` outside `tokens.css` is a bug.

### 3.3 Size, space, shape

- Spacing: keep `--s1..--s8` (4…64).
- Control heights: `--h-sm 28px` (inline, icon buttons in rows), `--h-md 32px` (all buttons, inputs, selects), `--h-row 40px` (list rows), `--h-bar 44px` (page header, chat header), `--h-title 40px` (window title bar).
- Radii, three only: `--r1 6px` controls, `--r2 8px` cards, rows groups, composer; `--r3 12px` popovers, overlays, the expanded chat. Circles only for dots and avatars.
- Elevation: dark = surface step + `--border`, shadow only on popovers (`--shadow-pop`). Light = `--border` + `--shadow-card: 0 1px 2px rgb(0 0 0/.04), 0 1px 3px rgb(0 0 0/.06)`.
- Icons: lucide, stroke 1.75; 16px in rows and buttons, 18px in the sidebar, 20px only for page-level empty states. Brand icons (agents, forges, VS Code) only where they name the thing.
- Motion: unchanged rules (≤200ms ease-out, none on 100×/day actions). Add one shared `--ease-out: cubic-bezier(.2,.8,.2,1)`.

### 3.4 Status system (one component, used everywhere)

`<StatusIcon state>` 16px, shape first:

| State | Icon | Colour | Motion |
|---|---|---|---|
| idle | empty ring | `--text-faint` | none |
| working | ring with a quarter arc | `--accent` | arc rotates 1.2s (off under reduce-motion) |
| needs you | filled ring with a dot | `--warn` | one pulse when it changes, then still |
| done | filled circle + check | `--ok` | none |
| error | filled circle + `!` | `--err` | none |

Used by: canvas card, sidebar list, Focus pane header, history rows, panel tab, bell popover. The word ("Needs you") appears only in tooltips and the bell, not on every card.

---

## 4. Layout

```
┌ ● ● ●  Payments ▾  Infra  +  │      ⌕  Search or run a command   ⌘K      │  ◉ 1   ◫ ┐  title bar 40px, draggable
├──────────────────┬────────────────────────────────────────────────────────────────────┤
│ ✎ New       ⌘N   │ Canvas  6                         ⊞ Group ▾   ↕ Recent    New  ⌘N  │  page header 44px
│                  ├────────────────────────────────────────────────────────────────────┤
│ ▦ Canvas      ⌃1 │                                                                    │
│ ▥ Focus       ⌃2 │                                                                    │
│ ⑂ Timeline    ⌃3 │                                                                    │
│ ↺ History     ⌃4 │                          content                                   │
│                  │                                                                    │
│ Needs you      1 │                                                                    │
│  ◉ Split stag…   │                                                                    │
│ Running        2 │                                                                    │
│  ◔ Refund web…   │                                                                    │
│  ◔ CSV export    │                                                                    │
│                  │                                                                    │
│ Code             │                                                                    │
│  ⧉ VS Code  ±Diff│                                                                    │
│  ⑃ Repos  ☰ Tasks│                                                                    │
│ Agent            │                                                                    │
│  ⧩ Plugins ▭ Apps│                                                                    │
│                  │                                                                    │
│ ⚙ Settings     ● │                                                                    │
└──────────────────┴────────────────────────────────────────────────────────────────────┘
  sidebar 232px, --bg-app        content --bg
```

- **Title bar (40px).** Tauri `titleBarStyle: "Overlay"`, `hiddenTitle: true`; traffic lights sit in it. Left: panel tabs (1–3, each with its folder count on hover). Centre: a VS Code-style search field that opens the existing `Palette`. Right: needs-you bell (popover stays as built) and sidebar toggle. The whole bar is a drag region.
- **Sidebar (232px, `--bg-app`, no right border in dark, hairline in light).** Groups in sentence case: Work (Canvas, Focus, Timeline, History), then **live lists** Needs you / Running (top 5 each, click opens the conversation), then Code (VS Code, Diff, Repos, Tasks), Agent (Plugins, Apps), foot: Settings + server dot. Theme toggle moves to Settings and the palette.
- **Collapsed rail (52px).** `⌘\` toggles; it auto-collapses at < 1280px and on VS Code/Diff/Focus, where full screen matters most. The rail keeps today's icons plus a count badge on Canvas when something needs you.
- **Page header (44px).** One component for every page: title + count left; quiet icon/ghost tools right; at most one primary button. Replaces each page's own toolbar.
- **Content.** Lists run full width with 24px side padding; prose (chat, history reader) caps at 820px measure and centres.

---

## 5. Components

### 5.1 Buttons and inputs
- `primary` (accent fill), `secondary` (surface-2 fill, no border), `ghost` (no fill, hover surface-2), `icon` (28px square, ghost), `danger` (err text, err-soft hover). All 32px except `icon`.
- Labelled bordered buttons disappear from headers; tools there are `icon` with tooltip + shortcut, or `ghost`.
- Inputs: `--surface-2` fill, `--border-strong` 1px, focus = accent ring 2px at 40%.
- Kbd: 13px mono on `--surface-2`, radius 4, no border.

### 5.2 Conversation card (Canvas)
```
┌─────────────────────────────────────────┐
│ ◉  Split the staging VPC            4m  │  StatusIcon + --t-ui-strong + --t-meta faint
│    Terraform: moving staging into its   │  --t-body dim, 3 lines max
│    own VPC with private subnets per AZ… │
│    ✳ Opus 4.7 · ⎇ infra  network/   +42 −7 │  --t-meta: agent icon, folder, branch, diff
└─────────────────────────────────────────┘
```
- 320px wide, 24px gutters, `--surface` + `--border`, radius `--r2`; hover = `--border-strong` + surface-2.
- Needs-you: `--warn` 1px border, no glow. Error: red icon only.
- Selection (lasso) = accent 1px border + `--accent-soft` fill.
- Zoom controls: a small `− 100% +` pill bottom-right. "Hold to talk" moves into the New conversation composer (mic button), with its shortcut in the empty state.

### 5.3 Chat
- **Header (44px):** status icon, full title (`--t-title` in full screen, `--t-ui-strong` in a card), then meta in `--text-dim` (agent · model · folders · branch). Right: icon buttons for Diff since last commit, Branch vs main, Open app, Full screen, Collapse, Close, each with tooltip + shortcut. Title gets all leftover width; icons never push it.
- **User message:** full-width block, `--surface-2`, radius `--r2`, 12/16 padding, `--t-body`. No chat bubbles; no right alignment.
- **Assistant prose:** plain `--t-body`, 820px measure.
- **Tool timeline (Warp blocks):** consecutive tool calls sit on a 1px vertical line with a StatusIcon node per call.
  - Row 36px: verb (`--t-ui-strong`), target in `--t-code-meta` dim, **relative to the conversation's folder**, right: `+3 −2` or `2.4s`, exit code only when non-zero.
  - Reads/Greps/Globs in a row collapse into "Explored 6 files ›".
  - Expanded output: mono on `--surface-2`, 320px max then scroll, copy button on hover.
  - Failure: red node, row gets `--err-soft`, `exit 1` in err; no pill.
  - Thinking: one quiet row "Thought for 12s ›".
- **Turn footer:** a "3 files changed +25 −5" block listing files with their counts; each opens the diff.
- **Working line:** "Claude is working · 1m 12s · Esc to stop", text shimmer (off under reduce-motion).
- **Permission card:** `--warn-soft` fill, 2px warn left edge, title "Allow Bash?", the command in a full-width mono block that **never wraps mid-flag** (`white-space: pre-wrap; word-break: normal`, horizontal scroll if needed), note field, then `Deny` ghost · `Allow once` primary · `Always allow` ghost, with `⏎` / `Esc` hints.
- **Composer:** one `--surface` box, radius `--r2`, `--border-strong`. Row 1 textarea (`--t-body`). Row 2 toolbar: `+` attach · folder chip ▾ (was "No folder" below the box) · agent·model ▾ · permission mode ▾ … mic · send. Send = 28px accent circle; becomes stop while working. Container query drops model and mode first when narrow (rule already in ui-craft).

### 5.4 Focus pane
- Header 40px: StatusIcon, title (ellipsis only here), agent icon, close. 1px separators, no gaps, no outer borders.
- Body uses the same message/timeline/permission components at `--t-ui` prose size; composer as above, narrow mode.
- Attention edge animation stays; colour from the status.

### 5.5 Lists (History, Repos, Tasks, Plugins, Apps, Timeline list)
The Linear pattern, one shared `GroupHeader` + `Row`:
- Group header 36px, `--surface-2` band, StatusIcon or group icon + label (`--t-ui-strong`) + count (`--t-meta` faint), `+` on the right on hover. Sticky.
- Row 40px: leading meta (id / time, `--t-meta` faint, fixed width, tabular), StatusIcon, title `--t-ui-strong`, optional breadcrumb `› parent` dim; right-aligned chips (`--t-meta`, `--surface-2` pill with a 6px colour dot), then date, then avatar/agent icon.
- Hover `--surface-2`, selected `--accent-soft`, keyboard cursor = selected.
- Right inspector (Linear project panel, 360px) for PR detail, task detail, history preview, instead of navigating away.

### 5.6 Empty states
Icon 20px, `--t-ui-strong` heading, one `--t-body` dim sentence, one button. Placed at 30% height, not dead centre of a 1440px void. Page header still shows, so the page never looks broken.

### 5.7 Popovers, palette, bell
`--surface` + `--shadow-pop`, radius `--r3`, 8px inner padding, rows 36px, section labels `--t-meta` dim sentence case, footer with kbd hints (Raycast: "Open ⏎ · Actions ⌘K").

### 5.8 VS Code
Already painted from our tokens (`src/server/vscode/uris.ts` `colorCustomizations`). Map the new ramp: sideBar = `--bg-app`, editor = `--bg`, list hover/selection = `--surface-2`/`--accent-soft`, focusBorder = `--accent`. Goal: the seam between AIDE and VS Code is invisible.

---

## 6. Page notes

| Page | Change |
|---|---|
| Canvas | Page header (title, count, Group, Sort, New). Denser cards (5.2). Remove "Connect folders" from toolbar (it lives in the panel tab menu and the empty state). |
| Expanded chat | 5.3; overlay radius `--r3`, `--shadow-pop`, opens down and sideways from the card (motto #8). |
| Focus | 5.4; header becomes the shared page header (scope select, layout, tmux). |
| Timeline | Lanes on `--bg`, entries as small cards (5.2 type), week/month labels `--t-meta` faint; seed fake data first. |
| History | Search field 40px in the page header row, not a 60px hero; filters as a segmented control; results as rows (5.5) with snippet line; reader in right inspector. |
| Repos | Grouped rows per repo: PRs (status icon = CI state), checks, deployments; PR detail in inspector with Summary / Timeline / Code tabs. |
| Tasks | Linear list exactly: groups by state, rows with tracker id, labels, date. |
| Plugins, Apps | Rows (5.5); apps keep a screenshot thumbnail in the inspector. |
| Settings | Keep nav + grouped cards; Appearance shrinks to Theme (Dark/Light/System), Accent, Density (Comfortable/Compact), Reduce motion. |

---

## 7. Plan (each phase: before/after screenshots, user looks, then next)

| Phase | Work | Done when |
|---|---|---|
| **P0 See it** | Commit a screenshot script (`scripts/shots.ts`: every page + expanded chat + 5-pane Focus, dark/light, 1280/1440/2560). Seed fake data for Timeline, History, Repos, Tasks, Plugins, Apps. | One command writes ~40 PNGs, no page is empty in `?fake=1`. |
| **P1 Tokens** | New ramp, type and size tokens, radii, status tints in `tokens.css`; old names alias the new ones. Replace every raw `font-size`/`border-radius`. | `grep "font-size: *[0-9]"` outside tokens = 0; screenshots unchanged in layout, calmer in colour. |
| **P2 Shell** | Overlay title bar + palette search, labelled sidebar with live Needs you / Running lists, collapsed rail, shared `PageHeader`. | Every page uses `PageHeader`; ⌘\ toggles; auto-collapse in Focus/Code. |
| **P3 Status** | `StatusIcon` + swap every coloured-word status for it. | Greyscale screenshot still tells all five states apart. |
| **P4 Conversation** | Card, chat header, user message, tool timeline, permission card, composer, Focus pane. | Expanded chat title never truncates at 1440; tool paths relative; no pill badges. |
| **P5 Lists** | `GroupHeader` + `Row` + inspector; apply to History, Repos, Tasks, Plugins, Apps. | Same row component in five pages. |
| **P6 Finish** | Light theme pass on every page, VS Code token map, hover/focus/press audit, motion audit, Settings → Appearance simplified. | Both themes reviewed at three widths; the VS Code seam is invisible. |

Each phase is its own commit series (`style(ui): …`). No business logic, state or API changes; `src/shared` stays untouched.

**Review rubric per screenshot** (from `refs/design-skills/pbakaus__impeccable/skill/reference/critique.md` and ui-craft): one focal point; ≤ 1 filled button; count bordered boxes (fewer than last time); nothing truncated with room to spare; numbers tabular; everything on the 4px grid; hover, focus and press exist; reads in greyscale.

---

## 8. Decisions (taken 2026-12-21: the recommended option each time)

1. **Sidebar:** labelled 232px sidebar with Needs you / Running lists; folds to a 52px rail on Focus, Diff and VS Code, under 1280px, and with ⌘\.
2. **Accent:** Iris `#7b83ff` dark / `#555ce0` light; it is also the primary button.
3. **Styles:** AIDE (house, stored as `graphite`) and VS Code (`classic`). Studio and Console are retired.
4. **Title bar:** the overlay title bar was already in place (`src-tauri/src/main.rs`); the top bar now lines up with the sidebar and holds the ⌘K search.
5. **Density:** Comfortable only.

## 9. Status

Done: P0 (`scripts/shots.ts`, fake data for every page), P1 (tokens), P2 (shell, sidebar, shared `.page-head`), P3 (`StateBadge` shape icons), P4 (card, chat, permission, composer, Focus pane), P5 as CSS on the existing list markup (History, Repos, Tasks, Plugins, Apps), P6 (VS Code chrome colour, Appearance).

Not done yet: a right-hand inspector for History/Repos (they still navigate), "Explored N files" grouping of consecutive reads, the turn-footer file list (the one-line summary stays), Timeline restyle beyond tokens, a full light-theme pass at 2560px.
