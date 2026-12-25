// Pure text helpers for the chat renderer: no DOM, no server, so they test in isolation.

// ---- GitHub alerts: `> [!NOTE]` ... as a coloured callout ----
const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/i;
type MdNode = { type: string; value?: string; children?: MdNode[]; data?: { hProperties?: Record<string, unknown> } };
/** remark plugin: a blockquote opening with `[!KIND]` loses the marker and gets `data-alert`. */
export function remarkAlerts() {
  const walk = (n: MdNode) => n.children?.forEach((c) => {
    const p = c.type === "blockquote" ? c.children?.[0] : undefined;
    const t = p?.type === "paragraph" ? p.children?.[0] : undefined;
    const m = t?.type === "text" ? ALERT.exec(t.value ?? "") : null;
    if (m) {
      t!.value = t!.value!.slice(m[0].length);
      if (!t!.value) p!.children!.shift();
      if (p!.children?.[0]?.type === "break") p!.children.shift();
      if (!p!.children?.length) c.children!.shift();
      c.data = { ...c.data, hProperties: { ...c.data?.hProperties, dataAlert: m[1]!.toLowerCase() } };
    }
    walk(c);
  });
  return (tree: MdNode) => walk(tree);
}

const PULL = /^https?:\/\/([^/]+)\/(.+?)\/(?:-\/)?(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/(\d+)/i;
/** A pull / merge request URL on any code host -> its host, repo and number. */
export function pullRef(url: string) {
  const m = PULL.exec(url);
  return m ? { host: m[1]!.toLowerCase(), repo: m[2]!, number: Number(m[3]) } : null;
}

/** `plans/<first heading>.md`, as a file name. */
export const planFileName = (plan: string) => {
  const title = /^#{1,3}\s+(.+)$/m.exec(plan)?.[1] ?? "plan";
  const slug = title.toLowerCase().replace(/[`*_]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "plan";
  return `plans/${slug}.md`;
};

/** "> line" per line, then a blank line for the reply. */
export const quoted = (text: string) => `${text.trim().split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n\n`;
