<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/tandem-wordmark-dark.svg">
    <img src="assets/brand/tandem-wordmark-light.svg" alt="tandem" height="56">
  </picture>
</p>

<p align="center"><b>The bottleneck is people, not models.</b><br>A desktop IDE for running many coding agents without getting lost in chat windows.</p>

---

We read Hacker News. In [What 372 HN Developers Actually Run for Agentic Coding](https://mburaksayici.com/blog/2026/12/13/agentic-coding-setups-hn.html), the limit people hit isn't the model. It's them: most top out at around five agents, and *"mentally I can't coordinate more than 3 or so coding tasks."* tandem is built around that limit. It groups the work, tells you when an agent needs you, and keeps everything searchable.

## Canvas: a panel is a project

Each conversation is a card with a title and a summary. Hover a card to grow it, and click it to open the chat. A panel connects many repos and folders, git or not, to the conversations that need them.

![Canvas](assets/gifs/canvas.gif)

## Focus: every agent at once

All running conversations sit side by side. A pane comes back when its agent needs you or finishes, and you get a beep for each.

![Focus](assets/gifs/focus.gif)

## History: closed is not gone

Search every conversation, open or closed. Read an old one, or bring it back and continue.

![History](assets/gifs/history.gif)

## Repos: CI and PRs are part of the work

Each repo shows its failing checks, open PRs, review state and deployments.

![Repos](assets/gifs/repos.gif)

## Apps: internal tools are first-class

Apps your conversations built or ran are kept here, each with how to start it and a screenshot of how it looks.

![Apps](assets/gifs/apps.gif)

## Agents

tandem is a redirector. Browsing, MCP and skills belong to the agent. It runs Claude Code through the Agent SDK, and Codex, Gemini CLI and OpenCode over ACP. Other ACP agents come next.

## Run it

```sh
bun install
bun run tauri dev   # full app
bun test            # tests
```

Tauri 2 shell, Bun sidecar server, React UI. The product mottos are in [MOTTOS.md](MOTTOS.md).

## License

[MIT](LICENSE)
