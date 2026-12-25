import { expect, test } from "bun:test";
import { planFileName, pullRef, quoted, remarkAlerts } from "./markdown";

const quote = (text: string) => ({ type: "root", children: [{ type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: text }] }] }] });

test("a blockquote opening with [!KIND] becomes that callout, without the marker", () => {
  const tree = quote("[!WARNING]\nDo not run this on main.");
  remarkAlerts()(tree as never);
  const bq = tree.children[0] as { data?: { hProperties: Record<string, string> }; children: { children: { value: string }[] }[] };
  expect(bq.data?.hProperties.dataAlert).toBe("warning");
  expect(bq.children[0]!.children[0]!.value).toBe("Do not run this on main.");
  const plain = quote("Just a quote");
  remarkAlerts()(plain as never);
  expect((plain.children[0] as { data?: unknown }).data).toBeUndefined();
});

test("pull and merge request URLs on any code host", () => {
  expect(pullRef("https://github.com/acme/api/pull/42")).toEqual({ host: "github.com", repo: "acme/api", number: 42 });
  expect(pullRef("https://gitlab.com/group/sub/repo/-/merge_requests/7#note_1")).toEqual({ host: "gitlab.com", repo: "group/sub/repo", number: 7 });
  expect(pullRef("https://bitbucket.org/team/repo/pull-requests/3")?.number).toBe(3);
  expect(pullRef("https://github.com/acme/api/issues/42")).toBeNull();
});

test("a plan's file name comes from its first heading", () => {
  expect(planFileName("# Split the `billing` service\n\nSteps…")).toBe("plans/split-the-billing-service.md");
  expect(planFileName("No heading here")).toBe("plans/plan.md");
});

test("quoting puts > before every line and leaves room to answer", () => {
  expect(quoted("one\n\ntwo  ")).toBe("> one\n>\n> two\n\n");
});
