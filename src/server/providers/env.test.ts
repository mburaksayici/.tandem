import { expect, test } from "bun:test";
import { keyHint, providerEnv } from "./env";

const deepseek = { name: "DeepSeek", presetId: "deepseek", endpoints: { anthropic: "https://api.deepseek.com/anthropic", openai: "https://api.deepseek.com/v1" }, model: "deepseek-chat" };

test("a gateway gets a bearer token and one model for every Claude tier", () => {
  const env = providerEnv("claude", deepseek, "sk-1");
  expect(env).toMatchObject({ ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic", ANTHROPIC_AUTH_TOKEN: "sk-1", ANTHROPIC_API_KEY: "", ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-chat" });
});

test("Anthropic itself gets an api key and keeps its own models", () => {
  const env = providerEnv("claude", { name: "Anthropic", presetId: "anthropic", endpoints: { anthropic: "https://api.anthropic.com" }, model: null }, "sk-ant");
  expect(env).toEqual({ ANTHROPIC_BASE_URL: "https://api.anthropic.com", ANTHROPIC_API_KEY: "sk-ant", ANTHROPIC_AUTH_TOKEN: "" });
});

test("each agent reads its own wire format", () => {
  expect(providerEnv("codex", deepseek, "k").OPENAI_BASE_URL).toBe("https://api.deepseek.com/v1");
  expect(JSON.parse(providerEnv("opencode", deepseek, "k").OPENCODE_CONFIG_CONTENT!).model).toBe("tandem/deepseek-chat");
  expect(() => providerEnv("gemini", deepseek, "k")).toThrow("no gemini endpoint");
});

test("key hints never show short keys", () => {
  expect(keyHint("sk-abcdefghijkl1234")).toBe("…1234");
  expect(keyHint("short")).toBe("…");
});
