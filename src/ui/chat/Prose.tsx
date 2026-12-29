import { mediaKind } from "@shared/media";
import type { Conversation, Folder, PullDetail, TurnDiff } from "@shared/types";
import { Check, Copy, Eye, FileCode, Maximize2, Play, WrapText } from "lucide-react";
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CodeBlock, CodeBlockCopyButton, defaultRemarkPlugins, extractTableDataFromElement, Streamdown, tableDataToMarkdown, useIsCodeFenceIncomplete, type Components } from "streamdown";
import { diffHash, setCodeBack } from "../diff/route";
import { api, serverUrl } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { openExternal } from "../repos/ExternalLink";
import { openLightbox, type LightboxItem } from "./Lightbox";
import { pullRef, remarkAlerts } from "./markdown";
import { asPath, decode, hrefPath } from "./paths";
import { count } from "../lib/count";
import { px } from "../lib/px";

const CONTROLS = { code: { copy: true, download: false }, table: false, mermaid: false };
const BOOT_TIMEOUT_MS = 45_000; // VS Code start + workbench + bridge, like Diff mode's "Open in VS Code"
const IS_MAC = /Mac/.test(navigator.platform), IS_WIN = /Win/.test(navigator.platform);
const REVEAL_LABEL = IS_MAC ? "Reveal in Finder" : IS_WIN ? "Show in File Explorer" : "Show in folder";

/** The conversation whose folders a relative path in its chat starts from. */
export const ConvContext = createContext<Pick<Conversation, "id" | "panelId"> | null>(null);
/** What a chat offers the things drawn inside it: the composer, and the turns' diffs. */
export interface ChatActions { quote: (text: string) => void; attach: (files: File[]) => void; diffs: TurnDiff[] }
export const ChatActionsContext = createContext<ChatActions | null>(null);

/** Clipboard, with an HTML flavour when there is one (a table pastes as cells in a spreadsheet, as Markdown elsewhere). */
export async function copyText(text: string, html?: string) {
  if (html && typeof ClipboardItem !== "undefined") {
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
  }
  return navigator.clipboard.writeText(text);
}

/** "Copied" for a moment after a click. */
export function useCopied(): [boolean, (text: string, html?: string) => void] {
  const [done, setDone] = useState(false);
  return [done, (text, html) => void copyText(text, html).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })];
}

/** A folder opens in the system file manager; a file in VS Code mode, at its line, with this chat on the right
 *  and Esc going back to where it was clicked (a canvas card opens again). */
