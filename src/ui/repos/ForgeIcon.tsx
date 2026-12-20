import type { ForgeKind } from "@shared/types";
import { Cloud } from "lucide-react";
import { useId } from "react";
import { FORGE_ICONS } from "./forgeIcons";

/** A code host's brand mark at `size` px. GitHub follows the text colour; AWS is drawn as a cloud in AWS orange. */
export function ForgeIcon({ forge, size = 20 }: { forge: ForgeKind; size?: number }) {
  const uid = useId().replace(/:/g, "");
  if (forge === "aws") return <Cloud size={size} color="#FF9900" strokeWidth={2} aria-hidden />;
  const icon = FORGE_ICONS[forge];
  const gid = (id: string) => `${uid}-${id}`;
  return (
    <svg width={size} height={size} viewBox={icon.viewBox} aria-hidden className="forge-icon">
      {icon.gradients && (
        <defs>
          {icon.gradients.map((g) => (
            <linearGradient key={g.id} id={gid(g.id)} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} gradientTransform={g.transform} gradientUnits="userSpaceOnUse">
              {g.stops.map((s, i) => <stop key={i} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />)}
            </linearGradient>
          ))}
        </defs>
      )}
      {icon.paths.map((p, i) => (
        <path key={i} d={p.d} fillRule={p.fillRule} fillOpacity={p.fillOpacity} stroke={p.stroke} strokeWidth={p.strokeWidth}
          fill={p.stroke ? "none" : typeof p.fill === "object" ? `url(#${gid(p.fill.gradient)})` : p.fill ?? "currentColor"} />
      ))}
    </svg>
  );
}
