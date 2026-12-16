import { expect, test } from "bun:test";
import type { PluginInfo } from "@shared/types";
import { filterPlugins, suggestions } from "./model";

const p = (name: string, enabled = true, description = ""): PluginInfo =>
  ({ id: name, kind: "plugin", name, marketplace: "m", version: null, scope: "user", enabled, description, path: null });

test("filter matches the description too, enabled first", () => {
  const list = [p("zeta", true, "context saver"), p("alpha", false, "Context tools"), p("other")];
  expect(filterPlugins(list, "context").map((x) => x.name)).toEqual(["zeta", "alpha"]);
});

test("suggestions pair the typed name with matching marketplaces", () => {
  const markets = [{ name: "ponytail", source: "" }, { name: "official", source: "" }];
  expect(suggestions("ponytail", markets)).toEqual(["ponytail@ponytail", "ponytail@official"]);
  expect(suggestions("x@of", markets)).toEqual(["x@official"]);
  expect(suggestions("", markets)).toEqual([]);
});
