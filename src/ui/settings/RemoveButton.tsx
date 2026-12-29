import { Trash2 } from "lucide-react";
import { useState } from "react";

/** Removing asks once more, in the button itself; looking away takes the question back. The bin icon also keeps the arrow keys off it (shell/arrows.ts). */
export function RemoveButton(props: { label: string; ask: string; title?: string; disabled?: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <button className={asking ? "btn-danger set-small-btn" : "head-btn"} title={props.title} disabled={props.disabled} onBlur={() => setAsking(false)}
      onClick={() => { setAsking(!asking); if (asking) props.onRemove(); }}>
      <Trash2 size={14} aria-hidden /> {asking ? props.ask : props.label}
    </button>
  );
}
