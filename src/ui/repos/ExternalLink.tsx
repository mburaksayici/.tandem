import { extraApi } from "../apps/client";

const isTauri = "__TAURI_INTERNALS__" in window;

/** Opens an http(s) URL in the system browser: in Tauri through the server's opener, in a browser as a new tab. */
export function openExternal(url: string) {
  if (!isTauri) return void window.open(url, "_blank", "noopener,noreferrer");
  extraApi("POST /api/open-url", { body: { url } }).catch((err) => console.error(`[link] open ${url} failed:`, err));
}

/** A link out of tandem. Non-http(s) hrefs render as plain text. */
export function ExternalLink({ href, children, className, title }: { href: string | null | undefined; children: React.ReactNode; className?: string; title?: string }) {
  if (!href || !/^https?:\/\//i.test(href)) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} title={title ?? href}
      onClick={(e) => { if (!isTauri) return; e.preventDefault(); openExternal(href); }}>
      {children}
    </a>
  );
}
