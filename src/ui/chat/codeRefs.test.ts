import { expect, test } from "bun:test";
import type { CodeRef } from "@shared/types";
import { isSameCode, refLabel, refPrompt } from "./codeRefs";

const ref = (r: Partial<CodeRef> = {}): CodeRef =>
  ({ path: "app/models.py", absPath: "/work/api/app/models.py", start: 71, end: 78, text: "class User:\n    pass", where: "branch main", ...r });

test("the pill shows file name and lines", () => {
  expect(refLabel(ref())).toBe("models.py:71-78");
  expect(refLabel(ref({ end: 71 }))).toBe("models.py:71");
});

test("the agent gets the full path, the checkout and the code", () => {
  expect(refPrompt(ref())).toBe("/work/api/app/models.py:71-78 (branch main)\n```py\nclass User:\n    pass\n```");
  expect(refPrompt(ref({ where: null, path: "Makefile" }))).toStartWith("/work/api/app/models.py:71-78\n```\n");
});

test("code that holds a fence gets a longer one", () => {
  expect(refPrompt(ref({ text: "```js\nx\n```" }))).toContain("\n````py\n");
});

test("a paste matches the selection despite CRLF and a trailing newline", () => {
  expect(isSameCode("class User:\r\n    pass\r\n", ref())).toBe(true);
  expect(isSameCode("class User:", ref())).toBe(false);
  expect(isSameCode("", ref({ text: "" }))).toBe(false);
});
