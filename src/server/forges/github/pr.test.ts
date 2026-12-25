import { expect, test } from "bun:test";
import { mapPullDetail, zFiles, zPullResponse } from "./pr";

const pull = {
  number: 76, title: "Remove concept approval", url: "https://github.com/acme/api/pull/76", body: "## Summary", state: "MERGED", isDraft: false,
  merged: true, mergeable: "UNKNOWN", baseRefName: "main", headRefName: "t3/remove", headRefOid: "abc",
  additions: 101, deletions: 249, changedFiles: 2, reviewDecision: null, updatedAt: "2026-12-03T17:24:00Z",
  author: { login: "hal" }, labels: { nodes: [{ name: "ui" }] },
  reviewRequests: { nodes: [{ requestedReviewer: { login: "dana" } }, { requestedReviewer: { name: "core-team" } }] },
  latestReviews: { nodes: [{ author: { login: "dana" } }] },
  commits: { nodes: [{ commit: { oid: "abc", statusCheckRollup: null } }] },
  comments: { nodes: [{ databaseId: 1, body: "lgtm", url: "u", createdAt: "2026-12-03T17:00:00Z", author: { __typename: "User", login: "dana" } }] },
  reviews: { nodes: [{ databaseId: 2, body: "", url: "u2", createdAt: "2026-12-03T17:01:00Z", author: { login: "dana" } }] },
  reviewThreads: { nodes: [
    { id: "PRRT_1", isResolved: false, path: "a.ts", line: 4, comments: { nodes: [
      { databaseId: 5, body: "fix", path: "a.ts", line: 4, url: "u5", createdAt: "2026-12-03T17:10:00Z", author: { __typename: "Bot", login: "coderabbitai" } },
      { databaseId: 4, body: "first", path: "a.ts", line: 4, url: "u4", createdAt: "2026-12-03T17:05:00Z", author: { login: "dana" } },
    ] } },
  ] },
  timelineItems: { nodes: [
    { __typename: "MergedEvent", createdAt: "2026-12-03T17:20:00Z", actor: { login: "hal" } },
    { __typename: "PullRequestCommit", commit: { messageHeadline: "drop approval", committedDate: "2026-12-03T16:00:00Z", url: "c", author: { name: "Hal", user: null } } },
    { __typename: "PullRequestReview", state: "APPROVED", body: "", createdAt: "2026-12-03T17:01:00Z", url: "u2", author: { login: "dana" } },
    { __typename: "LabeledEvent" },
  ] },
};

test("maps a merged PR: state, reviewers deduped, empty reviews dropped, timeline oldest first", () => {
  const res = zPullResponse.parse({ data: { repository: { pullRequest: pull } } });
  const files = zFiles.parse([{ filename: "a.png", status: "added", additions: 0, deletions: 0 }]);
  const d = mapPullDetail("acme/api", res.data!.repository!.pullRequest!, files);
  expect(d.state).toBe("merged");
  expect(d.reviewers).toEqual(["dana", "core-team"]);
  // inline thread first (latest activity), oldest comment first inside; the empty approval is dropped
  expect(d.threads.map((t) => [t.id, t.resolvable, t.resolved, t.path, t.line, t.comments.map((c) => c.body)])).toEqual([
    ["PRRT_1", true, false, "a.ts", 4, ["first", "fix"]],
    ["c:1", false, false, null, null, ["lgtm"]],
  ]);
  expect(d.threads[0]!.comments[1]!.isBot).toBe(true);
  expect(d.timeline.map((e) => `${e.kind}:${e.author}:${e.text}`)).toEqual(["commit:Hal:drop approval", "review:dana:approved", "event:hal:merged this"]);
  expect(d.files).toEqual([{ path: "a.png", status: "added", additions: 0, deletions: 0, patch: null }]);
});

test("a top-level comment is answered with a quoting PR comment; a review thread through GraphQL", async () => {
  const { replyThread, resolveThread } = await import("./pr");
  const calls: [string, string, unknown][] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    return path.includes("/issues/comments/9") ? { body: "please rename" } : { data: {} };
  };
  await replyThread(api, "acme/api", 7, "c:9", "Done");
  expect(calls[1]).toEqual(["POST", "/repos/acme/api/issues/7/comments", { body: "> please rename\n\nDone" }]);
  await replyThread(api, "acme/api", 7, "PRRT_1", "Fixed");
  expect((calls[2]![2] as { variables: unknown }).variables).toEqual({ id: "PRRT_1", body: "Fixed" });
  await expect(resolveThread(api, "c:9")).rejects.toThrow("top-level");
});
