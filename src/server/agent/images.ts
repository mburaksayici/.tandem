// Images inside tool results (screenshots, images an agent read) live as files in <data dir>/images, named by their
// content, so the same image is kept once. Message.raw holds the name; conv_images says which conversations use it.
// tandem keeps its own copy because agents clean up their transcripts, and most agents' transcripts it can't read.
import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
export const IMAGE_NAME = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;

type Json = any; // SDK messages, checked by use below

const imagesDir = (db: Database) => join(db.filename === ":memory:" ? join(tmpdir(), "tandem-test") : dirname(db.filename), "images");
export const imagePath = (db: Database, name: string) => join(imagesDir(db), name);

/**
 * Pure: an SDK message as tandem keeps it. Claude Code's second copy of a tool result (tool_use_result) goes, since
 * message.content has it too; images inside tool results are swapped for a file name. `files`: what to write;
 * `names`: every image the message uses, also ones slimmed before (a fork copies slim messages).
 */
export function slimRaw(raw: unknown): { raw: unknown; files: Map<string, Buffer>; names: string[] } {
  const files = new Map<string, Buffer>(), names: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { raw, files, names };
  const { tool_use_result: _, toolUseResult: __, ...slim } = raw as Json;
  const image = (b: Json) => {
    if (b?.type !== "image") return b;
    if (b.source?.type === "file") names.push(b.source.name);
    const ext = EXT[b.source?.media_type];
    if (b.source?.type !== "base64" || typeof b.source.data !== "string" || !ext) return b;
    const bytes = Buffer.from(b.source.data, "base64");
    const name = `${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}.${ext}`;
    files.set(name, bytes);
    names.push(name);
    return { ...b, source: { type: "file", media_type: b.source.media_type, name } };
  };
  const content = slim.message?.content;
  if (Array.isArray(content)) slim.message = { ...slim.message, content: content.map((b: Json) => (b?.type === "tool_result" && Array.isArray(b.content) ? { ...b, content: b.content.map(image) } : b)) };
  return { raw: slim, files, names };
}

/** Slim a message's raw, write its images and note who uses them. Call it in the transaction that stores the message. */
export function keepSlim(db: Database, convId: string, raw: unknown): unknown {
  const slim = slimRaw(raw);
  if (slim.files.size) mkdirSync(imagesDir(db), { recursive: true });
  for (const [name, bytes] of slim.files) if (!existsSync(imagePath(db, name))) writeFileSync(imagePath(db, name), bytes);
  for (const name of slim.names) db.run("INSERT OR IGNORE INTO conv_images (conv_id, name) VALUES (?, ?)", [convId, name]);
  return slim.raw;
}

export const imagesOf = (db: Database, convId: string) =>
  db.query<{ name: string }, [string]>("SELECT name FROM conv_images WHERE conv_id = ?").all(convId).map((r) => r.name);

/** Delete the files of these images that no conversation uses any more. */
export function dropUnused(db: Database, names: string[]) {
  for (const name of names) if (!db.query("SELECT 1 FROM conv_images WHERE name = ?").get(name)) rmSync(imagePath(db, name), { force: true });
}
