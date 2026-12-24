import { memo } from "react";
import { Streamdown } from "streamdown";

const CONTROLS = { code: { copy: true, download: false }, table: false, mermaid: false };

// memo: a streamed token re-renders the chat; finished messages must not re-parse their markdown
export const Prose = memo(({ text, live }: { text: string; live?: boolean }) => (
  <div className="prose"><Streamdown mode={live ? "streaming" : "static"} isAnimating={live} controls={CONTROLS} tableMaxHeight={0}>{text}</Streamdown></div>
));
