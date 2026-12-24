import { AppWindow, X } from "lucide-react";
import { useEffect, useState } from "react";
import { subscribe } from "../lib/api";
import "./apps.css";

/** Toast when a conversation started a dev server: offer to save it as an internal app. Mounted once in App. */
export function AppSuggestions() {
  const [items, setItems] = useState<{ convId: string; reason: string }[]>([]);
  useEffect(() => subscribe((e) => {
    if (e.type === "app.suggested") setItems((prev) => [...prev.filter((i) => i.convId !== e.convId), { convId: e.convId, reason: e.reason }]);
  }), []);
  const dismiss = (convId: string) => setItems((prev) => prev.filter((i) => i.convId !== convId));
  if (!items.length) return null;
  return (
    <div className="app-toasts" role="status" aria-live="polite">
      {items.map((i) => (
        <div key={i.convId} className="pop app-toast">
          <AppWindow size={20} aria-hidden className="app-toast-icon" />
          <div className="app-toast-text">
            <strong>This conversation started a dev server.</strong>
            <span>It {i.reason.split("`").map((part, n) => (n % 2 ? <code key={n}>{part}</code> : part))}. Save it as an internal app?</span>
          </div>
          <button className="btn-primary" onClick={() => { dismiss(i.convId); location.hash = `#/apps/flag/${i.convId}`; }}>Save app</button>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(i.convId)}><X size={18} aria-hidden /></button>
        </div>
      ))}
    </div>
  );
}
