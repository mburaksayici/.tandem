import { ImageOff } from "lucide-react";
import { useContext, useState } from "react";
import { serverUrl } from "../lib/api";
import { openLightbox } from "./Lightbox";
import { ChatActionsContext } from "./Prose";

/** An image of the chat (click to enlarge); one the user sent may be gone from the agent's transcript it lives in. */
function ChatImage({ src, all, name }: { src: string; all: string[]; name: string }) {
  const [gone, setGone] = useState(false);
  const actions = useContext(ChatActionsContext);
  if (gone) return <span className="msg-image-gone"><ImageOff size={16} aria-hidden /> Image no longer in Claude's history</span>;
  return (
    <button className="msg-image" title="Enlarge" onClick={() => openLightbox({ items: all.map((s) => ({ kind: "image", src: s, name })), index: all.indexOf(src), attach: actions?.attach })}>
      <img src={src} alt={name} crossOrigin="anonymous" onError={() => setGone(true)} />
    </button>
  );
}

/** Images side by side, from their server paths. */
export function ChatImages({ srcs, name }: { srcs: string[]; name: string }) {
  const urls = srcs.map(serverUrl);
  return <div className="msg-images">{urls.map((src, i) => <ChatImage key={i} src={src} all={urls} name={name} />)}</div>;
}
