import { expect, test } from "bun:test";
import { byRepo, toFeedItem } from "./gitFeed";

const n = (kind: "ci-failed" | "comment" | "needs-you", repo: string, at: number) =>
  ({ type: "notify" as const, kind, convId: null, title: `t: ${repo}`, body: "b", link: "#/repos", repo, at });

test("only code-host kinds go to the Git tab; repos ordered by their newest item", () => {
  expect(toFeedItem(n("needs-you", "a", 1))).toBeNull();
  const items = [n("ci-failed", "acme/api", 1), n("comment", "acme/web", 3), n("comment", "acme/api", 2)].map((e) => toFeedItem(e)!);
  expect(byRepo(items).map((g) => [g.repo, g.items.map((i) => i.at)])).toEqual([["acme/web", [3]], ["acme/api", [2, 1]]]);
});
