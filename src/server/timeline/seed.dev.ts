// Dev only: after history/seed.dev.ts, turn the seeded git folders into real repos with commits during each
// conversation, and log the closed conversations on the timeline. TANDEM_DATA_DIR=/tmp/tandem-seed bun src/server/timeline/seed.dev.ts
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { getConversation, listMessages } from "../agent/store";
import { openDb } from "../store/db";
import { createTimelineEntry } from "./entries";

const dir = process.env.TANDEM_DATA_DIR;
if (!dir || resolve(dir) === join(homedir(), ".tandem")) throw new Error("set TANDEM_DATA_DIR to a temp dir (never ~/.tandem)");
const db = openDb(join(dir, "tandem.db"));
const ctx = { db, dataDir: dir, emit: () => {} };

const git = (path: string, args: string[], sec?: number) => {
  const date = sec ? { GIT_AUTHOR_DATE: `@${sec} +0000`, GIT_COMMITTER_DATE: `@${sec} +0000` } : {};
  const r = Bun.spawnSync(["git", "-C", path, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", ...args], { env: { ...process.env, ...date } });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};

const folders = db.query<{ id: string; path: string }, []>("SELECT id, path FROM folders WHERE is_git = 1").all();
for (const f of folders) git(f.path, ["init", "-q", "-b", "main"]);
db.run("UPDATE folders SET github_repo = 'acme/' || name WHERE name IN ('billing-api', 'checkout-web', 'terraform')");

const kinds = ["fix", "feat", "test", "refactor", "docs"];
const convs = db.query<{ id: string }, []>("SELECT id FROM conversations ORDER BY created_at").all();
convs.forEach(({ id }, i) => {
  const c = getConversation(db, id)!;
  c.folderIds.filter((fid) => folders.some((f) => f.id === fid)).forEach((fid, j) => {
    const path = folders.find((f) => f.id === fid)!.path;
    const n = 1 + ((i + j) % 3);
    for (let k = 0; k < n; k++) {
      const subject = k === 0 ? `${kinds[i % kinds.length]}: ${c.title.toLowerCase()}` : k === 1 ? `test: cover ${c.title.toLowerCase()}` : "chore: review notes";
      git(path, ["commit", "-q", "--allow-empty", "-m", subject], Math.floor((c.createdAt + 60_000 + k * 90_000) / 1000));
    }
  });
});

// the model's paragraph, faked: the last reply reads like a work log
for (const { id } of convs) {
  const c = getConversation(db, id)!;
  const writer = async () => ({ title: c.title, paragraph: listMessages(db, id).findLast((m) => m.role === "assistant")?.text ?? c.summary });
  if (c.status === "closed") await createTimelineEntry(ctx, id, { writer, forClose: true });
}
// one open conversation logged twice ("log this"), a few days apart, linked on the graph
const open = convs.map(({ id }) => getConversation(db, id)!).find((c) => c.title.startsWith("Ledger worker autoscaling"))!;
for (const [daysAgo, title] of [[9, "KEDA scaler for ledger-worker"], [4, "Tuned KEDA lag threshold after month-end"]] as const) {
  const e = await createTimelineEntry(ctx, open.id, { writer: async () => ({ title, paragraph: `${open.summary} ${daysAgo === 4 ? "Raised the per-partition threshold from 500 to 1,000 after month-end showed flapping between 6 and 12 replicas." : ""}`.trim() }) });
  db.run("UPDATE timeline_entries SET ts = ? WHERE id = ?", [Date.now() - daysAgo * 864e5, e.id]);
}
console.log(`timeline: ${db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM timeline_entries").get()!.n} entries`);
