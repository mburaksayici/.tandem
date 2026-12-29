// Pure: how each agent is pointed at a model provider. tandem only sets the env vars the agent itself reads.
import type { AgentKind, ModelProvider, ProviderProtocol } from "@shared/types";

/** The wire format each agent speaks to its model. */
export const PROTOCOL: Partial<Record<AgentKind, ProviderProtocol>> = { claude: "anthropic", codex: "openai", gemini: "gemini", opencode: "openai" }; // agents not listed use only their own sign-in

type Bound = Pick<ModelProvider, "name" | "presetId" | "endpoints" | "model">;

/** Env vars that send `agent`'s model calls to the provider. Throws if the provider lacks the agent's wire format. */
export function providerEnv(agent: AgentKind, p: Bound, apiKey: string): Record<string, string> {
  const protocol = PROTOCOL[agent];
  if (!protocol) throw new Error("This agent can only use its own sign-in for now.");
  const url = p.endpoints[protocol];
  if (!url) throw new Error(`${p.name} has no ${{ anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini" }[protocol]} address, which this agent needs. Add one in Settings, Model providers.`);
  const m = p.model;
  switch (agent) {
    case "claude": {
      // Anthropic itself takes an x-api-key; gateways take a bearer token. Blank the other so a key in the shell can't win.
      const auth = p.presetId === "anthropic" ? { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_AUTH_TOKEN: "" } : { ANTHROPIC_AUTH_TOKEN: apiKey, ANTHROPIC_API_KEY: "" };
      // one model for every tier: a gateway has no opus/sonnet/haiku aliases
      const models = m ? { ANTHROPIC_MODEL: m, ANTHROPIC_DEFAULT_OPUS_MODEL: m, ANTHROPIC_DEFAULT_SONNET_MODEL: m, ANTHROPIC_DEFAULT_HAIKU_MODEL: m, CLAUDE_CODE_SUBAGENT_MODEL: m } : ({} as Record<string, string>);
      return { ANTHROPIC_BASE_URL: url, ...auth, ...models };
    }
    case "codex":
      return { OPENAI_BASE_URL: url, OPENAI_API_KEY: apiKey, CODEX_API_KEY: apiKey };
    case "gemini":
      return { GOOGLE_GEMINI_BASE_URL: url, GEMINI_API_KEY: apiKey, ...(m && { GEMINI_MODEL: m }) };
    case "opencode": {
      if (!m) throw new Error(`OpenCode needs a model name on ${p.name}`);
      // an inline config with one OpenAI-compatible provider, merged over the user's own opencode config
      const config = { provider: { tandem: { npm: "@ai-sdk/openai-compatible", name: p.name, options: { baseURL: url, apiKey }, models: { [m]: {} } } }, model: `tandem/${m}` };
      return { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
    }
    default:
      throw new Error("This agent can only use its own sign-in for now.");
  }
}

/** Last 4 characters, for Settings. Short keys show nothing. */
export const keyHint = (key: string) => (key.length > 12 ? `…${key.slice(-4)}` : "…");
