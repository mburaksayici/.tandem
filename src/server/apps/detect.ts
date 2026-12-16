// Pure: does a turn's tool traffic show a dev server starting? Used to suggest "save as internal app".

const DEV_COMMANDS = [
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)\b/,
  // a bare framework CLI only at a command start, so "npm install vite" doesn't count
  /(?<=^|[\n;&|"'`(]\s*|\b(?:npx|bunx|pnpx|exec)\s+)(?:vite|next\s+dev|nuxt\s+dev|astro\s+dev|remix\s+dev)\b/,
  /\buvicorn\s+\S+/,
  /\bflask\s+run\b/,
  /\bmanage\.py\s+runserver\b/,
  /\brails\s+(?:s|server)\b/,
  /\bdocker[\s-]compose\s+up\b/,
  /\bpython3?\s+-m\s+http\.server\b/,
  /\bstreamlit\s+run\b/,
];
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d{2,5})?(?:\/[^\s"'`)\]\\]*)?/;

/** The first sign of a dev server in these tool calls/outputs, as a short human reason; null if none. */
export function detectDevServer(texts: string[]): string | null {
  for (const text of texts) {
    for (const re of DEV_COMMANDS) {
      const m = text.match(re);
      if (m) return `ran \`${m[0]}\``;
    }
  }
  for (const text of texts) {
    const m = text.match(LOCAL_URL);
    if (m) return `served ${m[0]}`;
  }
  return null;
}
