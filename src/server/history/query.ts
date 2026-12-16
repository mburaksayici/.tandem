// User text -> a safe FTS5 MATCH expression. Pure.
// Rules: words are split on whitespace; inside a word, only letters, digits and marks count, so every
// FTS5 operator character (" * ^ : ( ) + - ...) is dropped. Each word becomes a quoted string (a phrase
// when it held several parts, e.g. "auth-service" -> "auth service"), so typed NOT / OR / AND / NEAR are
// plain words. Words are ANDed; the last one is a prefix match so results follow the typing.

/** `null` when the text has nothing searchable. */
export function toFtsQuery(userText: string): string | null {
  const words = userText
    .split(/\s+/)
    .map((w) => w.match(/[\p{L}\p{N}\p{M}]+/gu)?.join(" "))
    .filter((w): w is string => !!w);
  if (!words.length) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" AND ");
}
