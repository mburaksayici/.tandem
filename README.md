<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/tandem-wordmark-dark.svg">
    <img src="assets/brand/tandem-wordmark-light.svg" alt="tandem" height="56">
  </picture>
</p>

<h1 align="center">.tandem: an open-source agentic development environment (ADE)</h1>

<p align="center"><b>Optimised for your focus. The bottleneck isn't the human, it's the IDE.</b><br>A free desktop app to run Claude Code, Codex, Gemini CLI, OpenCode and any ACP agent in parallel, without getting lost in chat windows.<br>Works on macOS, Windows and Linux with the agents and plans you already have.</p>

<p align="center"><a href="https://github.com/mburaksayici/.tandem/releases/latest"><b>Download</b></a> · <a href="#install">Install in one line</a> · <a href="#whats-inside">Features</a> · <a href="#supported-coding-agents">Supported agents</a></p>

<p align="center">
  <a href="https://youtu.be/wHV1DYf2708"><img src="assets/launch-video.jpg" alt="Watch the 4-minute .tandem video: Your IDE is the bottleneck" width="640"></a>
  <br><a href="https://youtu.be/wHV1DYf2708">Watch the video (3:48)</a> · <a href="https://youtube.com/shorts/cJJlp3GkN7o">55-second version</a>
  <br>If .tandem helps you, a ⭐ helps other developers find it.
</p>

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
- We can keep up. Today's IDEs, built for one chat at a time, are what wears us out.
- We build products, and some of us need a task manager next to the agents.
- We use internal tools a lot, and they need a home.
- We run many conversations at once and need to manage them.

## What's inside

<p align="center"><img src="assets/gifs/tour.gif" alt="A tour of tandem: Canvas, Focus, Needs you, Tasks, Diff, Repos, Apps and History"></p>

<table>
<tr>
<td width="50%" valign="top">
<h3>Focus: every agent side by side</h3>
<p>All running conversations sit side by side, one pane each. Enlarge one to work in it, start a new one with N. A pane comes back when its agent asks you something or finishes, with a beep.</p>
<img src="assets/gifs/focus.gif" alt="Focus: every agent side by side">
</td>
<td width="50%" valign="top">
<h3>Drive it with arrows</h3>
<p>The arrow keys reach everything: Focus panes, the top bar, the sidebar, every page and its controls. Enter goes in, Esc comes back out. No mouse needed.</p>
<img src="assets/gifs/arrows.gif" alt="Driving tandem with the arrow keys">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Canvas: a panel is a project</h3>
<p>Each conversation is a card with a title and a summary. Hover a card to grow it, click it to open the chat. A panel connects many repos and folders, git or not, to the conversations that need them.</p>
<img src="assets/gifs/canvas.gif" alt="Canvas: a panel is a project">
</td>
<td width="50%" valign="top">
<h3>Needs you: one queue, from any page</h3>
<p>When an agent asks for permission or a question, the bell counts it. Allow or deny right there, without opening the conversation. Its Git tab has CI, deploys and PR comments, by repo.</p>
<img src="assets/gifs/needs.gif" alt="Needs you: one queue, from any page">
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<h3>Channels: your agents, like Slack</h3>
<p>One switch turns the canvas into channels. Each panel is a workspace, each group a channel, each conversation a message. Type in the channel and the agent answers in a thread. Catch up lists every agent that needs you or just finished, from every panel.</p>
<img src="assets/gifs/channels.gif" alt="Channels: your agents, like Slack">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Repos: CI/CD and PRs are part of the work</h3>
<p>GitHub, GitLab, Bitbucket, Azure DevOps, Gitea/Forgejo and AWS CodeCommit. An inbox of what needs a decision, and a lane per environment with the deployed commit, its branch or tag, and the conversation that made it. Hand review-bot comments (CodeRabbit and others) to any agent, then push and reply on each thread in one click.</p>
<img src="assets/gifs/repos.gif" alt="Repos: review comments to an agent, then push and reply">
</td>
<td width="50%" valign="top">
<h3>Diff: read the code, not the chat</h3>
<p>Each turn lists the files it changed, from a snapshot taken around the turn, git or not. Open one to see its diff in a VS Code editor, with the conversation docked on the right.</p>
<img src="assets/gifs/diff.gif" alt="Diff: read the code, not the chat">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Tasks: your task manager inside the IDE</h3>
<p>Connect Jira, monday.com, Trello, Smartsheet, Asana, ClickUp or Redmine. Your assigned tasks show up here, and one click starts a conversation with the task as its first prompt.</p>
<img src="assets/gifs/tasks.gif" alt="Tasks: your task manager inside the IDE">
</td>
<td width="50%" valign="top">
<h3>Apps: internal tools are first-class</h3>
<p>Apps your conversations built or ran are kept here, each with how to start it and a screenshot of how it looks.</p>
<img src="assets/gifs/apps.gif" alt="Apps: internal tools are first-class">
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>History: closed is not gone</h3>
<p>Search every conversation, open or closed, including the ones imported from your agents. Read an old one, or bring it back and continue.</p>
<img src="assets/gifs/history.gif" alt="History: closed is not gone">
</td>
<td width="50%" valign="top">
<h3>Timeline: the work log</h3>
<p>Each conversation leaves an entry when it closes, on a git graph with a lane per folder and the commits it made.</p>
<img src="assets/gifs/timeline.gif" alt="Timeline: the work log on a git graph">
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

## Supported coding agents

tandem is a redirector: browsing, MCP and skills belong to the agent. Claude Code runs through the Agent SDK. Codex, Gemini CLI, OpenCode, Pi, OpenClaw, Cline, Hermes Agent, CodeBuddy, Kimi Code, MiniMax Code, Grok, Cursor, DeepSeek, Qoder, Google Antigravity, Kiro CLI, ZCode, TRAE CLI and Command Code run over ACP, and so does any other ACP agent.

If an agent isn't on your machine yet, install it, sign in once in the terminal, then pick it in tandem:

| Agent | Install |
|---|---|
| Claude Code | [Setup guide](https://docs.anthropic.com/en/docs/claude-code) |
| Codex | `npm i -g @openai/codex @agentclientprotocol/codex-acp` |
| Gemini CLI | `npm i -g @google/gemini-cli` |
| OpenCode | `npm i -g opencode-ai` |

For any other agent that isn't installed, tandem shows the command or link you need.

- **Bring your history.** On first run tandem imports your past sessions from every agent you use, so old work is searchable and can be continued.
- **Remote Control.** Turn it on for a Claude chat and carry on from the Claude mobile app. Other agents get the same switch once they offer remote access.

## Privacy and where your data lives

- Everything runs on your machine. The UI talks to a local server on `127.0.0.1` that checks a fresh token on every request.
- Conversations, search, snapshots and apps live in `~/.tandem`. Delete that folder to remove them.
- Code-host tokens you save go in the macOS Keychain. On Windows and Linux, saving in the app isn't there yet: tandem reads `GH_TOKEN`, `GITLAB_TOKEN`, `GITEA_TOKEN`, `AZURE_DEVOPS_EXT_PAT` or your AWS keys from the environment, or your `gh` and AWS CLI logins.
- There is no telemetry. Your prompts go only to the agents you run. tandem itself connects to the code hosts and trackers you set up, to GitHub to check for updates, and once to download VS Code.

## Build from source

```sh
bun install
bun run tauri dev   # full app
bun test            # tests
```

Tauri 2 shell, Bun sidecar server, React UI. The product mottos are in [MOTTOS.md](MOTTOS.md).

## License

[MIT](LICENSE)