async function openPath(conv: Pick<Conversation, "id" | "panelId">, selectPanel: (id: string) => void, path: string, line?: number) {
  const convId = conv.id;
  const hit = await api("POST /api/files/open", { body: { convId, path } });
  if (hit.kind === "folder") return;
  if (!location.hash.startsWith("#/code")) setCodeBack({ convId, hash: location.hash.startsWith("#/canvas") ? `#/canvas/${encodeURIComponent(convId)}` : location.hash || "#/canvas" });
  selectPanel(conv.panelId); // VS Code mode shows the active panel's window
  location.hash = "#/code";
  const started = Date.now();
  for (;;) {
    try { return void await api("POST /api/vscode/open-file", { body: { convId, path: hit.path, line } }); }
    catch (err) {
      // until the window's bridge says hello the server answers "not open ... yet": keep trying while VS Code boots
      if (!/not open/.test((err as Error).message) || Date.now() - started > BOOT_TIMEOUT_MS) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

/** The newest turn diff that changed this file, for "Open diff". */
function changedIn(diffs: TurnDiff[], folders: Folder[], abs: string) {
  for (const d of diffs.toReversed()) {
    const f = d.files.find((x) => { const root = folders.find((r) => r.id === x.folderId); return root && `${root.path.replace(/[\\/]$/, "")}/${x.path}`.replaceAll("\\", "/") === abs.replaceAll("\\", "/"); });
    if (f) return { turn: d.turn, file: `${f.folderId}:${f.path}` };
  }
  return null;
}

type Menu = { x: number; y: number; hit?: { path: string; kind: "file" | "folder"; rel: string | null }; error?: string };

/** Right-click (or the context-menu key) on a path: open, reveal, copy, its diff, a preview. */
function PathMenu({ menu, path, line, onOpen, onClose }: { menu: Menu; path: string; line?: number; onOpen: () => void; onClose: () => void }) {
  const conv = useContext(ConvContext)!, actions = useContext(ChatActionsContext);
  const { folders } = usePanelsContext();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector("button")?.focus();
    const away = (e: Event) => box.current?.contains(e.target as Node) || onClose();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("mousedown", away); window.addEventListener("scroll", away, true); window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("scroll", away, true); window.removeEventListener("keydown", key, true); };
  }, []);
  const hit = menu.hit;
  const diff = hit?.kind === "file" && actions ? changedIn(actions.diffs, folders, hit.path) : null;
  const run = (f: () => unknown) => () => { onClose(); void f(); };
  const items: [string, () => unknown][] = hit ? [
    [hit.kind === "folder" ? "Open folder" : `Open in VS Code${line ? ` at line ${line}` : ""}`, onOpen],
    [REVEAL_LABEL, () => api("POST /api/files/open", { body: { convId: conv.id, path, action: "reveal" } })],
    ["Copy full path", () => copyText(hit.path)],
    ...(hit.rel ? [["Copy relative path", () => copyText(hit.rel!)] as [string, () => unknown]] : []),
    ...(diff ? [["Open diff", () => { location.hash = `${diffHash(conv.id, diff.turn)}/${encodeURIComponent(diff.file)}`; }] as [string, () => unknown]] : []),
    ...(mediaKind(hit.path) ? [["Preview", () => openLightbox({ items: [{ kind: mediaKind(hit.path) === "video" ? "video" : "image", src: rawUrl(conv.id, hit.path), name: hit.path }], index: 0, attach: actions?.attach })] as [string, () => unknown]] : []),
  ] : [];
  return createPortal( // on <body>: the canvas window is transformed, which would clip and shift a fixed menu
    <div ref={box} className="pop path-menu" role="menu" aria-label={`File options for ${path}`} style={{ left: Math.min(px(menu.x), px(innerWidth) - 260), top: Math.min(px(menu.y), px(innerHeight) - 260) }}>
      {menu.error ? <p className="path-menu-note">{menu.error}</p> : !hit ? <p className="path-menu-note">Finding {path}…</p>
        : items.map(([label, f]) => <button key={label} role="menuitem" onClick={run(f)}>{label}</button>)}
    </div>,
    document.body,
  );
}

function PathLink({ path, line, children }: { path: string; line?: number; children: ReactNode }) {
  const conv = useContext(ConvContext);
  const { select } = usePanelsContext();
  const [error, setError] = useState<string>();
  const [menu, setMenu] = useState<Menu | null>(null);
  if (!conv) return <>{children}</>;
  const open = () => { setError(undefined); openPath(conv, select, path, line).catch((err: Error) => setError(err.message)); };
  const showMenu = (x: number, y: number) => {
    setMenu({ x, y });
    api("POST /api/files/open", { body: { convId: conv.id, path, action: "resolve" } })
      .then((hit) => setMenu((m) => m && { ...m, hit }), (err: Error) => setMenu((m) => m && { ...m, error: err.message }));
  };
  return (
    <>
      <button type="button" className="path-link" data-error={!!error || undefined} title={error ?? `Open ${path}${line ? ` at line ${line}` : ""} (right-click for more)`}
        onClick={open} onContextMenu={(e) => { e.preventDefault(); showMenu(e.clientX, e.clientY); }}
        onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); showMenu(r.left, r.bottom + 4); } }}>{children}</button>
      {menu && <PathMenu menu={menu} path={path} line={line} onOpen={open} onClose={() => setMenu(null)} />}
    </>
  );
}

const isWeb = (src: string) => /^(https?|data|blob):/i.test(src);
const rawUrl = (convId: string, path: string) => serverUrl(`/api/files/raw?${new URLSearchParams({ convId, path })}`);

