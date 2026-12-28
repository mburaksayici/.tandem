// One-time clean-up of messages stored before tandem kept them slim (agent/images.ts): slims every row in the background,
// then shrinks the file. The database as it was stays beside it as tandem.db.before-slim for two weeks.
import { Database } from "bun:sqlite";
import { constants, existsSync, renameSync, rmSync, statSync } from "node:fs";
import { copyFile, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { keepSlim } from "../agent/images";

const KEEP_BACKUP_MS = 14 * 24 * 3600_000;
const BATCH = 50;

/** Copy the database file off the main thread. An open read keeps every checkpoint, also another server's, from changing the file meanwhile. */
async function backUp(db: Database, to: string) {
  const reader = new Database(db.filename, { readonly: true });
  try {
    reader.run("PRAGMA busy_timeout = 5000");
    if (db.query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy) throw new Error("the database is busy");
    reader.run("BEGIN");
    reader.query("SELECT COUNT(*) FROM settings").get(); // the read lock starts at the first read
    rmSync(`${to}.part`, { force: true });
    await copyFile(db.filename, `${to}.part`, constants.COPYFILE_FICLONE); // instant where the disk can clone
  } finally { reader.close(); }
  renameSync(`${to}.part`, to); // a copy cut off by a quit never passes for a backup
}

export async function slimStoredMessages(db: Database, now = Date.now()): Promise<void> {
  const backup = `${db.filename}.before-slim`;
  const done = Number(db.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'messages_slim'").get()?.value ?? 0);
  if (done) {
    if (now - done > KEEP_BACKUP_MS) rmSync(backup, { force: true });
    return;
  }
  const finish = () => db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('messages_slim', ?)", [String(now)]);
  const last = db.query<{ r: number | null }, []>("SELECT MAX(rowid) AS r FROM messages").get()?.r; // later ones are stored slim
  if (!last) return void finish();

  if (!existsSync(backup)) {
    const disk = await statfs(dirname(db.filename));
    const size = statSync(db.filename).size;
    if (disk.bavail * disk.bsize < size * 2 + 500e6) return console.error("[slim] not enough free disk to back up and clean the database; trying again at the next start");
    await backUp(db, backup);
  }
  type Row = { rowid: number; id: string; conv_id: string; raw: string };
  const page = db.query<Row, [number, number]>(`SELECT rowid, id, conv_id, raw FROM messages WHERE rowid > ? AND rowid <= ? ORDER BY rowid LIMIT ${BATCH}`);
  for (let at = 0; ;) {
    const rows = page.all(at, last);
    if (!rows.length) break;
    db.transaction(() => {
      for (const r of rows) {
        const raw = JSON.stringify(keepSlim(db, r.conv_id, JSON.parse(r.raw)));
        if (raw !== r.raw) db.run("UPDATE messages SET raw = ? WHERE id = ?", [raw, r.id]);
      }
    })();
    at = rows.at(-1)!.rowid;
    await Bun.sleep(5); // let requests and streaming chats through
  }
  db.run("VACUUM"); // gives the space back to the disk; the only step that holds the server up (measured: 3 s for a 1.2 GB file)
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  finish();
}
