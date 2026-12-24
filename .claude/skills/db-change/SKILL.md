---
name: db-change
description: Change tandem's sqlite tables without breaking people who update. Use when adding, renaming or removing a table, column or index, or editing src/server/store/schema.sql or db.ts.
---
# Change the database safely

Users keep `~/.tandem` across updates. On every start `openDb` (`src/server/store/db.ts`) runs `schema.sql`, then the upgrade checks. `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so **a column added only to `schema.sql` works on a new install and breaks every existing user**.

## What to do
- **New table:** `CREATE TABLE IF NOT EXISTS` in `schema.sql`. Nothing else.
- **New column:** both places:
  1. the table in `schema.sql`, for new installs;
  2. a `PRAGMA table_info` check plus `ALTER TABLE ... ADD COLUMN` in `db.ts`, like the ones there, for existing users.
  It must be nullable or have a constant default (`NOT NULL` needs a non-null default; `REFERENCES` needs a null one).
- **Index on a new column:** create it in `db.ts` after the `ALTER TABLE`. In `schema.sql` it runs before the column exists and stops the app from starting.
- **Rename, remove or change a type:** avoid it. Add a new column and leave the old one unused, so an older version can still open the file. If it is truly needed, ask the user first, copy the database with `VACUUM INTO` before touching it, and do the change in one transaction.
- Never drop or recreate a table to change its shape, and never ask users to delete `~/.tandem`.

## Test
A `:memory:` database is always new, so it cannot catch a missing upgrade. For each new column add a test to `src/server/store/db.test.ts` that starts from the old shape:
1. in a temp folder, create a database file with the table as it was before the change (copy it from `git show HEAD:src/server/store/schema.sql`) and insert a row;
2. close it, call `openDb(path)`, and expect the old row to be there with the new column's default;
3. close and call `openDb(path)` again: upgrades must be safe to run on every start.

Never try an upgrade on the real `~/.tandem`; use a copy in a temp folder.