/** Every image and video of this reply (or turn), in order, for the lightbox's previous / next. */
function siblings(el: Element): { items: LightboxItem[]; index: number } {
  const root = el.closest(".turn") ?? el.closest(".prose") ?? el.parentElement!;
  const all = [...root.querySelectorAll<HTMLImageElement | HTMLVideoElement>("img.chat-media, video.chat-media, .msg-images img")];
  const items = all.map((m): LightboxItem => ({ kind: m.tagName === "VIDEO" ? "video" : "image", src: m.currentSrc || m.src, name: m.getAttribute("alt") || m.dataset.name || "" }));
  return { items, index: Math.max(0, all.indexOf(el as HTMLImageElement)) };
}

/** An image, video or audio file the agent named, shown in the chat; click to enlarge. Local files come through the server. */
function Media({ src, alt }: { src: string; alt?: string }) {
  const convId = useContext(ConvContext)?.id;
  const actions = useContext(ChatActionsContext);
  const [failed, setFailed] = useState(false);
  const url = isWeb(src) ? src : convId && rawUrl(convId, src);
  if (!url || failed) return null;
  const kind = mediaKind(src) ?? "image";
  const enlarge = (el: Element) => openLightbox({ ...siblings(el), attach: actions?.attach });
  // anonymous CORS for our own server only, so the lightbox can draw on it; a remote site without CORS headers would refuse
  const common = { className: "chat-media", src: url, crossOrigin: isWeb(src) ? undefined : ("anonymous" as const), "data-name": src, onError: () => setFailed(true) };
  if (kind === "audio") return <audio {...common} controls preload="metadata" />;
  if (kind === "video") {
    return (
      <span className="media-box">
        <video {...common} controls preload="metadata" />
        <button className="icon-btn media-enlarge" aria-label="Enlarge video" title="Enlarge" onClick={(e) => enlarge(e.currentTarget.previousElementSibling!)}><Maximize2 size={16} aria-hidden /></button>
      </span>
    );
  }
  return <img {...common} alt={alt ?? ""} loading="lazy" role="button" tabIndex={0} title="Enlarge"
    onClick={(e) => enlarge(e.currentTarget)} onKeyDown={(e) => e.key === "Enter" && enlarge(e.currentTarget)} />;
}

// ---- links: favicons, and pull requests of this panel's repos as a preview card ----
const pulls = new Map<string, Promise<PullDetail>>(); // one fetch per PR while the app runs

function PullCard({ folderId, number, at, onLeave }: { folderId: string; number: number; at: DOMRect; onLeave: () => void }) {
  const [pr, setPr] = useState<PullDetail | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const key = `${folderId}#${number}`;
    if (!pulls.has(key)) pulls.set(key, api("GET /api/repos/:folderId/pulls/:number", { params: { folderId, number: String(number) } }));
    pulls.get(key)!.then(setPr, (err: Error) => { pulls.delete(key); setError(err.message); });
  }, [folderId, number]);
  return createPortal( // on <body>, below the link: inside the chat a later card would cover it
    <span className="pop pull-card" role="tooltip" onMouseLeave={onLeave} style={{ left: Math.min(px(at.left), px(innerWidth) - 440), top: px(at.bottom) + 6 }}>
      {error ? <span className="pull-card-note">{error}</span> : !pr ? <span className="pull-card-note">Loading pull request {number}…</span> : <>
        <span className="pull-card-head"><span className="badge" data-kind={pr.state === "merged" || pr.state === "open" ? "ok" : undefined}>{pr.state}</span><b>#{pr.number}</b> {pr.title}</span>
        <span className="pull-card-meta">{pr.author} · {pr.head} → {pr.base} · <span className="add">+{pr.additions}</span> <span className="del">−{pr.deletions}</span> · {count(pr.changedFiles, "file")}</span>
        <button className="btn-ghost" onClick={() => { location.hash = `#/repos/${folderId}/pull/${number}`; }}>Open in Repos</button>
      </>}
    </span>,
    document.body,
  );
}

