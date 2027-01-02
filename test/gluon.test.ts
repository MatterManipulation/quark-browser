// A tab as Matter's gluon reads it: its title and how it is now, which
// tabs a search finds, and which held tabs Matter is told changed.
import { describe, expect, test } from "vitest";
import { describedTab } from "../src/described.js";
import { changedTabs, foundTabs } from "../src/gluon.js";
import type { TabView } from "../src/view.js";
import { CLAUDE, DEFAULT_ID } from "./identities.js";

const tab = (over: Partial<TabView> = {}): TabView => ({
  id: "babcdef01",
  profile: DEFAULT_ID,
  url: "https://shop.test/cart",
  title: "Cart",
  owner: { kind: "person" },
  driver: { kind: "free" },
  visit: 1,
  state: { state: "ready" },
  back: false,
  forward: false,
  zoom: 1,
  log: [],
  notes: [],
  ...over,
});

describe("a tab described", () => {
  test("is its page's title on one line, or its address, or New tab", () => {
    expect(describedTab(tab({ title: "Cart\n  · Shop" }))).toEqual({ title: "Cart · Shop" });
    expect(describedTab(tab({ title: "" }))).toEqual({ title: "shop.test/cart" });
    expect(describedTab(tab({ url: "about:blank", title: "" }))).toEqual({ title: "New tab" });
  });

  test("never past 200 characters, an emoji one, and never cut inside one", () => {
    const title = `${"a".repeat(198)}😀😀😀`;
    const { title: shown } = describedTab(tab({ title }));
    expect([...shown]).toHaveLength(200);
    expect(shown.endsWith("…")).toBe(true);
    // No half of the emoji is left before the ellipsis.
    expect(shown.at(-2)).toBe("😀".at(1));
    expect([...shown].at(-2)).toBe("😀");
  });

  test("says who works in it, that it is loading or didn't load; a question waiting needs the person", () => {
    expect(describedTab(tab({ driver: { kind: "agent", agent: CLAUDE } }))).toEqual({
      title: "Cart",
      status: `${CLAUDE.name} is working here`,
    });
    expect(describedTab(tab({ state: { state: "loading" } })).status).toBe("Loading");
    expect(
      describedTab(tab({ state: { state: "failed", problem: { message: "No network." } } })).status,
    ).toBe("Didn't load: No network.");
    expect(describedTab(tab({ dialog: { kind: "confirm", message: "Leave?" } }))).toEqual({
      title: "Cart",
      status: "The page asks you something",
      needsYou: true,
    });
    expect(
      describedTab(
        tab({ permission: { kind: "permission", permissions: ["camera"], site: "shop.test" } }),
      ),
    ).toEqual({ title: "Cart", status: "The page asks for permission", needsYou: true });
    expect(describedTab(tab({ state: { state: "asleep" } }))).toEqual({ title: "Cart" });
  });
});

describe("finding tabs", () => {
  const tabs = [
    tab({ id: "bshop00001", title: "Cart", url: "https://shop.test/cart" }),
    tab({ id: "bdocs00001", title: "Guide", url: "https://docs.test/start" }),
    tab({ id: "bmail00001", title: "Inbox", url: "https://mail.test/" }),
  ];

  test("with no query, every tab in the person's order, as many as asked, saying there are more", () => {
    expect(foundTabs(tabs, undefined, 2)).toEqual({
      items: [
        { id: "bshop00001", title: "Cart" },
        { id: "bdocs00001", title: "Guide" },
      ],
      more: true,
    });
  });

  test("a query finds a tab by its title or its address, in any case", () => {
    expect(foundTabs(tabs, "GUIDE", 10).items.map((each) => each.id)).toEqual(["bdocs00001"]);
    expect(foundTabs(tabs, "mail.test", 10)).toEqual({
      items: [{ id: "bmail00001", title: "Inbox" }],
      more: false,
    });
  });
});

describe("which tabs changed for whoever holds them", () => {
  test("a tab whose title or status moved, and one that closed; one that only scrolled its log, none", () => {
    const before = [
      tab({ id: "bone000001", title: "One" }),
      tab({ id: "btwo000001", title: "Two" }),
      tab({ id: "bthree0001", title: "Three" }),
      tab({ id: "bfour00001", title: "Four" }),
    ];
    const after = [
      tab({ id: "bone000001", title: "One, renamed" }),
      tab({ id: "btwo000001", title: "Two", state: { state: "loading" } }),
      tab({ id: "bfour00001", title: "Four", log: [{ at: 1, text: "Clicked" }] }),
      tab({ id: "bfive00001", title: "Five" }),
    ];
    expect(changedTabs(before, after)).toEqual([
      "bone000001",
      "btwo000001",
      "bthree0001",
      "bfive00001",
    ]);
  });
});
