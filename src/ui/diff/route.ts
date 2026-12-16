/** `#/diff/<convId>/<turn>` -> what to show; `#/diff` alone (or a bad turn) means "pick the latest". */
export function parseDiffHash(hash: string): { convId: string; turn: number | null } | null {
  const [section, convId, turn] = hash.replace(/^#\/?/, "").split("/");
  if (section !== "diff" || !convId) return null;
  const n = Number(turn);
  return { convId: decodeURIComponent(convId), turn: Number.isInteger(n) && n > 0 ? n : null };
}

export const diffHash = (convId: string, turn: number) => `#/diff/${encodeURIComponent(convId)}/${turn}`;
