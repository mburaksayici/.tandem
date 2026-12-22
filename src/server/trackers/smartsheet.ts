import type { Task } from "@shared/types";
import { categoryOf } from "./categorize";
import { dayMs, httpJson, safeUrl, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const API = "https://api.smartsheet.com/2.0";

type Column = { id?: number; virtualId?: number; title?: string; type?: string; primary?: boolean };
type Cell = { columnId?: number; virtualColumnId?: number; value?: unknown; displayValue?: string; objectValue?: { email?: string } };
type Row = { id: number; rowNumber?: number; modifiedAt?: string; cells?: Cell[] };
type Doc = { name?: string; permalink?: string; columns?: Column[]; rows?: Row[] };

/**
 * Pure: one sheet or report to tasks. A sheet has no "mine": a row is mine when a contact cell holds `email`.
 * A report is already someone's own filter, so every row counts. Done rows (a ticked Done box, a "Complete" status) are dropped.
 */
export function mapRows(host: string, doc: Doc, email: string | null, id: string): Task[] {
  const cols = doc.columns ?? [];
  const colId = (c: Column) => c.id ?? c.virtualId;
  const titled = (c: Column, re: RegExp) => re.test(c.title ?? "");
  const primary = cols.find((c) => c.primary) ?? cols[0];
  const done = cols.find((c) => c.type === "CHECKBOX" && titled(c, /done|complete/i));
  const status = cols.find((c) => c.type === "PICKLIST" && titled(c, /status|state/i));
  const due = cols.find((c) => c.type === "DATE" && titled(c, /due|end|finish|deadline/i));
  const contacts = cols.filter((c) => c.type === "CONTACT_LIST");
  const cell = (r: Row, c?: Column) => (c ? r.cells?.find((x) => (x.columnId ?? x.virtualColumnId) === colId(c)) : undefined);
  const isMine = (r: Row) => !email || !id.startsWith("sheet:") || contacts.some((c) => {
    const x = cell(r, c);
    return String(x?.value ?? x?.objectValue?.email ?? "").toLowerCase() === email.toLowerCase();
  });
  return (doc.rows ?? []).filter(isMine).flatMap((r): Task[] => {
    const label = cell(r, status)?.displayValue ?? (cell(r, status)?.value as string | undefined) ?? null;
    if (cell(r, done)?.value === true || categoryOf(label) === "done") return [];
    return [{
      id: `smartsheet:${host}:${id}:${r.id}`, kind: "smartsheet", host, key: `${doc.name ?? "Sheet"} #${r.rowNumber ?? r.id}`,
      title: String(cell(r, primary)?.displayValue ?? cell(r, primary)?.value ?? "(untitled)"), description: null, status: label ?? "Open", category: categoryOf(label), // a row has no body: its cells are the task
      project: doc.name ?? null, assignee: null, priority: null, due: dayMs(cell(r, due)?.value), updatedAt: timeMs(r.modifiedAt), url: safeUrl(doc.permalink),
    }];
  });
}

/** Scope ids are "sheet:<id>" or "report:<id>": Smartsheet has no tasks, so the user picks what to watch. */
export const createSmartsheet = (fetchFn: typeof fetch = fetch): Tracker => {
  const get = (path: string, token: string) => httpJson(fetchFn, "Smartsheet", `${API}${path}`, { headers: { Authorization: `Bearer ${token}` } }) as Promise<any>;
  return {
    kind: "smartsheet", label: "Smartsheet", defaultHost: "smartsheet.com",
    async verify(_host, cred) {
      const me = await get("/users/me", cred.token);
      return me.email ?? me.name ?? "Smartsheet user";
    },
    async choices(_host, cred) {
      const [sheets, reports] = await Promise.all([get("/sheets?pageSize=200", cred.token), get("/reports?pageSize=200", cred.token)]);
      return [
        ...((reports.data ?? []) as { id: number; name: string }[]).map((r) => ({ id: `report:${r.id}`, name: `${r.name} (report)` })),
        ...((sheets.data ?? []) as { id: number; name: string }[]).map((s) => ({ id: `sheet:${s.id}`, name: s.name })),
      ];
    },
    async destinations(_host, cred) {
      const sheets = await get("/sheets?pageSize=200", cred.token);
      return ((sheets.data ?? []) as { id: number; name: string }[]).map((s) => ({ id: String(s.id), name: s.name }));
    },
    async create(_host, cred, { title, notes, destination }) {
      if (!/^\d+$/.test(destination)) throw new Error("Smartsheet: pick a sheet");
      const [me, sheet] = await Promise.all([get("/users/me", cred.token), get(`/sheets/${destination}?pageSize=1`, cred.token) as Promise<Doc>]);
      const cols = sheet.columns ?? [];
      const primary = cols.find((c) => c.primary) ?? cols[0];
      const contact = cols.find((c) => c.type === "CONTACT_LIST");
      const cells = [{ columnId: primary?.id, value: title }, ...(contact ? [{ columnId: contact.id, value: me.email }] : [])];
      await httpJson(fetchFn, "Smartsheet", `${API}/sheets/${destination}/rows`, { method: "POST", headers: { Authorization: `Bearer ${cred.token}` },
        json: { toBottom: true, cells, ...(notes && { comment: { text: notes } }) } });
      return { url: safeUrl(sheet.permalink) };
    },
    async mine(host, cred, scope) {
      if (!scope?.length) throw new Error("Choose which sheets or reports to watch");
      const email = ((await get("/users/me", cred.token)).email as string | undefined) ?? null;
      const out: Task[] = [];
      for (const id of scope) {
        const [kind, n] = id.split(":");
        if ((kind !== "sheet" && kind !== "report") || !/^\d+$/.test(n ?? "")) continue; // scope is stored input: only ids of the two known shapes reach the URL
        out.push(...mapRows(host, await get(`/${kind}s/${n}?pageSize=200`, cred.token), email, id));
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TASKS);
    },
  };
};
