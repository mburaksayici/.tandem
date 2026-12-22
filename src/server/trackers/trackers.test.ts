// Each tracker against a fake `fetch` serving the shape of the vendor's real response.
import { expect, test } from "bun:test";
import { createAsana } from "./asana";
import { createClickUp } from "./clickup";
import { createJira } from "./jira";
import { createMonday } from "./monday";
import { createRedmine } from "./redmine";
import { mapRows, createSmartsheet } from "./smartsheet";
import { createTrello } from "./trello";

/** Serves `routes` by URL substring, first match wins; records every call. */
function fake(routes: [string, unknown | ((init: RequestInit) => unknown), number?][]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const hit = routes.find(([part]) => url.includes(part));
    if (!hit) return new Response("{}", { status: 404 });
    const body = typeof hit[1] === "function" ? hit[1](init) : hit[1];
    return new Response(JSON.stringify(body), { status: hit[2] ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test("asana: one call per workspace, pages by offset, drops completed, section decides the category", async () => {
  let page = 0;
  const { fn, calls } = fake([
    ["/users/me", { data: { name: "Dana", workspaces: [{ gid: "w1" }] } }],
    ["/tasks", () => page++ === 0
      ? { data: [{ gid: "100001", name: "Write docs", notes: " Outline first \n", memberships: [{ section: { name: "In Progress" } }], projects: [{ name: "Site" }], due_on: "2025-03-01", modified_at: "2025-02-01T10:00:00.000Z", permalink_url: "https://app.asana.com/0/1/100001" }], next_page: { offset: "o2" } }
      : { data: [{ gid: "100002", name: "Old", completed: true }], next_page: null }],
  ]);
  const out = await createAsana(fn).mine("app.asana.com", { token: "t" }, null);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ title: "Write docs", description: "Outline first", category: "doing", project: "Site", due: Date.UTC(2025, 2, 1), url: "https://app.asana.com/0/1/100001" });
  expect(calls.at(-1)!.url).toContain("offset=o2");
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer t" });
});

test("clickup: bare token header, epoch strings, status type decides the category", async () => {
  const { fn, calls } = fake([
    ["/user", { user: { id: 7, username: "dana" } }],
    ["/team?", { teams: [] }],
    ["/team/", { tasks: [{ id: "abc", name: "Fix", text_content: "Repro: tap twice", status: { status: "in review", type: "custom" }, priority: { priority: "high" }, due_date: "1740787200000", date_updated: "1740000000000", url: "https://app.clickup.com/t/abc", list: { name: "Sprint" } },
      { id: "z", name: "Done one", status: { status: "complete", type: "closed" } }] }],
    ["/team", { teams: [{ id: "9" }] }],
  ]);
  const out = await createClickUp(fn).mine("clickup.com", { token: "pk_1" }, null);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ key: "#abc", description: "Repro: tap twice", category: "doing", priority: "high", due: 1740787200000, project: "Sprint" });
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: "pk_1" });
});

test("redmine: closed statuses come from /issue_statuses, pages by total_count, 403 reads as REST API disabled", async () => {
  const { fn } = fake([
    ["/issue_statuses.json", { issue_statuses: [{ id: 1, name: "New" }, { id: 5, name: "Closed", is_closed: true }] }],
    ["/issues.json", { total_count: 2, issues: [{ id: 41, subject: "Crash", description: "Stack trace attached", status: { id: 1, name: "New" }, priority: { name: "High" }, project: { name: "Core" }, due_date: "2025-04-02", updated_on: "2025-03-01T10:00:00Z" }, { id: 42, subject: "x", status: { id: 5, name: "Closed" } }] }],
  ]);
  const out = await createRedmine(fn).mine("redmine.corp.internal", { token: "key12345" }, null);
  expect(out.map((t) => [t.key, t.category])).toEqual([["#41", "todo"], ["#42", "done"]]);
  expect(out[0]!.url).toBe("http://redmine.corp.internal/issues/41");
  expect(out[0]!.description).toBe("Stack trace attached");
  const off = fake([["/users/current.json", { error: "x" }, 403]]);
  await expect(createRedmine(off.fn).verify("r.example.com", { token: "key12345" })).rejects.toThrow(/REST API looks disabled/);
});

test("trello: searches @me with key+token, never leaks the token in an error, needs the key", async () => {
  const { fn, calls } = fake([
    ["/members/me", { username: "dana" }],
    ["/search", { cards: [{ id: "c1xyz", idShort: 12, name: "Ship", desc: "", list: { name: "Doing" }, board: { name: "Web" }, dateLastActivity: "2025-03-01T10:00:00.000Z", shortUrl: "https://trello.com/c/x" }, { id: "c2", name: "Old", list: { name: "Done" } }, { id: "c3", name: "Gone", closed: true }] }],
  ]);
  const out = await createTrello(fn).mine("trello.com", { token: "tok12345", username: "key1" }, null);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ key: "#12", description: null, category: "doing", project: "Web", assignee: "dana" });
  expect(decodeURIComponent(calls.at(-1)!.url)).toContain("query=@me+is:open");
  const bad = fake([["/members/me", { message: "invalid token" }, 400]]);
  await expect(createTrello(bad.fn).verify("trello.com", { token: "SECRETTOKEN", username: "key1" })).rejects.not.toThrow(/SECRETTOKEN/);
  await expect(createTrello(fn).verify("trello.com", { token: "tok12345" })).rejects.toThrow(/API key/);
});

