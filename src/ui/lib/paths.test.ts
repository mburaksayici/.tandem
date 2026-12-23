import { expect, test } from "bun:test";
import { baseName, tildePath } from "./paths";

test("home folders shorten to ~ on every OS; names split on either separator", () => {
  expect(["/Users/me/api", "/home/me/api", "C:\\Users\\me\\api", "/srv/api"].map(tildePath)).toEqual(["~/api", "~/api", "~\\api", "/srv/api"]);
  expect(["/Users/me/api", "C:\\code\\web\\", "/"].map(baseName)).toEqual(["api", "web", "/"]);
});
