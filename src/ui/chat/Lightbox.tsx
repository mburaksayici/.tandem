// Images and videos from a chat, enlarged: previous / next through the reply's media, draw on an image, add it to the chat.
import { ChevronLeft, ChevronRight, Eraser, ImagePlus, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export type LightboxItem = { kind: "image" | "video"; src: string; name: string };
type Open = { items: LightboxItem[]; index: number; attach?: (files: File[]) => void };

let current: Open | null = null;
const listeners = new Set<() => void>();
const set = (next: Open | null) => { current = next; listeners.forEach((l) => l()); };
/** Show the lightbox; `attach` (the chat's composer) enables "Add to message". */
export const openLightbox = (o: Open) => set(o.items.length ? o : null);
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };

/** The image with the strokes drawn over it, at the image's own size, as a PNG file. Throws on an image another site
 *  served without CORS (the canvas is "tainted" and won't export). */
async function flatten(img: HTMLImageElement, strokes: HTMLCanvasElement | null, name: string): Promise<File> {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, c.width, c.height);
  if (strokes) g.drawImage(strokes, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (!blob) throw new Error("could not read the image");
  return new File([blob], `${name.split(/[\\/]/).at(-1)?.replace(/\.\w+$/, "") || "image"}.png`, { type: "image/png" });
}

export function LightboxHost() {
  const open = useSyncExternalStore(subscribe, () => current);
  const [index, setIndex] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState<string>();
  const img = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setIndex(open?.index ?? 0); setDrawing(false); setError(undefined); }, [open]);
  const items = open?.items ?? [];
  const item = items[index];
  const go = (d: number) => { setIndex((i) => (i + d + items.length) % items.length); setDrawing(false); setError(undefined); };

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    // capture: Esc closes this, not the canvas window under it
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); set(null); }
      else if (e.key === "ArrowLeft" && items.length > 1) { e.stopPropagation(); go(-1); }
      else if (e.key === "ArrowRight" && items.length > 1) { e.stopPropagation(); go(1); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); before?.focus(); };
  }, [open, items.length]);

  // the stroke canvas matches the shown image, in its pixels
  useEffect(() => {
    const c = canvas.current, i = img.current;
    if (!drawing || !c || !i) return;
    c.width = i.naturalWidth; c.height = i.naturalHeight;
  }, [drawing, index]);

  if (!open || !item) return null;
  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect(), g = c.getContext("2d")!;
    const at = (ev: { clientX: number; clientY: number }) => [((ev.clientX - r.left) / r.width) * c.width, ((ev.clientY - r.top) / r.height) * c.height] as const;
    c.setPointerCapture(e.pointerId);
    g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#f43f5e";
    g.lineWidth = Math.max(3, c.width / 250); g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(...at(e));
    const move = (ev: PointerEvent) => { g.lineTo(...at(ev)); g.stroke(); };
    const up = () => { c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); };
    c.addEventListener("pointermove", move); c.addEventListener("pointerup", up);
  };
  const addToChat = () => {
    if (!img.current || !open.attach) return;
    flatten(img.current, drawing ? canvas.current : null, item.name)
      .then((f) => { open.attach!([f]); set(null); })
      .catch(() => setError("This image comes from another site, so it can't be attached. Save it and drop it in instead."));
  };

  return createPortal( // on <body>: a transformed ancestor (the canvas) would trap a fixed overlay inside it
    <div className="lightbox" role="dialog" aria-modal aria-label={item.kind === "video" ? "Expanded video" : "Expanded image"} tabIndex={-1} ref={box}
      onMouseDown={(e) => e.target === e.currentTarget && set(null)}>
      <header className="lightbox-bar">
        <span className="lightbox-name" title={item.name}>{item.name || (item.kind === "video" ? "Video" : "Image")}</span>
        {items.length > 1 && <span className="lightbox-count">{index + 1} / {items.length}</span>}
        <span className="lightbox-actions">
          {item.kind === "image" && <button className="btn-ghost" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}><Pencil size={16} aria-hidden /> {drawing ? "Stop drawing" : "Draw"}</button>}
          {drawing && <button className="btn-ghost" onClick={() => { const c = canvas.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); }}><Eraser size={16} aria-hidden /> Clear</button>}
          {item.kind === "image" && open.attach && <button className="btn-ghost" onClick={addToChat}><ImagePlus size={16} aria-hidden /> Add to message</button>}
          <button className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={() => set(null)}><X size={18} aria-hidden /></button>
        </span>
      </header>
      {error && <p className="form-error lightbox-error" role="alert">{error}</p>}
      <div className="lightbox-stage" onMouseDown={(e) => e.target === e.currentTarget && set(null)}>
        {items.length > 1 && <button className="icon-btn lightbox-nav" data-side="prev" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={18} aria-hidden /></button>}
        {item.kind === "video"
          ? <video key={item.src} src={item.src} controls autoPlay className="lightbox-media" />
          : <span className="lightbox-frame">
              <img key={item.src} ref={img} src={item.src} alt={item.name} crossOrigin={/^https?:/.test(item.src) && !item.src.includes("//127.0.0.1:") ? undefined : "anonymous"} className="lightbox-media" />
              {drawing && <canvas ref={canvas} className="lightbox-ink" onPointerDown={draw} aria-label="Drawing layer" />}
            </span>}
        {items.length > 1 && <button className="icon-btn lightbox-nav" data-side="next" aria-label="Next" onClick={() => go(1)}><ChevronRight size={18} aria-hidden /></button>}
      </div>
    </div>,
    document.body,
  );
}
