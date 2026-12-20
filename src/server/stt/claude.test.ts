import { expect, test } from "bun:test";
import { transcriptFrom } from "./claude";

const f = (type: string, data?: string) => JSON.stringify({ type, data });

test("joins finished utterances and keeps the interim one a closing stream left behind", () => {
  expect(transcriptFrom([f("TranscriptInterim", "hel"), f("TranscriptText", "hello there"), f("TranscriptEndpoint"), f("TranscriptText", "second one")])).toBe("hello there second one");
  expect(transcriptFrom(["not json", f("TranscriptEndpoint")])).toBe("");
});
