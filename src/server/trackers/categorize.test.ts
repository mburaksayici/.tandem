import { expect, test } from "bun:test";
import { categoryOf } from "./categorize";

test("reads the category from a list or status name", () => {
  expect(categoryOf("Done")).toBe("done");
  expect(categoryOf("Closed")).toBe("done");
  expect(categoryOf("In Progress")).toBe("doing");
  expect(categoryOf("Code review")).toBe("doing");
  expect(categoryOf("Backlog")).toBe("todo");
  expect(categoryOf(null)).toBe("todo");
  expect(categoryOf("Undone-ish")).toBe("todo"); // whole words only
});
