import { expect, test } from "bun:test";
import { openDb } from "./db";

test("schema applies to a fresh db and fts5 is available", () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO search_index (conv_id, kind, text) VALUES ('c1', 'message', 'terraform module for billing')");
  const hit = db.query("SELECT conv_id FROM search_index WHERE search_index MATCH 'billing'").get() as { conv_id: string };
  expect(hit.conv_id).toBe("c1");
});
