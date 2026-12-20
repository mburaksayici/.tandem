# Agent IDE Research: What People Complain About, and the Gap to Build For

*Researched 2026-12-16. Sources: your blog post (372 HN setups), HN threads, GitHub issues, vendor forums, DEV.to and blogs, analyst and vendor reports. Reddit and X were mostly not indexable, so that sentiment is missing. Vendor statistics are marked (vendor) and were not checked.*

---

## 1. TL;DR

- **The human is the bottleneck, not the model.** Developers top out at about 3–5 agents. The limits are review, attention, and knowing which agent needs them ([blog](https://mburaksayici.com/blog/2026/12/13/agentic-coding-setups-hn.html), [Osmani](https://addyosmani.com/blog/orchestration-tax/), [Willison](https://simonwillison.net/2025/Oct/5/parallel-coding-agents/)).
- **Every orchestrator is organised as one repo = one workspace = one worktree = one PR.** Real work in companies doesn't look like that: it spans service + infra + docs repos, non-git folders, scratch dirs, internal tools and markdown specs.
- **None of the tools does all three of these:** group sessions across several repos and folders, keep a real code editor, and review markdown or docs properly.
- **Canvas tools** (codeg, Cate, OpenCove, Maestri) handle the spatial side but aren't coding-native. **Coding tools** (Cursor 3, Codex, Conductor) are turning into chat dashboards and hiding the code, and users are angry about it.
- **Enterprises need governance:** audit, "who approved", SSO, cost caps and self-hosting. Indie orchestrators have none of it. The enterprise-grade ones each lock you to one vendor (GitHub Agent HQ, Claude, JetBrains Air).

---

## 2. Your blog: key data points

From [What 372 HN Developers Actually Run](https://mburaksayici.com/blog/2026/12/13/agentic-coding-setups-hn.html) ([HN](https://news.ycombinator.com/item?id=50366117)):

- About 5 concurrent agents is typical. Everyone running more than 10 built their own tooling.
- **23% built custom tools on top of agents.** 22% use a coordinator, 14% tmux, 13% a sandbox or VM, 5% one worktree per agent.
- 32% use both Claude and OpenAI models, and 39% use at least one open-weight model. **The tool must be agent- and model-agnostic.**
- Custom UX patterns that worked:
  - a canvas of task cards, each card an agent with its own worktree
  - one "needs you" queue
  - an inbox (snooze, settle, archive)
  - audio cues (a bell when a task is done, a gong when an agent has a question)
  - "review the result, not the diff": demo pages and videos
  - diagrams of the system
- Quotes:
  - "Mentally I can't coordinate more than 3 or so coding tasks."
  - "The bottleneck is me understanding what code is going in."
  - "With my custom UX, I can do 20+ with fun."

---

## 3. Developer complaints, ranked

| # | Theme | How common | Evidence |
|---|---|---|---|
| 1 | **Review and merge is the bottleneck** | Very high | Osmani: "The right number of parallel agents is how many you can actually code review properly." LinearB (vendor): 98% more PRs, 91% longer review. Faros (vendor): median review time +441%. No combined review across coupled parallel changes ([DEV](https://dev.to/stravukarl/what-actually-breaks-when-you-run-5-claude-code-agents-in-parallel-1lbd)). |
| 2 | **Attention and context-switch fatigue** | Very high | "Your cognitive bandwidth doesn't parallelize" ([Osmani](https://addyosmani.com/blog/cognitive-parallel-agents/)). "You forget which terminal is working on which branch" ([DEV](https://dev.to/johannesjo/why-multitasking-with-ai-coding-agents-breaks-down-and-how-i-fixed-it-2lm0)). [Ask HN](https://news.ycombinator.com/item?id=46682551): "could not meaningfully run more than three sessions." |
| 3 | **Which agent needs me?** | High | At least 8 Show HN tools exist just for this (cmux, Agent Notify, Termoil, jmux…). "losing track of which terminal is blocked on a permission prompt" ([PH](https://www.producthunt.com/p/vibecoding/running-3-4-claude-code-codex-sessions-at-once-what-breaks-first-for-you)). A session list shows *that* an agent waits, not *why*. |
| 4 | **Worktree pain** | High (among worktree users) | "solves code isolation, not environment isolation": deps not installed, `.env` not copied, port 3000 clashes, shared dev database ([DEV](https://dev.to/rohansx/every-ai-agent-tool-creates-git-worktrees-none-of-them-make-worktrees-actually-work-3ae9)). Cursor worktrees ate 140 GB ([forum](https://forum.cursor.com/t/windows-request-to-disable-automatic-worktree-creation-critical-disk-space-issue/146189)). |
| 5 | **Slop and comprehension debt** | High, intense among seniors | "You have zero fucking idea what's going on" ([Zechner via Willison](https://simonwillison.net/2026/Mar/25/thoughts-on-slowing-the-fuck-down/)). Comprehension 17% lower with AI ([Osmani](https://addyosmani.com/blog/comprehension-debt/)). "babysitting agents who throw walls of markdown and code at me" ([Scrum.org](https://www.scrum.org/resources/blog/babysitting-ai-developing-factory)). |
| 6 | **Cost and limits, no visibility** | High, in bursts | Four parallel sessions used a weekly limit in about 4 hours ([DEV](https://dev.to/elon_musk_670ca8511eb3895/claude-code-burned-through-my-entire-weekly-limit-in-4-hours-heres-what-i-learned-5hc3)). People run several accounts to get past caps (blog). "Parallel agents buy speed with tokens" ([crystl](https://crystl.dev/blog/usage-limit-multiple-agents/)). |
| 7 | **Lost in windows; tmux workarounds** | High | "ten different terminal windows open, accidentally typing commands into the wrong one… I was babysitting terminal processes" ([Hackernoon](https://hackernoon.com/i-was-drowning-in-claude-code-sessions-heres-how-i-hacked-my-way-out)). 8–12 tiled Ghostty windows; tree-style tabs hacked into WezTerm. |
| 8 | **The IDE became a chat dashboard** | Medium (Cursor 3 backlash) | "it hides the most important part, the code" / "I actually want to look at my codebase" ([forum](https://forum.cursor.com/t/please-stop-pushing-the-agent-window-so-aggressively-in-ide/160204)). Broken LSP and cmd-click in the Agents Window ([forum](https://forum.cursor.com/t/cursor-3-0-agentic-ide-huge-potential-but-blocked-by-key-usability-gaps/156803)). |
| 9 | **Session history, search, resume** | Medium | /resume regressions ([#26123](https://claudeissues.com/issue/26123-bug-resume-is-broken-session-history-inaccessible-since-v2-1-31-3-root-causes-id)). "1,063 conversations and couldn't find anything" ([claude-grep](https://dev.to/coolcorexix/i-had-1063-claude-code-conversations-and-couldnt-find-anything-so-i-built-claude-grep-45k2)). Handing context between Claude and Codex is copy-paste. |
| 10 | **Markdown plan and spec review** | Medium, growing | 2,577 lines of spec for 689 lines of code, plus 3.5 hours of review ([spec rot](https://dev.to/irr123/rotten-specs-83a)). A plan was approved and came back as a 4,000-line PR across 40 files ([Builder](https://www.builder.io/blog/claude-code-plan)). |
| 11 | **Editors are built for writing code, not for understanding agent-written code** | Medium (one thread, 35 votes; same voice as #5) | [r/ClaudeAI, "We don't write code anymore, but still use IDEs that suck for the new way of coding"](https://www.reddit.com/r/ClaudeAI/) (u/astashov, ~mid-2026). A senior engineer who is still accountable: "every single day you feel you lose control over the codebase", "reviewing … just doesn't give you the same understanding as if you'd write it yourself". Asks for: (a) all of a session's changes in one tab, files left, diffs right; (b) accept / reject / comment per change, comments also on surrounding code, all sent to the same chat; (c) an **agent-generated code walkthrough** (CodeTour-style: popovers on the important changes, prev/next, clickable references); (d) all of it tied to the live Claude Code session; would pay for it. Replies: "just use Copilot / Antigravity / IntelliJ diff" (it exists, but the agent link is poor); "own the design: skeleton first, review it, then let it code" (plan-level review, not diff-level); Conductor, Orca, intentic.dev, Graphite and CodeRabbit suggested; one reply has the agent drive neovim in tmux as the tour guide. Others gave up on IDEs for neovim + tmux + worktrees. |

**Pattern:** themes 1, 2, 3 and 7 are one problem. The human is a single serial reviewer and decision-maker, and tools show a list of sessions instead of a **prioritised queue of decisions**.

---

## 4. Enterprise and startup reality

### Multi-repo is the norm, and every tool breaks on it
- Cross-repo benchmark (WideSWE): full success on only 10.8–42.5% of tasks. The top failure is not knowing which other repos need changes ([Qodo, vendor](https://www.qodo.ai/glossary/what-is-cross-repo-context-for-coding-agents/)).
- **Copilot agent** is sandboxed to one repo ([discussion](https://github.com/orgs/community/discussions/190627)).
- **Cursor** multi-root:
  - the Changes tab shows only one repo ([forum](https://forum.cursor.com/t/unable-to-view-changes-for-multi-root-workspaces/167005))
  - agents end their turn early ([forum](https://forum.cursor.com/t/multi-repo-workspace-causes-agent-turns-to-terminate-early/169484))
  - someone requested worktrees for multi-repo folders whose root isn't git ([forum](https://forum.cursor.com/t/feature-request-etz-style-unified-worktree-branch-support-for-multi-repo-non-git-root-folders/155985))
- **Codex app:** the review pane only targets the primary repo ([forum](https://community.openai.com/t/reviewing-changes-from-multiple-git-repos-worktrees-per-project/1384405)).
- **Claude Code** requests:
  - workspace mode ([#35362](https://github.com/anthropics/claude-code/issues/35362))
  - saved `--add-dir` workspaces ([#45643](https://github.com/anthropics/claude-code/issues/45643))
  - only the first root's CLAUDE.md is loaded ([#57243](https://github.com/anthropics/claude-code/issues/57243))
  - "one session = one repo = one branch = one PR" ([#23627](https://claudeissues.com/issue/23627-feature-multi-repository-support-for-remote-web-sessions))
- **Cross-repo changes aren't atomic.** There is no "change set" spanning several PRs ([Nx](https://nx.dev/blog/the-missing-multiplier-for-ai-agent-productivity)).

### Non-git, scratch and internal-tool folders
- Claude Code `--worktree` fails outside git even with hooks configured ([#32974](https://claudeissues.com/issue/32974-bug-worktree-fails-in-non-git-repos-even-when-worktreecreate-hook-is-configured)).
- The worktree-based orchestrators all require git: Conductor, Superset/Paradev, Vibe Kanban, Claude Squad, Sculptor, Emdash.
- Tools that do allow plain folders lose isolation, diffs and review.
- **No tool snapshots a non-git folder to give you a reviewable diff.**

### You still need to read code
- "Codebase cognitive debt" is rated **Caution** by the [Thoughtworks Radar](https://www.thoughtworks.com/radar/techniques/codebase-cognitive-debt).
- METR: experienced developers were 19% *slower* on their own large codebases with AI (cited second-hand).
- [Sourcegraph](https://sourcegraph.com/blog/agentic-coding): developers **search more**, not less, after an AI rollout.
- Large systems need LSP, go-to-definition, call graphs and search, **inside agent worktrees too**. Cursor turns LSP off there by default ([forum](https://forum.cursor.com/t/update-on-git-worktree-support-broken-lsp-ai-features/166479)).

### Docs, specs and ADRs
- Specs drift from the code, have no stable IDs, and are checked against the code only once the work is done ([GEICO](https://www.geico.com/techblog/an-introduction-to-spec-driven-development/), [InfoQ](https://www.infoq.com/articles/enterprise-spec-driven-development), [arXiv](https://arxiv.org/pdf/2608.25202)).
- **No tool is built for reviewing ADRs or design docs.**
- Only Kiro (Markdown Review) and Nimbalyst (WYSIWYG markdown) treat markdown as first-class.

### Governance, cost and trust
- Only 30% of teams have full governance over AI coding tools ([Black Duck](https://www.blackduck.com/resources/analyst-reports/state-of-ai-powered-software-development.html)).
- Auditors now ask "who approved this agent MR?" ([IT Brief](https://itbrief.news/story/as-agentic-development-accelerates-workflow-auditability-becomes-a-bottleneck)). SOC 2 change management assumes a human author and a human approver.
- Compliance "systematically eliminates the fastest AI coding tools" ([VentureBeat](https://venturebeat.com/technology/github-leads-the-enterprise-claude-leads-the-pack-cursors-speed-cant-close)).
- Agents ignored a live budget counter across more than 14k messages, so budget limits have to be enforced **outside** the agent ([Ramp](https://labs.ramp.com/research/coding-agents-ignore-spend/)).
- Median spend is about $213 per engineer per week (vendor).
- Sharing sessions and prompts across a team isn't supported natively. People build their own ([Lethain](https://lethain.com/sharing-claude-transcripts/)), and the [Thoughtworks Radar](https://www.thoughtworks.com/radar/techniques/curated-shared-instructions-for-software-teams) calls writing prompts from scratch individually an anti-pattern.

---

## 5. Competitor map

| Tool | Layout | Multi-repo | Non-git | Code/docs review | Main complaint |
|---|---|---|---|---|---|
| **codeg** (Apache-2.0) | Infinite canvas: chats, files, terminals, notes; about 20 agents via ACP | Repo panel; multi-folder not documented | Not documented | Diffs, 3-pane merge, PR panel | Young project; not built around coding |
| **Infinitary** (MIT) | **Not a canvas**: a "first mate" orchestrator hands tasks to "crewmates"; decisions arrive as a card deck | Not documented | Project copies | Risk/proof summaries, Merge button | Young project |
| **Conductor** (closed, Mac) | Sidebar, one worktree per workspace | One repo per workspace | No | Diff, checks, PR | No multi-repo; `.env` not copied; no sandbox |
| **Superset → Paradev** (MIT) | Sidebar by project; worktree with terminal, diff, browser | Several projects, each separate | No (git required) | Line comments sent to the agent | No per-worktree databases or ports; Mac only |
| **Vibe Kanban** | Kanban board → worktrees | An issue can link several repos | No | Diff plus comments | **Company shut down Apr 2026** |
| **Claude Squad** (AGPL) | tmux TUI | No | No | Basic diff | Looks abandoned |
| **Nimbalyst** (ex-Crystal) | Sessions plus WYSIWYG markdown editor | Limited | Partly | Inline review | Electron is heavy; no remote/SSH |
| **Cursor 3** | Agents Window, 8 parallel agents | Buggy multi-root | Local agents yes | Changes tab | "Hides the code"; broken LSP |
| **Zed** | Threads sidebar, several projects | **Yes**, but each thread belongs to one project | Yes | Editor diffs | Closest to a coding-native multi-project tool |
| **Codex app** | Projects → threads | Review only on the primary repo | Local mode yes | Review pane | Usage limits |
| **Claude Code Desktop** | Session sidebar, panes | Cloud yes; locally, added dirs lose the worktree | Yes | Diff comments | Grouping lost after the redesign; "where was I?" |
| **GitHub Agent HQ** | Mission Control | One repo per task | No | Native PR review | GitHub only; best governance |
| **Antigravity 2.0** | Separate Agent Manager | Multi-root broken | Yes | Artifacts | IDE/agent split called a regression |
| **Kiro** | Spec-driven IDE | Multi-root | Yes | **Markdown Review** | Pricing |
| **JetBrains Air** | Sessions across projects | Yes | n/a | n/a | New; enterprise via Air Governance |
| **Others** | Emdash, Kandev (worktree per repo), Augment Intent, canvas apps (Cate, OpenCove, Maestri, TermCanvas) | | | | |

Also shut down: Terragon (Jan 2026). This is a high-churn category, so durability and openness are selling points.

---

## 6. Gaps nobody fills

1. **A workstream spanning several repos and folders.** Group repo A + repo B + infra + a docs folder + a scratch dir into one unit, with sessions, one review surface and one linked change set (several PRs merged together).
2. **First-class non-git folders.** Snapshot-based diff, undo and review for plain folders: internal tools, data dirs, ops scripts, notes.
3. **A decision queue instead of a session list.** One prioritised inbox: needs approval / has a question / done and ready to review / failed. It should say *why* each agent is waiting, with sound and OS notifications.
4. **Real code navigation that is still central.** LSP, search and go-to-definition working inside every agent's worktree. The editor is a first-class view, not "legacy mode".
5. **Rendered markdown review.** Review plans, specs, ADRs and READMEs written by many agents as rendered docs with inline comments sent back to the agent, plus a combined plan review across sessions.
6. **Environment isolation, not just code isolation.** Per-worktree `.env` copy, dependency install, port allocation and database/service branching.
7. **Agent- and vendor-neutral.** Claude, Codex, open-weight models and custom harnesses (ACP is the emerging protocol). 32% of developers mix vendors, and cross-model review is common.
8. **Shared history that you can search.** One searchable history across agents and repos, with handoff between agents and resume.
9. **Enterprise layer that doesn't lock you to one vendor.** Audit log of prompts, tool calls and approvals; "who approved" provenance; budgets enforced outside the agent; SSO; self-hostable.
10. **Comprehension tools, not just review tools.** An agent-written walkthrough of a change set: ordered steps by logical flow (not alphabetical files), each with a short explanation and a link to the code, plus a "what does this do to the architecture" view. Review comments (on changed and surrounding lines) go straight into the same agent session. Today people prompt for a walkthrough ad hoc or script it with tmux. Source: complaint #11.

---

## 7. Product direction (draft)

**Core abstraction: Workstream** (not repo, not chat).
`Workstream = {folders: [git repos, non-git dirs, scratch], sessions: [agents], docs: [md], change set}`.
It matches how companies work: "billing migration" touches `billing-svc`, `infra`, `docs` and a scratch folder.

**Layout: a hybrid, not pure canvas and not pure tabs.**
- **Left:** a tree of Workstreams → folders → sessions. This is grouping that survives 20+ sessions; Claude Desktop users complained when theirs was lost.
- **Center:** a real editor (VS Code/Monaco + LSP) *or* a canvas view per workstream. The canvas is optional for spatial thinkers (codeg's strength); the editor never becomes "legacy mode" (Cursor 3's mistake).
- **Right/top:** the **Needs-You inbox** across all workstreams, with a reason, priority and sound cue. This is the single biggest-pain feature.
- **Review mode:** one combined review per workstream across repos (code diffs + rendered markdown + snapshot diffs for non-git folders) → approve → linked PRs.

**MVP order (smallest set that proves the thesis):**
1. Workstreams over several folders (git and non-git), running existing CLI agents (Claude Code, Codex, OpenCode) in PTYs. Don't build an agent.
2. Needs-You inbox: parse agent state and hooks (Claude Code hooks, Codex notify) for waiting, done and error.
3. Editor with LSP + file tree + search, scoped to the workstream.
4. Combined review: git diff per repo + snapshot diff for non-git + rendered markdown with comments sent back to the agent.
5. Later: per-worktree environment setup, linked PRs across repos, searchable history, audit log, team sharing, budgets.

**Positioning:** "The IDE for teams with more than one repo." Coding-native, agent-agnostic and open source. Many tools in this category have shut down (Vibe Kanban, Terragon, Crystal), so open source is a durability argument.

**Risks:**
- Big players are converging fast: Zed already has multi-project threads, and JetBrains Air shows sessions across projects.
- The review bottleneck is a human limit. UI can only help it so far, so prioritising and summarising matter more than adding parallelism.
