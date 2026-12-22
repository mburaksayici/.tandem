import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateLegacyDataDir } from "./legacy";

const home = () => mkdtempSync(join(tmpdir(), "tandem-legacy-"));

test("moves ~/.aide to ~/.tandem and renames the database files", () => {
  const h = home();
  mkdirSync(join(h, ".aide/apps"), { recursive: true });
  writeFileSync(join(h, ".aide/aide.db"), "data");
  writeFileSync(join(h, ".aide/aide.db-wal"), "wal");
  migrateLegacyDataDir(h);
  expect(existsSync(join(h, ".aide"))).toBe(false);
  expect(readFileSync(join(h, ".tandem/tandem.db"), "utf8")).toBe("data");
  expect(readFileSync(join(h, ".tandem/tandem.db-wal"), "utf8")).toBe("wal");
  expect(existsSync(join(h, ".tandem/apps"))).toBe(true);
});

test("never overwrites an existing ~/.tandem", () => {
  const h = home();
  mkdirSync(join(h, ".aide"));
  writeFileSync(join(h, ".aide/aide.db"), "old");
  mkdirSync(join(h, ".tandem"));
  writeFileSync(join(h, ".tandem/tandem.db"), "new");
  migrateLegacyDataDir(h);
  expect(readFileSync(join(h, ".tandem/tandem.db"), "utf8")).toBe("new");
  expect(existsSync(join(h, ".aide/aide.db"))).toBe(true);
});

test("does nothing on a fresh machine", () => {
  const h = home();
  migrateLegacyDataDir(h);
  expect(existsSync(join(h, ".tandem"))).toBe(false);
});
