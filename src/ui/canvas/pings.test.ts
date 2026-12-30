import type { Conversation, Feature } from "@shared/types";
import { expect, test } from "bun:test";
import { channelName, channelsOf, dayLabel, GENERAL, nextPing, pingsOf } from "./pings";

const conv = (id: string, o: Partial<Conversation> = {}) => ({ id, panelId: "p", featureId: null, state: "idle", createdAt: 0, updatedAt: 0, ...o }) as Conversation;
const group = (id: string, name: string, panelId = "p"): Feature => ({ id, name, panelId, createdAt: 0 });

test("a panel's channels: general first, groups by name, messages oldest first, other panels left out", () => {
  const convs = [conv("late", { createdAt: 9 }), conv("early", { createdAt: 1 }), conv("w", { featureId: "web" }), conv("a", { featureId: "api" }), conv("x", { panelId: "q" })];
  const got = channelsOf("p", convs, [group("web", "Web"), group("api", "API"), group("none", "Empty"), group("far", "Far", "q")]);
  expect(got.map((c) => [c.name, c.convs.map((m) => m.id)])).toEqual([["general", ["early", "late"]], ["api", ["a"]], ["web", ["w"]]]);
});

test("a channel's name: lowercase, a dash for spaces and signs, any alphabet", () => {
  expect(["Payment Flow", "  Auth & login (v2) ", "already-fine_1", "Ödeme Akışı", "!!"].map(channelName)).toEqual(["payment-flow", "auth-login-v2", "already-fine_1", "ödeme-akışı", "group"]);
});

test("a conversation whose group has not loaded shows in general", () => {
  expect(channelsOf("p", [conv("a", { featureId: "new" })], [])).toMatchObject([{ id: GENERAL, convs: [{ id: "a" }] }]);
});

test("pings: the longest wait first, then the latest news; a read answer still waited on stays, a read finish goes", () => {
  const convs = [conv("done-old", { state: "done", updatedAt: 1 }), conv("done-new", { state: "done", updatedAt: 8 }), conv("read", { state: "done", updatedAt: 9 }),
    conv("wait-new", { state: "needs-you", updatedAt: 7 }), conv("wait-old", { state: "needs-you", updatedAt: 2 })];
  expect(pingsOf(convs, { "done-old": "done", "done-new": "done" }).map((c) => c.id)).toEqual(["wait-old", "wait-new", "done-new", "done-old"]);
});

test("next ping goes round, and starts at the first when none is open", () => {
  const pings = [conv("a"), conv("b")];
  expect([nextPing(pings, null, 1), nextPing(pings, "b", 1), nextPing(pings, "a", -1), nextPing([], "a", 1)].map((c) => c?.id)).toEqual(["a", "a", "b", undefined]);
});

test("day lines: today and yesterday by the calendar, not by 24 hours", () => {
  const now = new Date(2026, 0, 1, 0, 30).getTime();
  expect(dayLabel(new Date(2026, 0, 1, 0, 5).getTime(), now)).toBe("Today");
  expect(dayLabel(new Date(2025, 11, 31, 23, 50).getTime(), now)).toBe("Yesterday");
  expect(dayLabel(new Date(2025, 11, 30).getTime(), now)).toContain("2025");
});
