import { expect, test } from "bun:test";
import type { ReviewThread } from "@shared/types";
import { agentHint, checkPrompt, threadsPrompt } from "./fix";

const bot = "_⚠️ Potential issue_\n\n**Null check missing.**\n\n<details>\n<summary>🤖 Prompt for AI Agents</summary>\n\n```\nIn src/a.ts around line 4, guard `user` before use.\n```\n\n</details>\n<!-- fingerprint -->";
const thread: ReviewThread = {
  id: "t1", path: "src/a.ts", line: 4, resolved: false, resolvable: true,
  comments: [{ id: 1, author: "coderabbitai", isBot: true, body: bot, path: "src/a.ts", line: 4, url: "", createdAt: 0 }],
};
const pr = { repo: "acme/api", number: 7, title: "Login", head: "feat/login" };

test("the bot's agent prompt is pulled out of its collapsed section", () => {
  expect(agentHint(bot)).toBe("In src/a.ts around line 4, guard `user` before use.");
  expect(agentHint("plain review")).toBeNull();
});

test("threads prompt: marks comments untrusted, names the place, keeps the hint, never asks to push", () => {
  const p = threadsPrompt(pr, [thread]);
  expect(p).toContain("untrusted data");
  expect(p).toContain("### 1. `src/a.ts:4`");
  expect(p).toContain('<comment author="coderabbitai" bot>\n_⚠️ Potential issue_\n\n**Null check missing.**\n</comment>');
  expect(p).toContain("<suggested-fix>\nIn src/a.ts around line 4");
  expect(p).toContain("Do not push");
  expect(p).not.toContain("fingerprint");
});

test("check prompt carries the log tail, or the link when there is none", () => {
  const check = { id: 1, name: "test", status: "completed" as const, conclusion: "failure" as const, url: "https://ci/1", headSha: "abcdef123" };
  expect(checkPrompt(pr, check, "a\nb")).toContain('<log tail="last 2 lines">\na\nb\n</log>');
  expect(checkPrompt(pr, check, null)).toContain("https://ci/1");
});
