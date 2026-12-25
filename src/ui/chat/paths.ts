// Which bits of a chat are file paths: `src/app.ts:12`, `~/out/demo.gif`, `C:\repo\a.py`, `[notes](docs/plan.md)`.

// a bare name with no folder in it is a path only with one of these, so `console.log` or `os.path` stay code
const EXTS = new Set(("ts tsx js jsx mjs cjs json jsonc md mdx txt py rb go rs java kt kts swift c h cc cpp hpp cs php lua sh bash zsh ps1 " +
  "html htm css scss sass less vue svelte astro sql yaml yml toml ini env xml csv tsv lock gradle tf tfvars proto graphql gql dockerfile " +
  "ipynb pdf png jpg jpeg gif webp avif bmp ico svg mp4 m4v webm mov ogv mp3 wav ogg oga m4a flac aac zip").split(" "));
// a URL route (`/api/files`) starts with `/` too; real absolute paths start in one of these (`/c/` is Git Bash's C:)
const ROOTS = /^\/([A-Za-z]|Users|home|tmp|var|private|opt|etc|usr|srv|root|mnt|media|Volumes|Applications|Library|System|workspace|workspaces|data|app|code|nix|run)(\/|$)/;
const BAD = /[\n\t<>"'`|;${}*?()[\]]|:\/\/(?!\/)/; // shell, code and URLs, but file:/// is a path

/** A path with its line (`:12`, `:12-20`, `:12:5`, `#L12`), or null when the text is not one. */
export function asPath(text: string, inLink = false): { path: string; line?: number } | null {
  let s = text.trim().replace(/^file:\/\//, "").replace(/\/\*{1,2}$/, "/") // `src/server/*`: the folder
    .replace(/^\/([A-Za-z]:[\\/])/, "$1"); // `/C:/x`, from file:///C:/x or a drive link made safe for markdown
  if (!s || s.length > 1024 || s.startsWith("@") || BAD.test(s)) return null;
  let line: number | undefined;
  const at = /(?::(\d+)(?:[-:]\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(s);
  if (at) { line = Number(at[1] ?? at[2]); s = s.slice(0, at.index); }
  if (s.startsWith("/") && !s.startsWith("//") && !ROOTS.test(s)) return null;
  const absolute = /^(\/|~(\/|$)|[A-Za-z]:[\\/]|\\\\)/.test(s);
  if (s.includes(" ") && !absolute && !inLink) return null; // `bun run dev` is a command; only a full path (or a link) may hold spaces
  if (!/[A-Za-z]/.test(s)) return null; // `1/2`, `/`
  if (!absolute && !/[\\/]/.test(s)) { // a bare name
    const ext = /\.([A-Za-z][\w-]*)$/.exec(s)?.[1]?.toLowerCase();
    if (!ext || !EXTS.has(ext)) return null;
  }
  return { path: s, line };
}

export const decode = (s: string) => { try { return decodeURI(s); } catch { return s; } };

/** A link's href as a path: anything but a web, mail or in-page link. */
export const hrefPath = (href: string) => (/^(#|[a-z][\w+.-]*:(?!\/\/\/))/i.test(href) && !/^[A-Za-z]:[\\/]/.test(href) ? null : asPath(decode(href), true));
