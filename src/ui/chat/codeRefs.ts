// Code references from VS Code: `models.py:71-78` pills in the composer, and what they say to the agent.
import type { CodeRef } from "@shared/types";

const lines = (r: CodeRef) => (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`);

/** What the pill shows: the file name and lines. */
export const refLabel = (r: CodeRef) => `${r.path.split("/").at(-1)}:${lines(r)}`;

/** The pill, written out for the agent: where the lines are (worktree or branch) and the lines themselves. */
export function refPrompt(r: CodeRef) {
  const fence = "`".repeat(Math.max(3, ...[...r.text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const lang = /\.(\w+)$/.exec(r.path)?.[1] ?? "";
  return `${r.absPath}:${lines(r)}${r.where ? ` (${r.where})` : ""}\n${fence}${lang}\n${r.text}\n${fence}`;
}

/** Is the pasted text exactly the selection VS Code reported? Line endings and trailing blanks don't count. */
export const isSameCode = (pasted: string, r: CodeRef) => {
  const norm = (s: string) => s.replace(/\r\n?/g, "\n").trimEnd();
  return norm(pasted) !== "" && norm(pasted) === norm(r.text);
};