function WebLink({ href, children, rest }: { href: string; children: ReactNode; rest: Record<string, unknown> }) {
  const { folders } = usePanelsContext();
  const [hover, setHover] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  let host = "";
  try { host = new URL(href).hostname; } catch { /* not a URL */ }
  const pr = pullRef(href);
  const folder = pr && folders.find((f) => f.remote && f.remote.host.toLowerCase() === pr.host && f.remote.repo.toLowerCase() === pr.repo.toLowerCase());
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host);
  return (
    <span className="web-link" onMouseEnter={(e) => { const r = e.currentTarget.getBoundingClientRect(); timer.current = setTimeout(() => setHover(r), 350); }}
      onMouseLeave={(e) => { clearTimeout(timer.current); if (!(e.relatedTarget instanceof Node && document.querySelector(".pull-card")?.contains(e.relatedTarget))) setHover(null); }}>
      <a {...rest} href={href} target="_blank" rel="noopener noreferrer" title={href} onClick={(e) => { if (/^https?:/i.test(href)) { e.preventDefault(); openExternal(href); } }}>
        {host && !local && <img className="favicon" src={`https://${host}/favicon.ico`} alt="" aria-hidden onLoad={(e) => { e.currentTarget.dataset.ok = ""; }} />}
        {children}
      </a>
      {hover && folder && <PullCard folderId={folder.id} number={pr.number} at={hover} onLeave={() => setHover(null)} />}
    </span>
  );
}

// ---- fenced code: wrap, a Markdown preview, mermaid diagrams, run in a terminal ----
const SHELL = /^(bash|sh|zsh|shell|console|fish|powershell|ps1|pwsh|cmd|bat)$/i;

function RunButton({ code, language }: { code: string; language: string }) {
  const conv = useContext(ConvContext);
  const [state, setState] = useState<string>();
  if (!conv) return null;
  const command = code.split("\n").map((l) => l.replace(/^\s*[$>]\s/, "")).join("\n"); // a pasted `$ cmd` prompt is not part of the command
  return (
    <button className="code-action" aria-label="Run in terminal" title={state ?? "Run in a terminal, in this conversation's folder"}
      onClick={() => api("POST /api/terminal/run", { body: { convId: conv.id, command, language } }).then(() => setState("Opened a terminal"), (err: Error) => setState(err.message))}>
      <Play size={14} aria-hidden />
    </button>
  );
}

function Mermaid({ code }: { code: string }) {
  const [svg, setSvg] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    (async () => {
      const mermaid = (await import("mermaid")).default; // loaded on the first diagram, not at launch
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: document.documentElement.dataset.theme === "light" ? "default" : "dark" });
      const out = await mermaid.render(`mmd-${crypto.randomUUID()}`, code);
      if (!stale) setSvg(out.svg);
    })().catch((err: Error) => stale || setError(err.message));
    return () => { stale = true; };
  }, [code]);
  if (error) return <div className="code-fence"><CodeBlock code={code} language="mermaid"><CodeBlockCopyButton /></CodeBlock><p className="form-error">This diagram can't be drawn: {error}</p></div>;
  if (!svg) return <div className="mermaid-box mermaid-loading">Drawing diagram…</div>;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return (
    <figure className="mermaid-box" role="button" tabIndex={0} title="Enlarge" aria-label="Diagram"
      onClick={() => openLightbox({ items: [{ kind: "image", src, name: "Diagram" }], index: 0 })}
      dangerouslySetInnerHTML={{ __html: svg }} />
  ); // mermaid's strict mode sanitizes the SVG it hands back
}