test("jira cloud: basic auth, nextPageToken loop, status category, no-email error", async () => {
  let n = 0;
  const issue = (key: string, cat: string) => ({ key, fields: { summary: key, description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Fix " }, { type: "text", text: "it" }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "step" }] }] }] }] }, status: { name: "Working", statusCategory: { key: cat } }, priority: { name: "High" }, project: { name: "Proj" }, duedate: "2025-03-01", updated: "2025-03-01T10:00:00.000+0000" } });
  const { fn, calls } = fake([["/search/jql", () => n++ === 0 ? { issues: [issue("A-1", "indeterminate")], isLast: false, nextPageToken: "p2" } : { issues: [issue("A-2", "new")], isLast: true }]]);
  const out = await createJira(fn).mine("acme.atlassian.net", { token: "tok", username: "me@acme.com" }, null);
  expect(out.map((t) => [t.key, t.category])).toEqual([["A-1", "doing"], ["A-2", "todo"]]);
  expect(out[0]!.url).toBe("https://acme.atlassian.net/browse/A-1");
  expect(out[0]!.description).toBe("Fix it\n- step");
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: `Basic ${Buffer.from("me@acme.com:tok").toString("base64")}` });
  expect(calls[1]!.url).toContain("nextPageToken=p2");
  expect(() => createJira(fn).verify("acme.atlassian.net", { token: "tok" })).toThrow(/email/);
});

test("jira data center: bearer PAT, v2 search by offset", async () => {
  const { fn, calls } = fake([["/rest/api/2/search", { total: 1, issues: [{ key: "D-1", fields: { summary: "x", description: "h1. Wiki text", status: { name: "Open", statusCategory: { key: "new" } } } }] }]]);
  const out = await createJira(fn).mine("jira.corp.com", { token: "pat" }, null);
  expect(out).toHaveLength(1);
  expect(out[0]!.description).toBe("h1. Wiki text");
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer pat" });
});

test("monday: people columns become an OR filter, one board per request, errors map to rate limit", async () => {
  const bodies: any[] = [];
  const { fn } = fake([["api.monday.com", (init: RequestInit) => {
    const b = JSON.parse(String(init.body)); bodies.push(b);
    if (b.query.includes("me { id name }")) return { data: { me: { id: "5", name: "Dana" } } };
    if (b.query.includes("boards(limit")) return { data: { boards: [{ id: "10", name: "Roadmap", columns: [{ id: "owner", type: "people" }, { id: "st", type: "status" }] }, { id: "11", name: "No people", columns: [] }] } };
    return { data: { boards: [{ items_page: { items: [{ id: "1", name: "Do it", url: "https://acme.monday.com/boards/10/pulses/1", updated_at: "2025-03-01T10:00:00Z", column_values: [{ id: "st", type: "status", text: "Working on it" }] }, { id: "2", name: "Done", column_values: [{ id: "st", type: "status", text: "Done" }] }] } }] } };
  }]]);
  const out = await createMonday(fn).mine("monday.com", { token: "t" }, null);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ project: "Roadmap", status: "Working on it", category: "doing" });
  const q = bodies.at(-1);
  expect(q.variables.q.rules[0]).toEqual({ column_id: "owner", compare_value: ["person-5"], operator: "any_of" });
  const limited = fake([["api.monday.com", { errors: [{ message: "Complexity budget exhausted" }] }]]);
  await expect(createMonday(limited.fn).verify("monday.com", { token: "t" })).rejects.toThrow(/rate limit/);
});

