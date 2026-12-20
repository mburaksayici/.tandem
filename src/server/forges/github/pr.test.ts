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
  reviewThreads: { nodes: [] },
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
  expect(d.comments.map((c) => c.body)).toEqual(["lgtm"]);
  expect(d.timeline.map((e) => `${e.kind}:${e.author}:${e.text}`)).toEqual(["commit:Hal:drop approval", "review:dana:approved", "event:hal:merged this"]);
  expect(d.files).toEqual([{ path: "a.png", status: "added", additions: 0, deletions: 0, patch: null }]);
});
