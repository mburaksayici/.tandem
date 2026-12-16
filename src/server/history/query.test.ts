import { expect, test } from "bun:test";
import { openDb } from "../store/db";
import { toFtsQuery } from "./query";

test("empty, blank or punctuation-only text gives null", () => {
  expect(toFtsQuery("")).toBeNull();
  expect(toFtsQuery("   \n\t")).toBeNull();
  expect(toFtsQuery(`" * ^ - ( ) : +`)).toBeNull();
});

test("words are ANDed and only the last one is a prefix", () => {
  expect(toFtsQuery("billing invoice")).toBe(`"billing" AND "invoice"*`);
  expect(toFtsQuery("  billing  ")).toBe(`"billing"*`);
});

test("a quote typed by the user cannot break out of the string", () => {
  expect(toFtsQuery(`say "hi" there"`)).toBe(`"say" AND "hi" AND "there"*`);
  expect(toFtsQuery(`a""b`)).toBe(`"a b"*`);
});

test("hyphenated, dotted and snake_case words become phrases", () => {
  expect(toFtsQuery("auth-service fix")).toBe(`"auth service" AND "fix"*`);
  expect(toFtsQuery("package.json")).toBe(`"package json"*`);
  expect(toFtsQuery("user_id")).toBe(`"user id"*`);
});

test("operators typed by the user are plain words", () => {
  expect(toFtsQuery("NOT billing OR NEAR AND")).toBe(`"NOT" AND "billing" AND "OR" AND "NEAR" AND "AND"*`);
  expect(toFtsQuery("NEAR(a b)")).toBe(`"NEAR a" AND "b"*`);
});

test("prefix * and initial-token ^ are stripped", () => {
  expect(toFtsQuery("^start mig*")).toBe(`"start" AND "mig"*`);
  expect(toFtsQuery("text:secret")).toBe(`"text secret"*`);
});

test("unicode letters, digits and accents are kept", () => {
  expect(toFtsQuery("Größe café")).toBe(`"Größe" AND "café"*`);
  expect(toFtsQuery("数据库 迁移")).toBe(`"数据库" AND "迁移"*`);
  expect(toFtsQuery("v2 🚀 deploy")).toBe(`"v2" AND "deploy"*`);
});

test("every expression is valid FTS5 and matches what it should", () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO search_index (conv_id, kind, text) VALUES ('c1', 'message', 'Fixed the auth-service retries in package.json; NOT done yet. Café 数据库')");
  const hits = (q: string) => db.query("SELECT conv_id FROM search_index WHERE search_index MATCH ?").all(toFtsQuery(q)!).length;
  for (const q of [`"`, `a"`, "NOT", "OR auth", "NEAR(", "*", "^x", "(auth", "a:b", "-auth", "+x", "{a b}"]) {
    if (toFtsQuery(q)) expect(() => hits(q)).not.toThrow();
  }
  expect(hits("auth-serv")).toBe(1);
  expect(hits("retry auth")).toBe(1); // porter stems "retries"
  expect(hits("NOT done")).toBe(1);
  expect(hits("cafe")).toBe(1); // diacritics folded
  expect(hits("数据库")).toBe(1);
  expect(hits("billing")).toBe(0);
});