function CodeFence({ language, code }: { language: string; code: string }) {
  const incomplete = useIsCodeFenceIncomplete();
  const [wrap, setWrap] = useState(false);
  const [preview, setPreview] = useState(false);
  const md = /^(md|markdown)$/i.test(language);
  if (language === "mermaid" && !incomplete) return <Mermaid code={code} />;
  if (md && preview) {
    return (
      <div className="md-preview">
        <button className="btn-ghost md-preview-toggle" onClick={() => setPreview(false)}><FileCode size={14} aria-hidden /> Show Markdown source</button>
        <Prose text={code} />
      </div>
    );
  }
  return (
    <div className="code-fence" data-wrap={wrap || undefined}>
      <CodeBlock code={code} language={language} isIncomplete={incomplete} lineNumbers={false}>
        {md && !incomplete && <button className="code-action" aria-label="Show rendered Markdown" title="Show rendered Markdown" onClick={() => setPreview(true)}><Eye size={14} aria-hidden /></button>}
        {SHELL.test(language) && !incomplete && <RunButton code={code} language={language} />}
        <button className="code-action" aria-pressed={wrap} aria-label={wrap ? "Disable line wrap" : "Wrap lines"} title={wrap ? "Disable line wrap" : "Wrap lines"} onClick={() => setWrap(!wrap)}><WrapText size={14} aria-hidden /></button>
        <CodeBlockCopyButton />
      </CodeBlock>
    </div>
  );
}

function TableCopy({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [done, copy] = useCopied();
  return (
    <div className="table-wrap" ref={box}>
      <button className="code-action table-copy" aria-label="Copy table" title={done ? "Copied" : "Copy table"}
        onClick={() => { const t = box.current?.querySelector("table"); if (t) copy(tableDataToMarkdown(extractTableDataFromElement(t)), t.outerHTML); }}>
        {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
      {children}
    </div>
  );
}

const REMARK = [...Object.values(defaultRemarkPlugins), remarkAlerts];
const ALLOWED = { blockquote: ["dataAlert"] }; // the sanitizer keeps only attributes it is told about
const ALERT_LABEL: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };

const COMPONENTS: Components = {
  inlineCode: ({ children, node: _, ...rest }) => {
    const code = <code {...rest}>{children}</code>;
    const p = typeof children === "string" ? asPath(children) : null;
    if (!p) return code;
    return <><PathLink {...p}>{code}</PathLink>{mediaKind(p.path) && <Media src={p.path} />}</>;
  },
  code: ({ className, children }) => <CodeFence language={/language-(\S+)/.exec(className ?? "")?.[1] ?? "text"} code={String(children ?? "").replace(/\n$/, "")} />,
  a: ({ href = "", children, node: _, ...rest }) => {
    const p = hrefPath(href);
    if (p) return <><PathLink {...p}>{children}</PathLink>{mediaKind(p.path) && <Media src={p.path} />}</>;
    return <WebLink href={href} rest={rest}>{children}</WebLink>;
  },
  img: ({ src, alt }) => {
    if (typeof src !== "string" || !src) return null;
    return <Media src={isWeb(src) ? src : decode(src).replace(/^file:\/\//i, "")} alt={alt} />;
  },
  table: ({ node: _, children, ...rest }) => <TableCopy><table {...rest}>{children}</table></TableCopy>,
  blockquote: ({ node: _, children, ...rest }) => {
    const kind = (rest as Record<string, unknown>)["data-alert"] as string | undefined;
    if (!kind) return <blockquote {...rest}>{children}</blockquote>;
    return <div className="alert" data-alert={kind} role="note"><p className="alert-label">{ALERT_LABEL[kind]}</p>{children}</div>;
  },
};

// streamdown blocks file:// links and images, and reads `C:\x` as a scheme; as plain paths they pass (a drive as
// `/C:/x`, which asPath reads back), and the server decides what may be read.
const unFile = (md: string) => md.replace(/\]\((<?)(?:file:\/\/)?(\/?[A-Za-z]:[\\/])/gi, (_, lt: string, drive: string) => `](${lt}/${drive.replace(/^\//, "")}`)
  .replace(/\]\((<?)file:\/\//gi, "]($1");

// memo: a streamed token re-renders the chat; finished messages must not re-parse their markdown
export const Prose = memo(({ text, live }: { text: string; live?: boolean }) => (
  <div className="prose">
    <Streamdown mode={live ? "streaming" : "static"} isAnimating={live} controls={CONTROLS} tableMaxHeight={0} components={COMPONENTS}
      remarkPlugins={REMARK} allowedTags={ALLOWED}>{unFile(text)}</Streamdown>
  </div>
));
