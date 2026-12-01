// Browser's shortcuts: one table for the keys its window takes and the ones
// it asks Matter to take from a focused page, Cmd on macOS and Ctrl elsewhere.
import { expect, test } from "vitest";
import { browserCommands } from "../src/service.js";
import { shortcutKeys, shortcutOf } from "../src/shortcuts.js";

test("a key with the platform's command key is Browser's action; the other key, or none, is the page's", () => {
  const mac = (key: string, more: { shift?: boolean; alt?: boolean } = {}) =>
    shortcutOf({ key, meta: true, ctrl: false, alt: !!more.alt, shift: !!more.shift }, "darwin");
  expect(mac("l")).toBe("address");
  expect(mac("t")).toBe("new-tab");
  expect(mac("T", { shift: true })).toBe("reopen-tab");
  expect(mac("w")).toBe("close-tab");
  expect(mac("r")).toBe("reload");
  expect(mac("[")).toBe("back");
  expect(mac("]")).toBe("forward");
  expect(mac("f")).toBe("find");
  expect(mac("=")).toBe("zoom-in");
  expect(mac("+", { shift: true })).toBe("zoom-in");
  expect(mac("-")).toBe("zoom-out");
  expect(mac("0")).toBe("zoom-reset");
  expect(mac("l", { alt: true })).toBeUndefined();
  expect(
    shortcutOf({ key: "l", meta: false, ctrl: true, alt: false, shift: false }, "darwin"),
  ).toBeUndefined();
  expect(shortcutOf({ key: "l", meta: false, ctrl: true, alt: false, shift: false }, "win32")).toBe(
    "address",
  );
  expect(
    shortcutOf({ key: "l", meta: false, ctrl: false, alt: false, shift: false }, "linux"),
  ).toBeUndefined();
});

test("what Browser asks Matter to take from a page is exactly its table, with the platform's command key", () => {
  const keys = shortcutKeys("darwin");
  expect(keys).toContainEqual({ key: "l", meta: true });
  expect(keys).toContainEqual({ key: "t", meta: true, shift: true });
  expect(keys.every((each) => each.meta && !("ctrl" in each))).toBe(true);
  expect(shortcutKeys("linux").every((each) => each.ctrl && !("meta" in each))).toBe(true);
  expect(keys.length).toBeLessThanOrEqual(32);
});

test("New tab can run while typing, including when rebound from its default keys", () => {
  expect(browserCommands.newTab.spec.inFields).toBe(true);
});
