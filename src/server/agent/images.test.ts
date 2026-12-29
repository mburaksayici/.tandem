import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db";
import { slimStoredMessages } from "../store/slim";
import { imagePath, slimRaw } from "./images";
import { copyMessages, deleteConversation, insertConversation, insertMessage, listMessages } from "./store";

const PIC = Buffer.from("a picture");
const base64 = { type: "image", source: { type: "base64", media_type: "image/png", data: PIC.toString("base64") } };
const shot = { type: "user", uuid: "u1", tool_use_result: { file: { base64: "again" } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "ok" }, base64] }] } };

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), "tandem-img-")), "tandem.db");
  const db = openDb(path);
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  const conv = () => insertConversation(db, { panelId: "p", agent: "claude", agentSessionId: null, title: "t", summary: "", state: "idle", status: "open", folderIds: [], x: 0, y: 0, isApp: false, closedAt: null }).id;
  return { path, db, conv };
}
const files = (db: Database) => { try { return readdirSync(join(imagePath(db, ""))); } catch { return []; } };

test("the second copy of a tool result goes; its text, ids and input stay", () => {
  const { raw, names } = slimRaw(shot) as { raw: typeof shot; names: string[] };
  expect(raw).toEqual({ type: "user", uuid: "u1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "ok" }, { type: "image", source: { type: "file", media_type: "image/png", name: names[0] } }] }] } } as never);
});

test("an image type tandem can't show, a null raw and a user's own image are left alone", () => {
  const svg = { ...base64, source: { ...base64.source, media_type: "image/svg+xml" } };
  const kept = { type: "user", message: { content: [{ type: "tool_result", content: [svg] }, { type: "image", source: { type: "transcript" } }] } };
  expect(slimRaw(kept)).toEqual({ raw: kept, files: new Map(), names: [] });
  expect(slimRaw(null).raw).toBeNull();
});

test("a fork shares its original's image; the file goes with the last conversation using it", () => {
  const { db, conv } = setup();
  const [a, b] = [conv(), conv()];
  insertMessage(db, { convId: a, turn: 1, role: "tool", text: "x", raw: shot });
  copyMessages(db, a, b);
  expect(files(db)).toHaveLength(1);
  expect(readFileSync(imagePath(db, files(db)[0]!))).toEqual(PIC);
  deleteConversation(db, a);
  expect(files(db)).toHaveLength(1);
  deleteConversation(db, b);
  expect(files(db)).toHaveLength(0);
});

test("old messages are slimmed once, after a backup that is dropped two weeks later", async () => {
  const { db, conv, path } = setup();
  const id = conv();
  for (let i = 0; i < 120; i++) db.run("INSERT INTO messages (id, conv_id, turn, role, text, raw, ts) VALUES (?, ?, 1, 'tool', 'x', ?, ?)", [`m${i}`, id, JSON.stringify(shot), i]);
  await slimStoredMessages(db, 1000);
  const messages = listMessages(db, id);
  expect(messages.map((m) => m.id)).toEqual(Array.from({ length: 120 }, (_, i) => `m${i}`));
  expect(messages.every((m) => !JSON.stringify(m.raw).includes("base64"))).toBe(true);
  expect(files(db)).toHaveLength(1);
  const backup = new Database(`${path}.before-slim`);
  expect(backup.query("SELECT raw FROM messages WHERE id = 'm119'").get()).toEqual({ raw: JSON.stringify(shot) });
  backup.close();
  await slimStoredMessages(db, 2000);
  expect(existsSync(`${path}.before-slim`)).toBe(true);
  await slimStoredMessages(db, 1000 + 15 * 24 * 3600_000);
  expect(existsSync(`${path}.before-slim`)).toBe(false);
});