test("smartsheet: sheet rows are mine by contact email, done rows dropped; reports count in full", () => {
  const doc = { name: "Launch", permalink: "https://app.smartsheet.com/sheets/x", columns: [
    { id: 1, title: "Task", type: "TEXT_NUMBER", primary: true }, { id: 2, title: "Owner", type: "CONTACT_LIST" },
    { id: 3, title: "Done", type: "CHECKBOX" }, { id: 4, title: "Due", type: "DATE" }, { id: 5, title: "Status", type: "PICKLIST" }],
  rows: [
    { id: 10, rowNumber: 1, cells: [{ columnId: 1, value: "Mine" }, { columnId: 2, value: "Dana@Acme.com" }, { columnId: 4, value: "2025-03-01" }, { columnId: 5, value: "In Progress" }] },
    { id: 11, rowNumber: 2, cells: [{ columnId: 1, value: "Theirs" }, { columnId: 2, value: "bob@acme.com" }] },
    { id: 12, rowNumber: 3, cells: [{ columnId: 1, value: "Mine but done" }, { columnId: 2, value: "dana@acme.com" }, { columnId: 3, value: true }] }] };
  const out = mapRows("smartsheet.com", doc, "dana@acme.com", "sheet:99");
  expect(out.map((t) => t.title)).toEqual(["Mine"]);
  expect(out[0]).toMatchObject({ key: "Launch #1", category: "doing", due: Date.UTC(2025, 2, 1) });
  expect(mapRows("smartsheet.com", doc, "dana@acme.com", "report:99")).toHaveLength(2); // a report is already filtered
});

test("smartsheet: nothing watched is a readable error; scope ids can't inject into the URL", async () => {
  const { fn, calls } = fake([["/users/me", { email: "d@a.com" }], ["/sheets/5", { name: "S", columns: [], rows: [] }]]);
  await expect(createSmartsheet(fn).mine("smartsheet.com", { token: "t" }, [])).rejects.toThrow(/Choose which/);
  await createSmartsheet(fn).mine("smartsheet.com", { token: "t" }, ["sheet:5", "sheet:../../users/me", "evil:5"]);
  expect(calls.map((c) => c.url).filter((u) => u.includes("/sheets/"))).toHaveLength(1);
});

test("create: each tracker posts to its own API, assigned to the token's owner", async () => {
  const body = (c: { init: RequestInit }) => JSON.parse(String(c.init.body));
  const post = (calls: { url: string; init: RequestInit }[]) => calls.find((c) => c.init.method === "POST")!;

  let r = fake([["/user", { user: { id: 7 } }], ["/list/L1/task", { url: "https://app.clickup.com/t/x" }]]);
  expect(await createClickUp(r.fn).create("clickup.com", { token: "pk" }, { title: "T", destination: "L1" })).toEqual({ url: "https://app.clickup.com/t/x" });
  expect(body(post(r.calls))).toMatchObject({ name: "T", assignees: [7] });

  r = fake([["/tasks", { data: { permalink_url: "https://app.asana.com/0/1/2" } }]]);
  await createAsana(r.fn).create("app.asana.com", { token: "t" }, { title: "T", notes: "n", destination: "P1" });
  expect(body(post(r.calls))).toEqual({ data: { name: "T", notes: "n", projects: ["P1"], assignee: "me" } });

  r = fake([["/users/current.json", { user: { id: 3, login: "d" } }], ["/issues.json", { issue: { id: 42 } }]]);
  expect(await createRedmine(r.fn).create("redmine.example.com", { token: "k" }, { title: "T", destination: "5" })).toEqual({ url: "https://redmine.example.com/issues/42" });
  expect(body(post(r.calls)).issue).toMatchObject({ project_id: "5", subject: "T", assigned_to_id: 3 });

  r = fake([["/members/me", { id: "m1" }], ["/cards", { shortUrl: "https://trello.com/c/a" }]]);
  await createTrello(r.fn).create("trello.com", { token: "t", username: "key" }, { title: "T", destination: "list1" });
  expect(body(post(r.calls))).toMatchObject({ idList: "list1", name: "T", idMembers: ["m1"] });

  r = fake([["/myself", { accountId: "acc" }], ["/rest/api/3/issue", { key: "ABC-1" }]]);
  expect(await createJira(r.fn).create("acme.atlassian.net", { token: "t", username: "me@acme.com" }, { title: "T", destination: "ABC" })).toEqual({ url: "https://acme.atlassian.net/browse/ABC-1" });
  expect(body(post(r.calls)).fields).toMatchObject({ project: { key: "ABC" }, summary: "T", assignee: { accountId: "acc" } });

  r = fake([["/sheets/9/rows", {}], ["/sheets/9", { permalink: "https://app.smartsheet.com/sheets/x", columns: [{ id: 1, primary: true }, { id: 2, type: "CONTACT_LIST" }] }], ["/users/me", { email: "d@x.com" }]]);
  await createSmartsheet(r.fn).create("smartsheet.com", { token: "t" }, { title: "T", destination: "9" });
  expect(body(post(r.calls)).cells).toEqual([{ columnId: 1, value: "T" }, { columnId: 2, value: "d@x.com" }]);

  // monday answers every query on one URL: the body tells them apart
  r = fake([["monday.com", (init: RequestInit) => ({ data: String(init.body).includes("boards(") ? { boards: [{ id: "b1", name: "B", columns: [{ id: "p", type: "people" }] }] } : { me: { id: "5" } } })]]);
  await expect(createMonday(r.fn).create("monday.com", { token: "t" }, { title: "T", destination: "nope" })).rejects.toThrow("not one of your recent boards");
});
