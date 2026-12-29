import { keys, mod } from "../lib/keys";
import type { GroupProposal } from "@shared/api";
import type { AgentKind, Conversation, Feature, PermissionMode } from "@shared/types";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { ArrowDownWideNarrow, ChevronDown, Clock, Download, Eye, FolderGit2, Group, Layers, LayoutGrid, Plus, Search, Sparkles, SquarePlus, Undo2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChatView } from "../chat/ChatView";
import type { Image } from "../chat/useChat";
import { useSeen } from "../focus/Page";
import { longEnough, useHistorySearch } from "../history/useHistorySearch";
import { api } from "../lib/api";
import { getDraft, NEW, talk } from "../lib/drafts";
import { FolderDrawer } from "../panels/Folders";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { Menu } from "../shell/Menu";
import "./canvas.css";
import { Card, CARD_W, OPEN_H, OPEN_W, type CardNode } from "./Card";
import { BOX_PAD, BOX_TOP, FeatureBoxes, FeaturePrompt, ForkLines, Lasso, SuggestPanel, tidyShown, type Box } from "./Features";
import { gridSlots, inside, viewAt, type Pt } from "./lasso";
import { ImportSessions } from "./ImportSessions";
import { Channels } from "./Channels";
import { Choice, NewConversation } from "./NewConversation";
import { MicButton, useLive } from "../chat/Dictation";
import { getSettings, useSettings } from "../settings/store";
import { intoPage } from "../shell/arrows";
import { latest } from "./time";
import { KINDS, parseShow, SHOW_MAX, showLabel, shown, type Show, type ShowKind } from "./show";
import { useConversations } from "./useConversations";
import { px } from "../lib/px";

const nodeTypes = { conv: Card };
const GROW_MS = 200;
/** Room inside, in the canvas's own pixels: a DOMRect is in screen pixels, which differ when Settings makes everything larger. */
const roomIn = (el: Element) => ({ width: el.clientWidth, height: el.clientHeight });
let lastComposerAt: { x: number; y: number; featureId?: string } | null = null; // survives leaving the canvas
const RECENT_GAP = 40;
const MOVE_MS = 320; // --d-medium: the view and the cards travel together
// xyflow reads a bare number as pixels (0.2 became 0px): clear the toolbar on top and the mic below
const PAD = { top: 44, bottom: 128, left: 48, right: 48 };
const FIT_PAD = { top: "44px", bottom: "128px", left: "48px", right: "48px" } as const;
const READ_ZOOM = 0.9; // below this a card's words get too small to read
const VOICE_KEY = "tandem.voiceUsed"; // the microphone needs no label once it has been used
/** As many columns as fit at full size (readable type beats more cards), at least two. */
const recentCols = (width: number, margin: number) => Math.max(2, Math.floor((width - 2 * margin + RECENT_GAP) / (CARD_W + RECENT_GAP)));
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SUB_KEY = "tandem.subpanel."; // + panel id: the group the canvas is opened on
const SHOW_KEY = "tandem.show."; // + panel id: which cards are on show
/** The Show menu's rows: words before and after the row's own number. */
const SHOW_ROWS: Record<ShowKind, [string, string]> = { all: ["All conversations", ""], days: ["Active in the last", "days"], latest: ["Latest", "conversations"], group: ["Latest", "per group"] };

