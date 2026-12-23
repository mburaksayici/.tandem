// Well-known model vendors, so adding one only takes its key. Base URLs per wire format:
// anthropic = the root `/v1/messages` is joined to; openai = up to and including the version; gemini = the host.
// Checked against the vendors' docs on 2026-11-30; recheck before changing this list.
import type { AgentKind, ModelProvider, ProviderProtocol } from "@shared/types";

export interface Preset { id: string; name: string; endpoints: ModelProvider["endpoints"]; keysUrl: string }

export const PRESETS: Preset[] = [
  { id: "anthropic", name: "Anthropic", endpoints: { anthropic: "https://api.anthropic.com" }, keysUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", name: "OpenAI", endpoints: { openai: "https://api.openai.com/v1" }, keysUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", name: "Google Gemini", endpoints: { gemini: "https://generativelanguage.googleapis.com", openai: "https://generativelanguage.googleapis.com/v1beta/openai" }, keysUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", name: "OpenRouter", endpoints: { anthropic: "https://openrouter.ai/api", openai: "https://openrouter.ai/api/v1" }, keysUrl: "https://openrouter.ai/keys" },
  { id: "deepseek", name: "DeepSeek", endpoints: { anthropic: "https://api.deepseek.com/anthropic", openai: "https://api.deepseek.com/v1" }, keysUrl: "https://platform.deepseek.com/api_keys" },
  { id: "moonshot", name: "Kimi (global)", endpoints: { anthropic: "https://api.moonshot.ai/anthropic", openai: "https://api.moonshot.ai/v1" }, keysUrl: "https://platform.moonshot.ai/console/api-keys" },
  { id: "moonshot-cn", name: "Kimi (China)", endpoints: { anthropic: "https://api.moonshot.cn/anthropic", openai: "https://api.moonshot.cn/v1" }, keysUrl: "https://platform.moonshot.cn/console/api-keys" },
  { id: "zai", name: "Z.ai GLM (global)", endpoints: { anthropic: "https://api.z.ai/api/anthropic", openai: "https://api.z.ai/api/paas/v4" }, keysUrl: "https://z.ai/manage-apikey/apikey-list" },
  { id: "zhipu", name: "Zhipu GLM (China)", endpoints: { anthropic: "https://open.bigmodel.cn/api/anthropic", openai: "https://open.bigmodel.cn/api/paas/v4" }, keysUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys" },
  { id: "qwen", name: "Qwen, Model Studio (global)", endpoints: { anthropic: "https://dashscope-intl.aliyuncs.com/apps/anthropic", openai: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1" }, keysUrl: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key" },
  { id: "bailian", name: "Qwen, Bailian (China)", endpoints: { anthropic: "https://dashscope.aliyuncs.com/apps/anthropic", openai: "https://dashscope.aliyuncs.com/compatible-mode/v1" }, keysUrl: "https://bailian.console.aliyun.com/?tab=model#/api-key" },
  { id: "minimax", name: "MiniMax (global)", endpoints: { anthropic: "https://api.minimax.io/anthropic", openai: "https://api.minimax.io/v1" }, keysUrl: "https://platform.minimax.io/user-center/basic-information/interface-key" },
  { id: "minimax-cn", name: "MiniMax (China)", endpoints: { anthropic: "https://api.minimaxi.com/anthropic", openai: "https://api.minimaxi.com/v1" }, keysUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key" },
  { id: "siliconflow", name: "SiliconFlow (global)", endpoints: { openai: "https://api.siliconflow.com/v1" }, keysUrl: "https://cloud.siliconflow.com/account/ak" },
  { id: "siliconflow-cn", name: "SiliconFlow (China)", endpoints: { openai: "https://api.siliconflow.cn/v1" }, keysUrl: "https://cloud.siliconflow.cn/account/ak" },
];

/** Same as the server's: the wire format each agent speaks. */
export const PROTOCOL: Partial<Record<AgentKind, ProviderProtocol>> = { claude: "anthropic", codex: "openai", gemini: "gemini", opencode: "openai" }; // agents not listed use only their own sign-in

export const PROTOCOL_LABEL: Record<ProviderProtocol, string> = { anthropic: "Anthropic Messages", openai: "OpenAI compatible", gemini: "Gemini" };
