import type { ChangedFile, Id } from "@shared/types";

type Status = ChangedFile["status"];
export interface NameStatus { status: Status; path: string; oldPath?: string }
export interface NumStat { path: string; added: number; removed: number; binary: boolean }

/** Parse `git diff --name-status -M -z`: "M\0path\0" or "R087\0old\0new\0". */
export function parseNameStatus(out: string): NameStatus[] {
  const parts = out.split("\0");
  const res: NameStatus[] = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const code = parts[i++]!;
    const letter = code[0];
    if (letter === "R" || letter === "C") {
      const oldPath = parts[i++]!;
      // A copy leaves the source untouched, so it is just a new file.
      res.push(letter === "R" ? { status: "R", path: parts[i++]!, oldPath } : { status: "A", path: parts[i++]! });
    } else {
      res.push({ status: letter === "A" || letter === "D" ? letter : "M", path: parts[i++]! }); // M, T (type change), U
    }
  }
  return res;
}

/** Parse `git diff --numstat -M -z`: "3\t1\tpath\0", rename "3\t1\t\0old\0new\0", binary "-\t-\tpath\0". */
export function parseNumstat(out: string): NumStat[] {
  const parts = out.split("\0");
  const res: NumStat[] = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const [a, r, inlinePath] = parts[i++]!.split("\t");
    let path = inlinePath!;
    if (path === "") { i++; path = parts[i++]!; } // rename: skip old path, keep new
    const binary = a === "-";
    res.push({ path, added: binary ? 0 : Number(a), removed: binary ? 0 : Number(r), binary });
  }
  return res;
}

/** Join both outputs into ChangedFile rows, in name-status order. */
export function toChangedFiles(folderId: Id, nameStatus: string, numstat: string): ChangedFile[] {
  const stats = new Map(parseNumstat(numstat).map((s) => [s.path, s]));
  return parseNameStatus(nameStatus).map(({ status, path, oldPath }) => {
    const s = stats.get(path);
    const row: ChangedFile = { folderId, path, status, added: s?.added ?? 0, removed: s?.removed ?? 0, binary: s?.binary ?? false };
    if (oldPath) row.oldPath = oldPath;
    return row;
  });
}