/** The near-full-screen chat window: fades and scales in, and back out when `closing`. */
function Expanded(props: { closing: boolean; onClosed: () => void; fill?: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const grow = (reverse: boolean) => {
    if (reducedMotion()) return Promise.resolve();
    const frames: Keyframe[] = [{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }];
    return box.current!.animate(reverse ? frames.reverse() : frames, { duration: GROW_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" }).finished;
  };
  useLayoutEffect(() => { void grow(false); }, []);
  useEffect(() => {
    if (props.closing) grow(true).then(props.onClosed, props.onClosed);
  }, [props.closing]);
  return <div className="expanded" data-closing={props.closing || undefined} data-fill={props.fill || undefined}><div className="expanded-box" ref={box}>{props.children}</div></div>;
}

function Canvas() {
  const { panels, active, select, folders, loadError } = usePanelsContext();
  const { convs, setConvs, loaded, error, setError } = useConversations(active?.id);
  // a subpanel: one group opened on its own; the canvas draws only its cards and new conversations join it
  const [sub, setSub] = useState(() => localStorage.getItem(SUB_KEY + active?.id));
  useEffect(() => { if (sub) localStorage.setItem(SUB_KEY + active?.id, sub); else localStorage.removeItem(SUB_KEY + active?.id); }, [sub]);
  useEffect(() => { if (sub && loaded && !convs.some((c) => c.featureId === sub)) setSub(null); }, [sub, loaded, convs]); // ungrouped or all closed
  const flow = useReactFlow();
  const initialized = useNodesInitialized();
  const wrap = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]);
  const [open, setOpen] = useState<{ id: string; full: boolean; closing: false | "card" | "away"; reading?: boolean } | null>(null); // full screen closes to its open card, or away to the others
  useSeen(open?.id);
  const [now, setNow] = useState(Date.now); // a minute tick: lit cards go dark once they age out, old ones leave the Show filter
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  const [show, setShow] = useState<Show>(() => parseShow(localStorage.getItem(SHOW_KEY + active?.id)));
  useEffect(() => { localStorage.setItem(SHOW_KEY + active?.id, JSON.stringify(show)); }, [show]);
  const inSub = sub ? convs.filter((c) => c.featureId === sub) : convs;
  const onShow = shown(inSub, show, now);
  // the open conversation stays drawn even when the filter would hide it (History's "Bring back" opens old ones)
  const visible = open && !onShow.some((c) => c.id === open.id) ? [...onShow, ...inSub.filter((c) => c.id === open.id)] : onShow;
  const hidden = inSub.length - visible.length;
  const [composerAt, setComposerAt] = useState(() => (getDraft(NEW) ? lastComposerAt : null)); // a half-written new conversation reopens
  useEffect(() => { lastComposerAt = composerAt; }, [composerAt]);
  const heard = useLive(NEW); // the canvas mic, as it is typed out
  const [voiceUsed, setVoiceUsed] = useState(() => localStorage.getItem(VOICE_KEY) !== null);
  const [spoken, setSpoken] = useState(""); // what the canvas mic heard: the first prompt of the next conversation
  const [drawer, setDrawer] = useState(false);
  const [importing, setImporting] = useState(false);
  const fittedFor = useRef<string | null>(null);
  const [fitted, setFitted] = useState(false); // the first fit has landed: opening a card before it would be zoomed back out
  const [features, setFeatures] = useState<Feature[]>([]);
  const [lassoing, setLassoing] = useState(false);
  const [untidy, setUntidy] = useState<Map<string, Pt> | null>(null); // where the cards were before Tidy
  const [suggest, setSuggest] = useState<{ agent: AgentKind; count: number; keep: string[]; busy: boolean; proposals: GroupProposal[] | null } | null>(null);
  const [recentColumns, setRecentColumns] = useState(2);
  const [recent, setRecent] = useState(false); // cards temporarily laid out newest-first; their saved positions are untouched
  const [tween, setTween] = useState(false); // keep the slide animation on while cards settle back
  const savedView = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const [find, setFind] = useState<string | null>(null); // ⌘F / Ctrl+F: null = closed
  const findInput = useRef<HTMLInputElement>(null);
  const needle = find?.trim().toLowerCase() ?? "";
  const { hits: textHits } = useHistorySearch(longEnough(needle) ? needle : null, { panelId: active?.id }); // body text; the headline is matched locally
  const matches = needle ? new Set([
    ...visible.filter((c) => `${c.title} ${c.summary}`.toLowerCase().includes(needle)).map((c) => c.id),
    ...(textHits ?? []).map((h) => h.conversation.id).filter((id) => visible.some((c) => c.id === id)),
  ]) : null;
  const matchKey = matches ? [...matches].join() : "";
  const [picked, setPicked] = useState<{ ids: string[]; at: Pt } | null>(null); // the conversations inside the loop, and where to ask

  // features follow the conversations: a refetch whenever anyone joins, leaves or closes
  const memberKey = convs.map((c) => c.featureId).join();
  useEffect(() => {
    if (!active) return;
    let stale = false;
    api("GET /api/panels/:id/features", { params: { id: active.id } }).then((f) => stale || setFeatures(f), (err: Error) => setError(err.message));
    return () => { stale = true; };
  }, [active?.id, memberKey]);

  /** Every card when that stays readable; else full-size type, on whoever needs you, then who is working, then the newest. The corner button still fits all. */
  const moved = useRef(false); // the user has panned or zoomed since: a resize leaves their view alone
  const fit = (ms = reducedMotion() ? 0 : MOVE_MS): Promise<boolean> => {
    if (!wrap.current) return Promise.resolve(false); // the user left the canvas before a queued fit ran
    moved.current = false;
    const cards = flow.getNodes() as CardNode[], view = roomIn(wrap.current.querySelector(".react-flow")!);
    const all = flow.getNodesBounds(cards);
    if (!cards.length || Math.min((view.width - PAD.left - PAD.right) / all.width, (view.height - PAD.top - PAD.bottom) / all.height) >= READ_ZOOM) return flow.fitView({ padding: FIT_PAD, maxZoom: 1, duration: ms });
    const rank = (c: Conversation) => (c.state === "needs-you" ? 0 : c.state === "running" ? 1 : 2);
    const first = cards.reduce((a, b) => ((rank(a.data.conv) - rank(b.data.conv) || b.data.conv.updatedAt - a.data.conv.updatedAt) <= 0 ? a : b));
    const at = { x: first.position.x + CARD_W / 2, y: first.position.y + (first.measured?.height ?? 160) / 2 };
    return flow.setViewport(viewAt(all, at, view, READ_ZOOM, PAD), { duration: ms });
  };

  const close = useCallback((id: string) => {
    api("POST /api/conversations/:id/close", { params: { id } }).then(
      () => setConvs((prev) => prev.filter((c) => c.id !== id)),
      (err: Error) => setError(err.message),
    );
    setOpen((o) => (o?.id === id ? null : o));
  }, []);

  const expand = useCallback(() => setOpen((o) => o && { ...o, full: true, closing: false, reading: false }), []);
  // full screen shrinks back to the card; the open card shrinks back to a plain card
  const collapse = useCallback(() => setOpen((o) => o && (o.full ? { ...o, closing: "card" } : null)), []);
  /** Esc and F: full screen goes straight back to the other conversations. */
  const leave = () => setOpen((o) => o && (o.full ? { ...o, closing: "away" } : null));
  const inCard = open && !open.full ? open.id : null; // full screen draws the chat itself; one ChatView per conversation

  // conversations -> nodes, keeping xyflow's own bookkeeping (measured size, dragging) on existing nodes
  useEffect(() => {
    setNodes((prev) => {
      const rank = new Map([...visible].sort((a, b) => b.updatedAt - a.updatedAt).map((c, i) => [c.id, i]));
      const tallest = Math.min(260, Math.max(160, ...prev.filter((n) => !n.data.open).map((n) => n.measured?.height ?? 0)));
      const hits = recent || !matches ? [] : visible.filter((c) => matches.has(c.id)).sort((a, b) => b.updatedAt - a.updatedAt);
      const cols = Math.min(3, Math.max(1, hits.length)), gridW = cols * (CARD_W + RECENT_GAP) - RECENT_GAP;
      const hitSlots = gridSlots(hits.length, { x: Math.min(...visible.map((c) => c.x)) - gridW - 160, y: Math.min(...visible.map((c) => c.y)) }, CARD_W, tallest, RECENT_GAP, cols);
      const gathered = new Map(hits.map((c, i) => [c.id, hitSlots[i]!]));
      const slots = recent ? gridSlots(visible.length, { x: 0, y: 0 }, CARD_W, tallest, RECENT_GAP, recentColumns) : [];
      const lit = latest(visible, now);
      const byId = new Map(prev.map((n) => [n.id, n]));
      return visible.map((conv) => {
      const old = byId.get(conv.id);
      const isOpen = conv.id === inCard;
      // the same data object keeps the memoised Card from re-rendering when another conversation changed
      const data = old && old.data.conv === conv && old.data.open === isOpen && old.data.panelFolders === folders ? old.data
        : { conv, folders: conv.folderIds.flatMap((id) => folders.filter((f) => f.id === id)), panelFolders: folders, open: isOpen, onClose: close, onExpand: expand, onCollapse: collapse };
      const extra = { draggable: !isOpen && !recent, zIndex: isOpen ? 1000 : 0, className: [matches && !matches.has(conv.id) && "card-dim", !isOpen && lit.has(conv.id) && "card-latest", !sub && !recent && conv.featureId && "card-grouped"].filter(Boolean).join(" ") || undefined, style: { transitionDelay: `${Math.min(rank.get(conv.id)!, 20) * 30}ms` } };
      const found = gathered.get(conv.id); // find hits fly out to a grid beside the canvas; the rest stay put, dimmed
      const home = recent ? slots[rank.get(conv.id)!]! : found ?? { x: conv.x, y: conv.y };
      return old ? { ...old, ...extra, draggable: extra.draggable && !found, position: old.dragging && !recent && !found ? old.position : home, data }
        : { id: conv.id, type: "conv" as const, position: home, data, ...extra };
      });
    });
  }, [convs, sub, show, open?.id, folders, close, inCard, recent, recentColumns, matchKey, now]);

  // entering or leaving a subpanel fits what is now on the canvas; arrows carry on from its first card, or from the group just left
  const lastSub = useRef(sub);
  useEffect(() => {
    const left = lastSub.current;
    lastSub.current = sub;
    if (left === sub) return; // the first run (and StrictMode's rerun of it): nothing entered or left
    setTimeout(() => void fit().then(() => {
      const at = document.activeElement;
      if (at !== document.body && !at?.matches(".card-grouped")) return; // a tab or control the user is on keeps the focus
      const box = !sub && left && wrap.current?.querySelector<HTMLElement>(`.feature-box[data-id="${left}"]`);
      if (box) box.focus({ preventScroll: true }); else intoPage();
    }), 60);
  }, [sub]);

  // gather on a find, fly back when it clears
  const findView = useRef<{ x: number; y: number; zoom: number } | null>(null);
  useEffect(() => {
    if (recent) return;
    setTween(true);
    const done = setTimeout(() => setTween(false), 1600);
    const ms = reducedMotion() ? 0 : MOVE_MS;
    if (matches?.size) {
      findView.current ??= flow.getViewport();
      setTimeout(() => void flow.fitView({ nodes: [...matches].map((id) => ({ id })), padding: "15%", maxZoom: 1, duration: ms }), 60);
    } else if (findView.current) {
      void flow.setViewport(findView.current, { duration: ms });
      findView.current = null;
    }
    return () => clearTimeout(done);
  }, [matchKey]);

  const toggleRecent = () => {
    const ms = reducedMotion() ? 0 : MOVE_MS;
    setLassoing(false);
    setPicked(null);
    setTween(true);
    setTimeout(() => setTween(false), 1600);
    if (recent) {
      setRecent(false);
      if (savedView.current) void flow.setViewport(savedView.current, { duration: ms });
    } else {
      savedView.current = flow.getViewport();
      setRecent(true);
      // full-size columns fill the width from the top; the wheel then scrolls down through the older ones
      const width = wrap.current!.clientWidth, margin = 48;
      const cols = recentCols(width, margin), span = cols * (CARD_W + RECENT_GAP) - RECENT_GAP;
      setRecentColumns(cols);
      const zoom = Math.min(1, (width - 2 * margin) / span);
      void flow.setViewport({ x: (width - span * zoom) / 2, y: 90, zoom }, { duration: ms });
    }
  };

  // the grown card must fit and be readable: centre on it, at 100% zoom unless the window is too small
  const wasOpen = useRef<string | null>(null);
  useEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = open?.id ?? null;
    // back from full screen, or shrunk back: arrows carry on from that card
    const back = inCard ?? (open ? null : was);
    if (back && document.activeElement === document.body) wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${back}"]`)?.focus({ preventScroll: true });
    const conv = inCard && convs.find((c) => c.id === inCard);
    if (!conv) return;
    const r = roomIn(wrap.current!);
    const zoom = Math.min(1, r.width / (OPEN_W + 80), r.height / (OPEN_H + 80));
    const at = flow.getNode(conv.id)?.position ?? conv; // in Recent the card sits in its slot, not at its saved spot
    void flow.setCenter(at.x + CARD_W / 2, at.y + OPEN_H / 2, { zoom, duration: reducedMotion() ? 0 : GROW_MS });
  }, [inCard, open?.id]);

  useEffect(() => {
    if (!initialized || !active || fittedFor.current === active.id) return;
    fittedFor.current = active.id;
    void fit(0).then(() => setFitted(true)); // queued by xyflow: it lands later, not now
  }, [initialized, active?.id]);

  // re-fit when the window is resized so cards are never cut off at the edge, unless the user chose this view
  const refit = useRef(() => {});
  refit.current = () => { if (!moved.current && !inCard && !recent && !needle) void fit(0); };
  useEffect(() => {
    let first = true;
    const ro = new ResizeObserver(() => { if (first) first = false; else refit.current(); });
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, [flow]);

  const onDragStop = (_: unknown, node: CardNode) => {
    setUntidy(null); // an undo now would also throw this move away
    const { x, y } = node.position;
    setConvs((prev) => prev.map((c) => (c.id === node.id ? { ...c, x, y } : c)));
    api("PATCH /api/conversations/:id", { params: { id: node.id }, body: { x, y } }).catch((err: Error) => setError(err.message));
  };

  const onLoop = (loop: Pt[]) => {
    const ids = loop.length < 8 ? [] : nodes.filter((n) => inside(loop, flow.flowToScreenPosition({
      x: n.position.x + (n.measured?.width ?? CARD_W) / 2, y: n.position.y + (n.measured?.height ?? 120) / 2,
    }))).map((n) => n.id);
 if (!ids.length) return; // a loop round nothing: draw again
    const r = wrap.current!.getBoundingClientRect();
    const mid = (k: "x" | "y") => loop.reduce((s, p) => s + p[k], 0) / loop.length;
    setPicked({ ids, at: { x: Math.min(Math.max(px(mid("x") - r.left), 190), px(r.width) - 190), y: Math.min(Math.max(px(mid("y") - r.top), 140), px(r.height) - 140) } });
  };

  /** The whole canvas, tidied: groups newest first from the top-left, each group's cards newest first, loose cards as one more block; cards out of view wait below; then fit. */
  const tidy = (next: Conversation[]) => {
    const seen = new Set([...shown(next, show, now), ...(sub ? shown(next.filter((c) => c.featureId === sub), show, now) : [])].map((c) => c.id));
    if (open) seen.add(open.id);
    const tallest = Math.min(260, Math.max(120, ...nodes.filter((n) => !n.data.open).map((n) => n.measured?.height ?? 0)));
    const r = wrap.current!.getBoundingClientRect();
    place(tidyShown(next, seen, tallest, r.width / r.height));
  };

  /** The Tidy button, and every change in the Show menu: what is on show packs into order. It moves cards placed by hand, so the button offers Undo for a while,
   *  back to where they were before the first of several tidies in a row. */
  const tidyNow = () => {
    const before = new Map([...convs.map((c) => [c.id, { x: c.x, y: c.y }] as const), ...(untidy ?? [])]);
    tidy(convs);
    setUntidy(before);
    setTimeout(() => setUntidy((u) => (u === before ? null : u)), 20_000);
  };

  // the Show menu tidies as you play with it, else a group's frame stretches round the few of its cards left on show
  const tidyLatest = useRef(tidyNow);
  tidyLatest.current = tidyNow;
  const lastShow = useRef(show);
  useEffect(() => {
    if (lastShow.current === show) return;
    const t = setTimeout(() => { lastShow.current = show; if (!recent) tidyLatest.current(); }, 250); // once a typed number settles, and the cards it brings are measured
    return () => clearTimeout(t);
  }, [show]);

  /** Slide cards to new spots, save what changed, and fit. */
  const place = (moved: Conversation[]) => {
    setUntidy(null);
    const was = new Map(convs.map((c) => [c.id, c]));
    setTween(true);
    setTimeout(() => setTween(false), 1600);
    setConvs(moved);
    Promise.all(moved.filter((c) => { const o = was.get(c.id); return !o || o.x !== c.x || o.y !== c.y || o.featureId !== c.featureId; })
      .map((c) => api("PATCH /api/conversations/:id", { params: { id: c.id }, body: { x: c.x, y: c.y, featureId: c.featureId } }))).catch((err: Error) => setError(err.message));
    setTimeout(() => void fit(), 60);
  };

  /** Put the lassoed conversations in `feature`, then tidy the canvas round the change. */
  const group = (feature: Feature, ids = picked!.ids) => {
    setPicked(null);
    setLassoing(false);
    tidy(convs.map((c) => (ids.includes(c.id) ? { ...c, featureId: feature.id } : c)));
  };

  const groupNew = (name: string) =>
    api("POST /api/features", { body: { panelId: active!.id, name } }).then((f) => group(f), (err: Error) => setError(err.message));

  const runSuggest = () => {
    setSuggest((s) => ({ ...s!, busy: true }));
    api("POST /api/panels/:id/features/suggest", { params: { id: active!.id }, body: { agent: suggest!.agent, count: suggest!.count, keep: suggest!.keep } })
      .then((proposals) => setSuggest((s) => s && { ...s, busy: false, proposals }), (err: Error) => { setSuggest((s) => s && { ...s, busy: false }); setError(err.message); });
  };

  const applySuggest = async (picks: GroupProposal[]) => {
    setSuggest(null);
    try {
      const into = new Map<string, string>();
      for (const p of picks) {
        const id = p.featureId ?? (await api("POST /api/features", { body: { panelId: active!.id, name: p.name } })).id;
        p.convIds.forEach((c) => into.set(c, id));
      }
      tidy(convs.map((c) => (into.has(c.id) ? { ...c, featureId: into.get(c.id)! } : c)));
    } catch (err) { setError((err as Error).message); }
  };

  const moveGroup = (f: Feature, dx: number, dy: number) =>
    setNodes((prev) => prev.map((n) => (n.data.conv.featureId === f.id ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)));

  const dropGroup = (f: Feature) => {
    setUntidy(null);
    const at = new Map(nodes.filter((n) => n.data.conv.featureId === f.id).map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    setConvs((prev) => prev.map((c) => (at.has(c.id) ? { ...c, ...at.get(c.id)! } : c)));
    Promise.all([...at].map(([id, p]) => api("PATCH /api/conversations/:id", { params: { id }, body: p }))).catch((err: Error) => setError(err.message));
  };

  const ungroup = (f: Feature) => {
    const ids = convs.filter((c) => c.featureId === f.id).map((c) => c.id);
    setConvs((prev) => prev.map((c) => (c.featureId === f.id ? { ...c, featureId: null } : c)));
    Promise.all(ids.map((id) => api("PATCH /api/conversations/:id", { params: { id }, body: { featureId: null } }))).catch((err: Error) => setError(err.message));
  };

  // each feature's rectangle wraps its members' live positions
  const boxes: Box[] = recent ? [] : features.flatMap((feature) => {
    const ns = nodes.filter((n) => n.data.conv.featureId === feature.id);
    if (!ns.length) return [];
    const x0 = Math.min(...ns.map((n) => n.position.x)), y0 = Math.min(...ns.map((n) => n.position.y));
    const x1 = Math.max(...ns.map((n) => n.position.x + (n.measured?.width ?? CARD_W))), y1 = Math.max(...ns.map((n) => n.position.y + (n.measured?.height ?? 120)));
    return [{ feature, x: x0 - BOX_PAD, y: y0 - BOX_TOP, w: x1 - x0 + 2 * BOX_PAD, h: y1 - y0 + BOX_TOP + BOX_PAD }];
  });

  /** Arrows travel the whole canvas: a card or group they land on outside the clear middle slides into view. */
  const follow = (el: Element) => {
    if (!el.matches(".react-flow__node, .feature-box") || document.documentElement.dataset.keys === undefined) return; // a press to drag is no travel; not :focus-visible, WebKit denies it after a click
    if (inCard) { if (el.getAttribute("data-id") === inCard) return; collapse(); } // travelling away puts the open card back
    const r = el.getBoundingClientRect(), w = wrap.current!.getBoundingClientRect();
    if (r.left >= w.left + 48 && r.right <= w.right - 48 && r.top >= w.top + 96 && r.bottom <= w.bottom - 128) return; // FIT_PAD
    moved.current = true;
    const c = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    void flow.setCenter(c.x, c.y, { zoom: flow.getZoom(), duration: reducedMotion() ? 0 : MOVE_MS });
  };

  /** A click that just misses a lit card still opens it: the nearest within 48px. */
  const nearLatest = (x: number, y: number) => {
    let best: string | undefined, bestD = 48;
    for (const el of wrap.current!.querySelectorAll<HTMLElement>(".react-flow__node.card-latest")) {
      const r = el.getBoundingClientRect(), d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < bestD) { bestD = d; best = el.dataset.id; }
    }
    return best;
  };

  const openChat = (id: string) => setOpen((o) => (o?.id === id ? o : { id, full: o?.full ?? false, closing: false }));

  const newAt = (clientX?: number, clientY?: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: clientX ?? r.left + r.width / 2, y: clientY ?? r.top + r.height / 2 });
    setComposerAt({ x: Math.round(p.x - CARD_W / 2), y: Math.round(p.y - 60), ...(sub && { featureId: sub }) });
  };

  /** "+": a new conversation, and the least recently used card on screen steps out past the right edge to make room. */
  const plus = () => {
    const r = wrap.current!.getBoundingClientRect();
    const tl = flow.screenToFlowPosition({ x: r.left, y: r.top }), br = flow.screenToFlowPosition({ x: r.right, y: r.bottom });
    const lru = nodes.filter((n) => n.position.x + (n.measured?.width ?? CARD_W) > tl.x && n.position.x < br.x && n.position.y + (n.measured?.height ?? 120) > tl.y && n.position.y < br.y)
      .map((n) => n.data.conv).sort((a, b) => a.updatedAt - b.updatedAt)[0];
    if (lru && !recent) {
      const x = Math.round(br.x + 80);
      setConvs((prev) => prev.map((c) => (c.id === lru.id ? { ...c, x } : c)));
      api("PATCH /api/conversations/:id", { params: { id: lru.id }, body: { x } }).catch((err: Error) => setError(err.message));
    }
    newAt();
  };

  const create = async (folderIds: string[], prompt: string, agent: AgentKind, model: string | null, permissionMode: PermissionMode, images: Image[]) => {
    const conv: Conversation = await api("POST /api/conversations", { body: { panelId: active!.id, folderIds, prompt, agent, model, permissionMode, ...(images.length && { images }), ...composerAt! } });
    talk(conv.id);
    const featureId = composerAt!.featureId;
    setComposerAt(null);
    if (featureId) tidy([...convs.filter((c) => c.id !== conv.id), { ...conv, featureId }]); // lands first in its group, and the group moves to the front
    else setConvs((prev) => (prev.some((c) => c.id === conv.id) ? prev : [...prev, conv]));
    setOpen({ id: conv.id, full: true, closing: false }); // straight into the chat, as if the user had pressed Enter there
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !open?.full && !composerAt) { e.preventDefault(); setFind((f) => f ?? ""); findInput.current?.focus(); }
      if (find !== null && e.key === "Escape" && !open) setFind(null);
      if (mod(e) && e.key.toLowerCase() === "n") { e.preventDefault(); newAt(); }
      if (recent && !open && !composerAt && e.key === "Escape") toggleRecent();
      if (lassoing && e.key === "Escape") { setLassoing(false); setPicked(null); }
      if (open && mod(e) && e.key.toLowerCase() === "w") { e.preventDefault(); close(open.id); }
      const el = e.target as Element, plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat;
      const typing = el.matches("input, textarea, select, [contenteditable]");
      const node = (id: string) => wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
      const reader = () => wrap.current?.querySelector<HTMLElement>(".expanded .chat-scroll");
      if (open && !open.closing && e.key === "Escape" && !composerAt) {
        e.preventDefault();
        if (typing && el.closest(".chat")) (open.full ? reader() : node(open.id))?.focus({ preventScroll: true }); // out of the text first; the next Esc leaves the chat
        else leave();
      }
      if (open?.full && !open.closing && plain && e.key === "Enter" && !e.defaultPrevented && !composerAt && (el === document.body || el === reader())) {
        e.preventDefault();
        wrap.current?.querySelector<HTMLElement>(".expanded .composer textarea")?.focus();
      }
      if (plain && e.key.toLowerCase() === "f" && !typing && !e.defaultPrevented && !composerAt && !importing && !open?.closing) { // F: full screen and back, as in Focus
        const over = open?.id ?? (el.closest<HTMLElement>(".react-flow__node") ?? (el === document.body ? wrap.current?.querySelector<HTMLElement>(".react-flow__node:hover") : null))?.dataset.id;
        if (open?.full) { e.preventDefault(); leave(); }
        else if (over) { e.preventDefault(); setOpen({ id: over, full: true, closing: false, reading: true }); }
      }
      if (e.key === "Escape" && !open && !composerAt && find === null && !recent && !lassoing && !picked && !suggest && !drawer && !importing) {
        const inGroup = convs.find((c) => c.id === el.closest<HTMLElement>(".card-grouped")?.dataset.id)?.featureId;
        if (sub) setSub(null); // back to the whole panel
        else if (inGroup) wrap.current?.querySelector<HTMLElement>(`.feature-box[data-id="${inGroup}"]`)?.focus({ preventScroll: true }); // from a card out to its group
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // `#/canvas/<convId>` (History's "Bring back") expands that card once it is on the canvas
  const [target, setTarget] = useState(() => location.hash.split("/")[2]);
  useEffect(() => {
    const onHash = () => setTarget(location.hash.split("/")[2]);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (target === NEW) { history.replaceState(null, "", "#/canvas"); setTarget(undefined); newAt(); return; } // `#/canvas/new`: Tasks' "Work on this"
    if (!target || !fitted || !convs.some((c) => c.id === target)) return;
    history.replaceState(null, "", "#/canvas");
    setTarget(undefined);
    openChat(target);
  }, [target, convs, fitted]);

  const openConv = open && convs.find((c) => c.id === open.id);
  const nothingYet = loaded && visible.length === 0;
  const groups = features.filter((f) => convs.some((c) => c.featureId === f.id)); // a group with open conversations can be a subpanel

  return (
    <div className="canvas" ref={wrap} data-tween={recent || tween || undefined} onFocus={(e) => follow(e.target)}
      onDoubleClick={(e) => (e.target as Element).classList.contains("react-flow__pane") && newAt(e.clientX, e.clientY)}>
      <ReactFlow<CardNode>
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => openChat(node.id)}
        onMoveStart={(e) => { if (e) moved.current = true; }}
        onMove={(_, v) => wrap.current?.style.setProperty("--zoom", v.zoom.toFixed(2))} // the focus ring keeps its width on screen however far out
        onPaneClick={(e) => { if (inCard) return collapse(); const id = nearLatest(e.clientX, e.clientY); if (id) openChat(id); }}
        nodeDragThreshold={6} // a shaky click is still a click, not a 2px drag
        onNodeDragStop={onDragStop}
        zoomOnDoubleClick={false}
        panOnScroll={recent}
        zoomOnScroll={!recent}
        minZoom={0.25}
        maxZoom={1.5}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.25} />
        <Controls showInteractive={false} position="bottom-right" orientation="horizontal" />
        {!recent && <ForkLines nodes={nodes} />}
        <FeatureBoxes boxes={boxes} onUngroup={ungroup} onMove={moveGroup} onDrop={dropGroup} onNew={(f) => setComposerAt({ x: 0, y: 0, featureId: f.id })}
          onEnter={sub ? undefined : (f) => setSub(f.id)} />
      </ReactFlow>

      {lassoing && !picked && <Lasso onDone={onLoop} />}
      {picked && <FeaturePrompt count={picked.ids.length} features={features} at={picked.at} onNew={groupNew} onJoin={group} onCancel={() => setPicked(null)} />}

      {suggest && (
        <SuggestPanel {...suggest} titles={new Map(convs.map((c) => [c.id, c.title]))} onAgent={(agent) => setSuggest({ ...suggest, agent })} onCount={(count) => setSuggest({ ...suggest, count })}
          groups={groups.map((f) => ({ id: f.id, name: f.name, count: convs.filter((c) => c.featureId === f.id).length }))} keep={suggest.keep} onKeep={(keep) => setSuggest({ ...suggest, keep, proposals: null })}
          toSort={convs.filter((c) => !c.featureId || !suggest.keep.includes(c.featureId)).length}
          onRun={runSuggest} onApply={applySuggest} onClose={() => setSuggest(null)} />
      )}

      <header className="page-head canvas-head">
        <h1>Canvas</h1>
        <button className="head-btn" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
          <FolderGit2 size={16} aria-hidden />
          {folders.length ? `${folders.length} folder${folders.length === 1 ? "" : "s"}` : "Connect folders"}
          {folders.length > 0 && <span className="bar-names">{folders.slice(0, 3).map((f) => f.name).join(" · ")}{folders.length > 3 ? " …" : ""}</span>}
        </button>
        <div className="page-head-fill" />
        {find !== null && (
          <label className="search canvas-find">
            <Search size={16} aria-hidden />
            <input ref={findInput} autoFocus value={find} onChange={(e) => setFind(e.target.value)} spellCheck={false}
              placeholder="Find on this canvas…" aria-label="Find on this canvas"
              onKeyDown={(e) => { if (e.key === "Enter" && matches?.size) void flow.fitView({ nodes: [...matches].map((id) => ({ id })), padding: "15%", maxZoom: 1, duration: MOVE_MS }); }} />
            {matches && <span className="canvas-find-n">{matches.size}</span>}
          </label>
        )}
        <Menu label="Show" title="Choose how many conversations show. The rest stay open."
          button={<><Eye size={16} aria-hidden /> {showLabel(show)}{hidden > 0 && <span className="show-hidden">{hidden} hidden</span>} <ChevronDown size={14} aria-hidden /></>}>
          {KINDS.map((k) => (
            <div key={k} className="show-row">
              <button role="menuitemradio" aria-checked={show.kind === k} onClick={() => setShow({ ...show, kind: k })}>{SHOW_ROWS[k][0]}</button>
              {k !== "all" && (
                <label className="show-n" onClick={(e) => e.stopPropagation()}>{/* typing a number keeps the list open */}
                  <input type="number" min={1} max={SHOW_MAX} value={show[k]} aria-label={`${SHOW_ROWS[k][0]} how many ${SHOW_ROWS[k][1]}`}
                    onChange={(e) => setShow({ ...show, kind: k, [k]: Math.min(SHOW_MAX, Math.max(1, Math.round(+e.target.value) || 1)) })} />
                  {SHOW_ROWS[k][1]}
                </label>
              )}
            </div>
          ))}
        </Menu>
        {groups.length > 0 && (
          <Menu label="Groups" className="groups-btn" pressed={!!sub} title="Open one group on its own; new conversations join it. Esc goes back to all groups"
            button={<><Layers size={16} aria-hidden /> <span className="groups-name">{groups.find((f) => f.id === sub)?.name ?? "All groups"}</span> <ChevronDown size={14} aria-hidden /></>}>
            <button role="menuitemradio" aria-checked={!sub} onClick={() => setSub(null)}>All groups<span className="dim">{convs.length}</span></button>
            {groups.map((f) => (
              <button key={f.id} role="menuitemradio" aria-checked={sub === f.id} onClick={() => setSub(f.id)}>
                {f.name}<span className="dim">{convs.filter((c) => c.featureId === f.id).length}</span>
              </button>
            ))}
          </Menu>
        )}
        <Menu label="Arrange" title="Order the cards, or sort them into groups" pressed={recent || lassoing || !!suggest} disabled={!visible.length}
          button={<><ArrowDownWideNarrow size={16} aria-hidden /> <span className="head-fold">{recent ? "Newest first" : lassoing ? "Draw a loop…" : "Arrange"}</span> <ChevronDown size={14} aria-hidden /></>}>
          <button role="menuitemcheckbox" aria-checked={recent} title="Choose it again to put the cards back" onClick={toggleRecent}><Clock size={16} aria-hidden /> Newest first</button>
          <button role="menuitemcheckbox" aria-checked={lassoing} disabled={recent || !!sub} title="Draw a loop round conversations to group them" onClick={() => { setLassoing(!lassoing); setPicked(null); }}><Group size={16} aria-hidden /> Group by drawing a loop</button>
          <button role="menuitemcheckbox" aria-checked={!!suggest} disabled={recent || !!sub} title="An agent sorts the conversations into groups; nothing moves until you approve"
            onClick={() => setSuggest(suggest ? null : { agent: getSettings().defaultAgent, count: 5, keep: [], busy: false, proposals: null })}><Sparkles size={16} aria-hidden /> Suggest groups</button>
        </Menu>
        <button className="head-btn" disabled={recent || !visible.length}
          title={untidy ? "Undo tidy" : "Line up groups and conversations, newest first"}
          onClick={() => (untidy ? place(convs.map((c) => ({ ...c, ...untidy.get(c.id) }))) : tidyNow())}>
          {untidy ? <Undo2 size={16} aria-hidden /> : <LayoutGrid size={16} aria-hidden />} <span className="head-fold">{untidy ? "Undo" : "Tidy"}</span>
        </button>
        <span className="head-sep" aria-hidden />
        <button className="head-btn head-icon" title="Import past conversations from your agents; each continues where it left off" aria-label="Import past conversations" disabled={!active} onClick={() => setImporting(true)}>
          <Download size={16} aria-hidden />
        </button>
        <button className="head-btn head-icon" title="New conversation in view; the least recently used card moves out of the window" aria-label="New conversation in view" onClick={plus}>
          <SquarePlus size={16} aria-hidden />
        </button>
        <button className={nothingYet ? "btn-ghost" : "btn-primary"} onClick={() => newAt()} aria-keyshortcuts="Meta+N">{/* on an empty canvas the page itself holds the one filled button */}
          <Plus size={16} aria-hidden /> New conversation <kbd>{keys("⌘N")}</kbd>
        </button>
      </header>
      {!composerAt && !open && (folders.length > 0 || !nothingYet) && (
        <div className="canvas-voice" data-known={(voiceUsed && !heard) || undefined}>
          <MicButton to={NEW} agent={getSettings().defaultAgent} onError={setError} onText={(said) => { localStorage.setItem(VOICE_KEY, "1"); setVoiceUsed(true); setSpoken(said); newAt(); }} />
          <span className="pop canvas-voice-hint" role="status">{heard || "Hold and speak to start a conversation"}</span>
        </div>
      )}

      {nothingYet && (
        <div className="canvas-empty">
          {folders.length ? (
            <EmptyState icon={LayoutGrid} title="Start a conversation"
              text={`Each conversation lands here as a card. Double-click anywhere on the canvas, or press ${keys("⌘N")}.`}
              action="New conversation" onAction={() => newAt()} more={{ label: "or import your past conversations", onClick: () => setImporting(true) }} />
          ) : (
            <EmptyState icon={FolderGit2} title={`Connect folders to ${active?.name ?? "this panel"}`}
              text="A panel is one project. Agents work in the folders you connect here."
              action="Connect folders" onAction={() => setDrawer(true)} />
          )}
        </div>
      )}

      {drawer && <FolderDrawer onClose={() => setDrawer(false)} />}
      {importing && active && <ImportSessions panelId={active.id} folders={folders} onClose={() => setImporting(false)} />}

      {(error || loadError) && (
        <div className="pop canvas-error" role="alert">
          {error || loadError}<button className="link-btn" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {open?.full && openConv && (
        <Expanded key={open.id} closing={!!open.closing} onClosed={() => setOpen((o) => (o?.closing === "away" ? null : o && { ...o, full: false, closing: false }))}>
          <ChatView key={openConv.id} conv={openConv} folders={folders} reading={open.reading} onCollapse={collapse} onClose={() => close(openConv.id)} />
        </Expanded>
      )}

      {composerAt && (
        <Expanded closing={false} onClosed={() => undefined} fill>
          <NewConversation initialPrompt={spoken} folders={folders} onCreate={create} onCancel={() => setComposerAt(null)}
            onConnectFolders={() => { setComposerAt(null); setDrawer(true); }}>
            {panels.length > 1 && (
              <Choice legend="Panel" items={panels} chosen={active?.id}
                // the canvas remounts on the other panel and reopens this composer from the draft; groups belong to their panel
                onChoose={(id) => { lastComposerAt = { x: composerAt.x, y: composerAt.y }; select(id); }} />
            )}
            {features.length > 0 && (
              <Choice legend="Group" items={[{ id: "", name: "None" }, ...features]} chosen={composerAt.featureId ?? ""}
                onChoose={(id) => setComposerAt({ x: composerAt.x, y: composerAt.y, ...(id && { featureId: id }) })} />
            )}
          </NewConversation>
        </Expanded>
      )}
    </div>
  );
}

export default function CanvasPage() {
  const [{ channels }] = useSettings();
  return channels ? <Channels /> : <ReactFlowProvider><Canvas /></ReactFlowProvider>;
}
