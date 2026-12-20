// Speech-to-text: the conversation's agent first (Claude's own); agents without one answer 501 and the UI uses the system's.
import { zStt } from "@shared/api";
import type { AgentKind } from "@shared/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { transcribeWithClaude } from "./claude";

const providers: Partial<Record<AgentKind, (pcm: Uint8Array, language: string) => Promise<string>>> = { claude: transcribeWithClaude };

export const stt: AreaRoutes = () => [
  route("POST /api/stt", async ({ body }) => {
    const provider = providers[body.agent];
    if (!provider) throw new HttpError(501, `${body.agent} has no speech recognition`);
    try { return { text: await provider(Buffer.from(body.audio, "base64"), body.language) }; }
    catch (e) { throw new HttpError(502, e instanceof Error ? e.message : String(e)); }
  }, zStt),
];
