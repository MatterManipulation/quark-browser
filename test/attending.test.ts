// A page thinks it is seen and has focus only while an agent is at work in it:
// the person's tabs, and an agent's once its work is over, rest behind another
// as in Chrome.
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Call } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { agent, PERSON, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

const EMULATION = "Emulation.setFocusEmulationEnabled";

/** What the page was told, in order: that it is seen (`true`), or no longer. */
const told = (r: BrowserRig, handle: string) =>
  r.core.sent
    .filter((each) => each.handle === handle && each.method === EMULATION)
    .map((each) => each.params.enabled);

it.effect("the person's tab is never told it is seen, whatever they do in it", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const handle = yield* handleIn(r, yield* r.tab());
    yield* r.pages.go(handle, { kind: "reload" }, PERSON);
    yield* TestClock.adjust("1 minute");
    expect(told(r, handle)).toEqual([]);
  }),
);

it.effect(
  "an agent's page is told it is seen before it loads, and no longer 20 s after the last call",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const sent = r.core.order.indexOf(`send ${EMULATION}`);
      expect(sent).toBeGreaterThanOrEqual(0);
      expect(sent).toBeLessThan(r.core.order.indexOf("send Page.navigate"));
      // A call going on, however long, is the agent at work.
      yield* r.browser.during(tab, TestClock.adjust("40 seconds"));
      yield* TestClock.adjust("19 seconds");
      expect(told(r, handle)).not.toContain(false);
      yield* TestClock.adjust("1 second");
      yield* r.settled(tab);
      expect(told(r, handle).at(-1)).toBe(false);
      // Its next step tells the page so before anything of it goes.
      const rested = r.core.sent.length;
      yield* through(r.calling(own, r.tools.act({ tab, action: "press", key: "Enter" })));
      const since = r.core.sent.slice(rested).map((each) => each.method);
      expect(since[0]).toBe(EMULATION);
      expect(since).toContain("Input.dispatchKeyEvent");
      expect(told(r, handle).at(-1)).toBe(true);
    }),
);

for (const [ends, end] of [
  [
    "the person takes the tab over",
    (r: BrowserRig, handle: string) =>
      Effect.sync(() => r.core.personInput(handle, { kind: "mouseDown" })),
  ],
  [
    "the agent leaves",
    (r: BrowserRig) => r.agentChanged({ agent: agent("own").agent.id, gone: true }),
  ],
] as const)
  it.effect(`the page rests though ${ends}`, () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, agent("own"));
      const handle = yield* handleIn(r, tab);
      yield* end(r, handle);
      yield* TestClock.adjust("20 seconds");
      yield* r.settled(tab);
      expect(told(r, handle).at(-1)).toBe(false);
    }),
  );

it.effect(
  "a page that rested draws a frame before it is read, one that can't isn't waited on",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      yield* TestClock.adjust("20 seconds");
      yield* r.settled(tab);
      const frame = yield* Deferred.make<object>();
      r.core.knobs.instead = ({ params }) =>
        String(params.expression).includes("requestAnimationFrame")
          ? Deferred.await(frame)
          : undefined;
      const reads = () =>
        r.core.sent.filter((each) => each.method === "Accessibility.getFullAXTree");
      const before = reads().length;
      const read = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
      yield* TestClock.adjust("499 millis");
      expect(told(r, handle).at(-1)).toBe(true);
      expect(reads()).toHaveLength(before);
      yield* TestClock.adjust("1 milli");
      yield* Fiber.join(read);
      expect(reads().length).toBeGreaterThan(before);
    }),
);

it.effect("a guest drawn anew is told it is seen only while the agent is at work", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, agent("own"));
    const handle = yield* handleIn(r, tab);
    /** The guest is drawn anew, and its page back: what the new one was told. */
    const anew = Effect.gen(function* () {
      const before = told(r, handle).length;
      const { visit } = yield* r.browser.need(tab);
      r.core.moved(handle);
      yield* r.until(
        tab,
        (each) =>
          each.visit > visit + 1 && each.page.state === "open" && each.page.now?.loading === false,
      );
      return told(r, handle).slice(before);
    });
    expect(yield* anew).toEqual([true]);
    yield* TestClock.adjust("20 seconds");
    yield* r.settled(tab);
    expect(yield* anew).toEqual([]);
  }),
);

it.effect(
  "every call's page rests after it: a read of the person's tab, of its logs, a recording",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      r.core.knobs.recordingsAt = join(r.dataDir, "web-recordings");
      const own = agent("own");
      const persons = yield* r.tab();
      const { tab: agents } = yield* open(r, own);
      /** `call` tells the tab's page it is seen, and 20 s after it no longer. */
      const rests = <E>(tab: string, call: Effect.Effect<string, E, Call>) =>
        Effect.gen(function* () {
          const handle = yield* handleIn(r, tab);
          yield* TestClock.adjust("20 seconds");
          yield* through(r.calling(own, call));
          expect(told(r, handle).at(-1)).toBe(true);
          yield* TestClock.adjust("20 seconds");
          yield* r.settled(tab);
          expect(told(r, handle).at(-1)).toBe(false);
        });
      yield* rests(persons, r.tools.snapshot({ tab: persons }));
      yield* rests(persons, r.tools.logs({ tab: persons, kind: "console" }));
      yield* rests(agents, r.tools.record({ tab: agents, action: "start" }));
    }),
);

it.effect("a tab an agent's page opened is seen as it loads, then rests with no call there", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, agent("own"));
    const opener = yield* handleIn(r, tab);
    r.core.emit({ type: "popup", handle: opener, url: "https://a.test/more", background: false });
    const all = yield* r.view(({ tabs }) => tabs.length === 2);
    const opened = all?.tabs.find((each) => each.id !== tab)?.id ?? "";
    yield* r.until(opened, (each) => each.page.state === "open" && each.page.arrived);
    const handle = yield* handleIn(r, opened);
    expect(told(r, handle)).toEqual([true]);
    yield* TestClock.adjust("20 seconds");
    yield* r.settled(opened);
    expect(told(r, handle)).toEqual([true, false]);
  }),
);
