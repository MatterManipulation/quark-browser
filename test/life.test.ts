// What a page's word does to its tab (`afterPage`): the visits history
// keeps, Matter's blank start that is never the tab's address, and the
// takeover and resume an agent is told.
import { expect, test } from "vitest";
import type { PageState } from "../src/pages/model.js";
import { afterPage } from "../src/tabs/life.js";
import type { Tab } from "../src/tabs/state.js";

const PROFILE = { id: "6f1c2a4e-1b7d-4c3a-9e2f-0a1b2c3d4e5f", kind: "persistent" as const };
const AGENT = { id: "agent-one", name: "Matter's agent" };

/** A tab whose page was just made at its address, not come yet. */
const made = (more: Partial<Tab> = {}): Tab => ({
  id: "babc123",
  profile: PROFILE.id,
  owner: { kind: "person" },
  url: "https://a.test/",
  title: "",
  page: { state: "open", handle: "h1", scope: {} as never, arrived: false },
  visit: 0,
  shown: 0,
  notes: [],
  log: [],
  ...more,
});
const state = (more: Partial<PageState> = {}): PageState => ({
  handle: "h1",
  profile: PROFILE,
  url: "https://a.test/",
  title: "A",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoom: 1,
  shown: false,
  driver: { kind: "free" },
  audible: false,
  ...more,
});

test("Matter's blank start is never the tab's address, and the page the tab asked for is a visit once it commits", () => {
  const [blank, none] = afterPage(
    made(),
    state({ url: "about:blank", title: "", document: "d0" }),
    5,
  );
  expect(blank).toMatchObject({ url: "https://a.test/", page: { arrived: false } });
  expect(none).toEqual([]);
  const [arrived, follows] = afterPage(blank, state({ document: "d1" }), 6);
  expect(arrived).toMatchObject({
    url: "https://a.test/",
    committed: "https://a.test/",
    title: "A",
    document: "d1",
    page: { arrived: true },
  });
  expect(arrived.visit).toBe(blank.visit + 1);
  expect(follows).toEqual([
    { kind: "visit", url: "https://a.test/", title: "A", typed: false },
    { kind: "retitle", url: "https://a.test/", title: "A" },
  ]);
  // A new, empty tab is blank, and that is where it is.
  const [empty] = afterPage(
    made({ url: "about:blank" }),
    state({ url: "about:blank", title: "" }),
    7,
  );
  expect(empty.page).toMatchObject({ arrived: true });
});

test("each document is a visit of its own, a reload at the same address too, and a typed address counts as typed once", () => {
  const [first] = afterPage(made({ typed: "https://a.test/" }), state({ document: "d1" }), 1);
  expect(first.typed).toBeUndefined();
  const [, typed] = afterPage(made({ typed: "https://a.test/" }), state({ document: "d1" }), 1);
  expect(typed[0]).toEqual({ kind: "visit", url: "https://a.test/", title: "A", typed: true });
  // A reload: another document at the address history has; no visit is kept again.
  const [reloaded, again] = afterPage(first, state({ document: "d2" }), 2);
  expect(reloaded.visit).toBe(first.visit + 1);
  expect(again).toEqual([]);
  // The same document said again moves nothing; its title, cut to one line, is kept.
  const [same, retitled] = afterPage(reloaded, state({ document: "d2", title: " A\n  page " }), 3);
  expect(same).toMatchObject({ visit: reloaded.visit, title: "A page" });
  expect(retitled).toEqual([{ kind: "retitle", url: "https://a.test/", title: "A page" }]);
  // A window drawing it marks it shown.
  expect(afterPage(same, state({ document: "d2", title: "A page", shown: true }), 9)[0].shown).toBe(
    9,
  );
  // A tab with no page hears nothing.
  const asleep = made({ page: { state: "asleep" } });
  expect(afterPage(asleep, state({ document: "d3" }), 4)).toEqual([asleep, []]);
});

test("the person taking an agent's tab is told to the agent, how they took it, and logged; Resume is told too", () => {
  const driving = afterPage(
    made(),
    state({ document: "d1", driver: { kind: "agent", agent: AGENT } }),
    1,
  )[0];
  const taken = (by: Extract<PageState["driver"], { kind: "person" }>["by"]) =>
    afterPage(driving, state({ document: "d1", driver: { kind: "person", from: AGENT, by } }), 2);
  const [took, follows] = taken({ kind: "page", input: "keyDown", from: "cover" });
  expect(took.log.map((line) => line.text)).toEqual(["You took over"]);
  expect(follows).toEqual([
    { kind: "took", by: "page: keyDown: cover" },
    {
      kind: "tell",
      agent: AGENT.id,
      text: `The person took over the tab "A" at a.test by typing in it. Don't act there until you're told they pressed Resume; carry on elsewhere meanwhile.`,
    },
  ]);
  const told = (by: Parameters<typeof taken>[0]) =>
    taken(by)[1]
      .flatMap((each) => (each.kind === "tell" ? [each.text] : []))[0]
      ?.match(/took over the tab .*? (by [a-z ]+|with [A-Za-z ]+|when [a-z ]+)\./)?.[1];
  expect(told({ kind: "page", input: "mouseDown", from: "page" })).toBe("by clicking in it");
  expect(told({ kind: "page", input: "touchStart" })).toBe("by touching it");
  expect(told({ kind: "page" })).toBe("by clicking or typing in it");
  expect(told({ kind: "button" })).toBe("with Take over");
  expect(told({ kind: "press", what: "reload the page" })).toBe(
    "when they chose to reload the page",
  );
  const [resumed, after] = afterPage(
    took,
    state({ document: "d1", driver: { kind: "agent", agent: AGENT } }),
    3,
  );
  expect(resumed.log.map((line) => line.text)).toEqual([
    "You took over",
    "Matter's agent continues",
  ]);
  expect(after).toEqual([
    {
      kind: "tell",
      agent: AGENT.id,
      text: `The person pressed Resume in the tab "A" at a.test: you may act there again. Take a fresh snapshot first.`,
    },
  ]);
  // The person taking a page nobody drove tells nobody.
  expect(afterPage(made(), state({ driver: { kind: "person" } }), 1)[1]).not.toContainEqual(
    expect.objectContaining({ kind: "tell" }),
  );
});
