import type { LucideIcon } from "lucide-react";

/** Teaching empty state: what this place is for, in one sentence, plus the one action that fills it. */
export function EmptyState(props: { icon: LucideIcon; title: string; text: string; action: string; onAction?: () => void; more?: { label: string; onClick: () => void } }) {
  const Icon = props.icon;
  return (
    <div className="empty">
      <Icon size={28} className="empty-icon" aria-hidden />
      <h1>{props.title}</h1>
      <p>{props.text}</p>
      <button className="btn-primary" onClick={props.onAction}>{props.action}</button>
      {props.more && <button className="link-btn" onClick={props.more.onClick}>{props.more.label}</button>}
    </div>
  );
}
