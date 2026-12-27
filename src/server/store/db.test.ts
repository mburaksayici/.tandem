import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db";
import schema from "./schema.sql" with { type: "text" };

test("schema applies to a fresh db and fts5 is available", () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO search_index (conv_id, kind, text) VALUES ('c1', 'message', 'terraform module for billing')");
  const hit = db.query("SELECT conv_id FROM search_index WHERE search_index MATCH 'billing'").get() as { conv_id: string };
  expect(hit.conv_id).toBe("c1");
});

test("a database from before forks were linked opens, keeps its rows, and opens again", () => {
  const path = join(mkdtempSync(join(tmpdir(), "tandem-db-")), "t.db");
  const old = new Database(path, { create: true });
  old.exec(schema.replace(" forked_from TEXT REFERENCES conversations(id) ON DELETE SET NULL,", ""));
  expect(old.query("SELECT 1 FROM pragma_table_info('conversations') WHERE name = 'forked_from'").get()).toBeNull();
  old.run('INSERT INTO panels (id, name, "order", created_at) VALUES (\'p\', \'P\', 0, 0)');
  old.run("INSERT INTO conversations (id, panel_id, title, created_at, updated_at) VALUES ('c', 'p', 'Old one', 0, 0)");
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openDb(path);
    expect(db.query("SELECT title, forked_from FROM conversations").all()).toEqual([{ title: "Old one", forked_from: null }]);
    db.close();
  }
});

test("a database from before the summary lines opens, keeps its rows, and opens again", () => {
  const path = join(mkdtempSync(join(tmpdir(), "tandem-db-")), "t.db");
  const old = new Database(path, { create: true });
  old.exec(schema.replace(" steps TEXT NOT NULL DEFAULT '[]',", ""));
  expect(old.query("SELECT 1 FROM pragma_table_info('conversations') WHERE name = 'steps'").get()).toBeNull();
  old.run('INSERT INTO panels (id, name, "order", created_at) VALUES (\'p\', \'P\', 0, 0)');
  old.run("INSERT INTO conversations (id, panel_id, title, created_at, updated_at) VALUES ('c', 'p', 'Old one', 0, 0)");
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openDb(path);
    expect(db.query("SELECT title, steps FROM conversations").all()).toEqual([{ title: "Old one", steps: "[]" }]);
    db.close();
  }
});
