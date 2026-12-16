---
name: ui-craft
description: AIDE visual and UX rules - full screen, big type, calm professional look. Use for any UI component, page, style or animation.
---
# UI craft

**Goal:** a professional tool engineers use 8 hours a day. Calm, dense in information, never toy-like.

- **Full screen first.** No wasted chrome. Panels fill the window; side rails are slim (48–56px); modals are rare, and when used they take most of the screen.
- **Big type.** Body 16–17px, UI labels ≥ 15px, code 14–15px mono, titles 20–28px. Line height 1.5 for prose. Fonts: Inter Variable (UI), JetBrains Mono (code).
- **Use only the design tokens** in `src/ui/theme/tokens.css` (`--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--text-dim`, `--accent`, `--ok`, `--warn`, `--err`, spacing `--s1..--s8`, radius `--r1..--r3`). **No raw hex in components.**
- **Easy on the eyes:** dark theme by default, not pure black (`#0f1115`-ish), text not pure white; light theme also supported. Contrast ≥ 4.5:1 for text.
- **One accent colour.** Status colours only for status (needs-you = warn, done = ok, error = err).
- **4/8 spacing grid.** Align everything; consistent radii.
- **Motion ≤ 200ms**, ease-out, only to explain change (a card growing into a chat). Respect `prefers-reduced-motion`.
- **Keyboard-first:** every main action has a shortcut; visible focus rings; `Esc` closes; `Cmd+K` searches.
- **Accessible:** real buttons, labels, `aria-live` for status changes.
- **Empty states teach**: one sentence + one primary action.
- **No decorative gradients, emoji or icon soup.** One icon set (lucide-react), 18–20px.
- Check your work with a screenshot at 1440×900 and 2560×1440 before reporting.
