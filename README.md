<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/tandem-wordmark-dark.svg">
    <img src="assets/brand/tandem-wordmark-light.svg" alt="tandem" height="56">
  </picture>
</p>

<p align="center"><b>The bottleneck is people, not models.</b><br>A desktop IDE for running many coding agents without getting lost in chat windows.</p>

---

[372 developers on Hacker News](https://mburaksayici.com/blog/2026/12/13/agentic-coding-setups-hn.html) described how they code with agents.

- Most top out at around 5 agents at once.
- Constantly switching between tabs/conversation is human's context limit.
- Everyone running more than 10 agents built their own tooling to do it.
- *"The bottleneck is me understanding what code is going in."*
- One queue for “needs my input” for all conversations/agents.
- A bell when a task finishes and “a gong when a question needs an answer”.
- "Rarely need to open the code", but they need it. 
**They use:** Claude Code (36%), Codex (26%), Pi (20%), OpenCode (19%). 30% run two or more agents.

**They built their own:** 86 of them (23%) made their own tooling: task boards, launchers, dashboards and review steps. 81 (22%) run agents through a coordinator, and 52 (14%) live in tmux. All four people running more than 10 agents built their own.

I had the same complaints, so I built **.tandem**:
- We are engineers. We still inspect code, even if it is only 5% of it.
- Mental context switching wears us out, and the UI is one more bottleneck.
- We build products, and some of us need a task manager next to the agents.
- We use internal tools a lot, and they need a home.
- We run many conversations at once and need to manage them.

## What's inside

<p align="center"><img src="assets/gifs/tour.gif" alt="A tour of tandem: Canvas, Focus, Needs you, Tasks, Diff, Repos, Apps and History"></p>

<table>
<tr>
<td width="50%" valign="top">
<h3>Focus: an IDE you drive with arrows</h3>
<p>All running conversations sit side by side. Move between panes, groups and panels with the arrow keys, no mouse needed. <b>New: Needs you.</b> A pane comes back when its agent asks you something or finishes, with a beep, and the top bar keeps one queue of everything waiting on you.</p>
<img src="assets/gifs/focus.gif" alt="Focus: an IDE you drive with arrows">
</td>
<td width="50%" valign="top">
<h3>Canvas: a panel is a project</h3>
<p>Each conversation is a card with a title and a summary. Hover a card to grow it, click it to open the chat. A panel connects many repos and folders, git or not, to the conversations that need them.</p>
<img src="assets/gifs/canvas.gif" alt="Canvas: a panel is a project">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Tasks: your task manager inside the IDE</h3>
<p>Connect Jira, monday.com, Trello, Smartsheet, Asana, ClickUp or Redmine. Your assigned tasks show up here, and one click starts a conversation with the task as its first prompt.</p>
<img src="assets/gifs/tasks.gif" alt="Tasks: your task manager inside the IDE">
</td>
<td width="50%" valign="top">
<h3>Diff: read the code, not the chat</h3>
<p>Each turn lists the files it changed. Open one to see its diff in a VS Code editor, with the conversation docked on the right. One click opens it in a full VS Code window.</p>
<img src="assets/gifs/diff.gif" alt="Diff: read the code, not the chat">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Apps: internal tools are first-class</h3>
<p>Apps your conversations built or ran are kept here, each with how to start it and a screenshot of how it looks.</p>
<img src="assets/gifs/apps.gif" alt="Apps: internal tools are first-class">
</td>
<td width="50%" valign="top">
<h3>Repos: CI/CD and PRs are part of the work</h3>
<p>Each repo shows its failing checks, open PRs, review state and deployments.</p>
<img src="assets/gifs/repos.gif" alt="Repos: CI/CD and PRs are part of the work">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>History: closed is not gone</h3>
<p>Search every conversation, open or closed. Read an old one, or bring it back and continue.</p>
<img src="assets/gifs/history.gif" alt="History: closed is not gone">
</td>
<td width="50%" valign="top">
<h3>Needs you: one queue, from any page</h3>
<p>When an agent asks for permission or a question, the top bar counts it. Open the queue and allow or deny it right there, without opening the conversation.</p>
<img src="assets/gifs/needs.gif" alt="Needs you: one queue, from any page">
</td>
</tr>
</table>

## Install

Download the installer for your system from the [latest release](https://github.com/mburaksayici/.tandem/releases/latest), or use the one-line installer:

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/mburaksayici/.tandem/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/mburaksayici/.tandem/main/install.ps1 | iex
```

| System | File |
|---|---|
| macOS, Apple Silicon | `tandem_<version>_aarch64.dmg` |
| macOS, Intel | `tandem_<version>_x64.dmg` |
| Windows 10/11 | `tandem_<version>_x64-setup.exe` |
| Ubuntu, Debian | `tandem_<version>_amd64.deb` (`_arm64.deb` on ARM) |
| Fedora, RHEL | `tandem-<version>-1.x86_64.rpm` (`.aarch64.rpm` on ARM) |
| Any Linux (x64) | `tandem_<version>_amd64.AppImage` |

tandem drives the agents you already have. Install at least one first, for example [Claude Code](https://docs.anthropic.com/en/docs/claude-code), and sign in to it.

<details>
<summary>If your system blocks the app</summary>

- **macOS** says "tandem is damaged" or "cannot be opened" (downloaded dmg only; the one-line installer avoids this): run `xattr -dr com.apple.quarantine /Applications/tandem.app`, then open it again.
- **Windows** SmartScreen says "Windows protected your PC": click **More info**, then **Run anyway**.
- **AppImage** says FUSE is missing: `sudo apt install libfuse2`.

</details>

tandem updates itself: when a new version is out, it asks to install it and restart.

## Agents

tandem is a redirector. Browsing, MCP and skills belong to the agent. It runs Claude Code through the Agent SDK, and Codex, Gemini CLI and OpenCode over ACP. Other ACP agents come next.

## Build from source

```sh
bun install
bun run tauri dev   # full app
bun test            # tests
```

Tauri 2 shell, Bun sidecar server, React UI. The product mottos are in [MOTTOS.md](MOTTOS.md).

## License

[MIT](LICENSE)
