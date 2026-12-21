/** `#/diff/<convId>/<turn>` -> what to show; `#/diff` alone (or a bad turn) means "pick the latest". `head` (uncommitted) and `main` (branch) are turn 0 and -1. */
export function parseDiffHash(hash: string): { convId: string; turn: number | null } | null {
  const [section, convId, turn] = hash.replace(/^#\/?/, "").split("/");
  if (section !== "diff" || !convId) return null;
  const n = turn === "head" ? 0 : turn === "main" ? -1 : Number(turn);
  return { convId: decodeURIComponent(convId), turn: Number.isInteger(n) && (n > 0 || turn === "head" || turn === "main") ? n : null };
}

export const diffHash = (convId: string, turn: number) => `#/diff/${encodeURIComponent(convId)}/${turn === 0 ? "head" : turn === -1 ? "main" : turn}`;
