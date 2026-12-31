// History in Browser's window is Browser still being open: its pages stay as
// a hidden tab's do, however long it shows, and sleep a few seconds after the
// last of Browser's windows closed. It draws no page, so an agent's call
// still opens a window that does.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { pageOf } from "../src/tabs/state.js";
import { LEFT_MS } from "../src/tabs/windows.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";
import { handleIn } from "./tools-rig.js";

const twoTabs = (r: BrowserRig) => Effect.all([r.tab("https://a.test/"), r.tab("https://b.test/")]);
const pages = (r: BrowserRig, tabs: readonly string[]) =>
  Effect.forEach(tabs, (id) => handleIn(r, id));
const asleep = (r: BrowserRig, tabs: readonly string[]) =>
  Effect.forEach(tabs, (id) => r.until(id, (tab) => tab.page.state === "asleep"));

it.effect("a look at History, an hour long, and back keeps every page as it was", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const tabs = yield* twoTabs(r);
    const before = yield* pages(r, tabs);
    // The tabs' place goes before History comes, and the other way round back.
    yield* r.browser.present("w0", false);
    // A sound that ends in between puts nothing to sleep, as with the tabs open.
    const [first = ""] = tabs;
    r.core.said(before[0] ?? "", { audible: true });
    yield* r.until(first, (tab) => pageOf(tab)?.audible === true);
    r.core.said(before[0] ?? "", { audible: false });
    yield* r.until(first, (tab) => pageOf(tab)?.audible === false);
    yield* TestClock.adjust(LEFT_MS - 1);
    yield* r.browser.present("w1", true, false);
    yield* TestClock.adjust("1 hour");
    yield* r.browser.present("w1", false, false);
    yield* TestClock.adjust(LEFT_MS - 1);
    yield* r.browser.present("w2", true);
    yield* TestClock.adjust("1 hour");
    expect(yield* pages(r, tabs)).toEqual(before);
    expect(r.core.closed).toEqual([]);
  }),
);

for (const [from, draws] of [
  ["the tabs", true],
  ["History", false],
] as const)
  it.effect(`the window closed from ${from} puts the pages to sleep a few seconds later`, () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const tabs = yield* twoTabs(r);
      const before = yield* pages(r, tabs);
      yield* r.browser.present("w0", false);
      yield* r.browser.present("w1", true, draws);
      yield* TestClock.adjust(LEFT_MS);
      yield* r.browser.present("w1", false, draws);
      yield* TestClock.adjust(LEFT_MS - 1);
      expect(yield* pages(r, tabs)).toEqual(before);
      yield* TestClock.adjust(1);
      yield* asleep(r, tabs);
    }),
  );

it.effect("the pages stay while either of two windows is open, the tabs' or History's", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const tabs = yield* twoTabs(r);
    const before = yield* pages(r, tabs);
    yield* r.browser.present("w1", true, false);
    yield* r.browser.present("w2", true, false);
    yield* r.browser.present("w0", false);
    yield* r.browser.present("w1", false, false);
    yield* TestClock.adjust("1 hour");
    expect(yield* pages(r, tabs)).toEqual(before);
    yield* r.browser.present("w2", false, false);
    yield* TestClock.adjust(LEFT_MS);
    yield* asleep(r, tabs);
  }),
);

it.effect("with only History open, an agent's tab opens a window that draws it, once", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    yield* r.browser.present("w1", true, false);
    yield* r.browser.present("w0", false);
    expect((yield* r.view((view) => view.windows === 0))?.windows).toBe(0);
    const own = agent("own");
    const said = yield* through(r.calling(own, r.tools.open({ url: "https://a.test/" })));
    const tab = /Opened tab (\S+):/.exec(said)?.[1] ?? "";
    expect(r.opened).toEqual([{ view: "browse", params: { tab } }]);
    // History drawn again meanwhile isn't the window it waits for.
    yield* r.browser.present("w2", true, false);
    yield* r.calling(own, r.browser.windowFor(tab));
    expect(r.opened).toHaveLength(1);
    yield* r.browser.present("w3", true);
    yield* through(r.calling(own, r.tools.snapshot({ tab })));
    expect(r.opened).toHaveLength(1);
  }),
);
