/** `#/diff/<convId>/<turn>[/<folderId:path>]` -> what to show; `#/diff` alone (or a bad turn) means "pick the latest". `head` (uncommitted) and
 *  `main` (branch) are turn 0 and -1. The optional last part picks a file. */
export function parseDiffHash(hash: string): { convId: string; turn: number | null; file?: string } | null {
  const [section, convId, turn, file] = hash.replace(/^#\/?/, "").split("/");
  if (section !== "diff" || !convId) return null;
  const n = turn === "head" ? 0 : turn === "main" ? -1 : Number(turn);
  return { convId: decodeURIComponent(convId), turn: Number.isInteger(n) && (n > 0 || turn === "head" || turn === "main") ? n : null, ...(file && { file: decodeURIComponent(file) }) };
}

/** Where VS Code mode goes back to on Esc: the view a chat path was clicked in, and that chat. */
type CodeBack = { hash: string; convId: string };
let codeBack: CodeBack | null = null;
export const setCodeBack = (b: CodeBack | null) => { codeBack = b; };
export const peekCodeBack = () => codeBack;

export const diffHash = (convId: string, turn: number) => `#/diff/${encodeURIComponent(convId)}/${turn === 0 ? "head" : turn === -1 ? "main" : turn}`;
