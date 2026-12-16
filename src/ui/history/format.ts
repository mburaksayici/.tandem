// Pure helpers for showing history hits.

/** Server snippet (escaped text + <mark>…</mark>) -> text runs, so the UI never injects HTML. */
export function snippetParts(snippet: string): { text: string; hit: boolean }[] {
  const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
  return snippet.split(/(<mark>.*?<\/mark>)/).filter(Boolean).map((part) =>
    part.startsWith("<mark>") && part.endsWith("</mark>")
      ? { text: decode(part.slice(6, -7)), hit: true }
      : { text: decode(part), hit: false });
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 864e5], ["month", 30 * 864e5], ["week", 7 * 864e5], ["day", 864e5], ["hour", 36e5], ["minute", 6e4],
];
const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "5 months ago", "yesterday", "just now". */
export function ageLabel(ts: number, now = Date.now()): string {
  const diff = ts - now;
  for (const [unit, ms] of UNITS) if (Math.abs(diff) >= ms * 0.9) // 23h reads as "yesterday", not "23 hours ago"
    return rtf.format(Math.round(diff / ms), unit);
  return "just now";
}
