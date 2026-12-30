// A page thinks it is seen and has focus once an agent has been at work in it;
// the person's other tabs rest behind another as in Chrome.
import { expect, it } from "@effect/vitest";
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

it.effect("an agent's page is told it is seen before it loads, once, its first read included", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const own = agent("own");
    const { tab } = yield* open(r, own);
    const handle = yield* handleIn(r, tab);
    const sent = r.core.order.indexOf(`send ${EMULATION}`);
    expect(sent).toBeGreaterThanOrEqual(0);
    expect(sent).toBeLessThan(r.core.order.indexOf("send Page.navigate"));
    yield* r.calling(own, r.tools.snapshot({ tab }));
    yield* TestClock.adjust("10 minutes");
    yield* through(r.calling(own, r.tools.act({ tab, action: "press", key: "Enter" })));
    expect(told(r, handle)).toEqual([true]);
    // A guest drawn anew is told again.
    const { visit } = yield* r.browser.need(tab);
    r.core.moved(handle);
    yield* r.until(
      tab,
      (each) =>
        each.visit > visit + 1 && each.page.state === "open" && each.page.now?.loading === false,
    );
    expect(told(r, handle)).toEqual([true, true]);
  }),
);

it.effect("the person's tab is told before anything of an agent's reaches it, then no more", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const own = agent("own");
    const tab = yield* r.tab();
    const handle = yield* handleIn(r, tab);
    const before = r.core.sent.length;
    yield* through(r.calling(own, r.tools.act({ tab, action: "press", key: "Enter" })));
    const since = r.core.sent.slice(before).map((each) => each.method);
    expect(since).toContain(EMULATION);
    expect(since.indexOf(EMULATION)).toBeLessThan(since.indexOf("Input.dispatchKeyEvent"));
    yield* through(r.calling(own, r.tools.snapshot({ tab })));
    expect(told(r, handle)).toEqual([true]);
  }),
);

it.effect("the person's page has a moment to draw before an agent's first read of it", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const own = agent("own");
    const tab = yield* r.tab();
    const handle = yield* handleIn(r, tab);
    const reads = () => r.core.sent.filter((each) => each.method === "Accessibility.getFullAXTree");
    const read = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
    yield* TestClock.adjust("99 millis");
    expect(told(r, handle)).toEqual([true]);
    expect(reads()).toHaveLength(0);
    yield* through(Fiber.join(read));
    expect(reads().length).toBeGreaterThan(0);
  }),
);

it.effect(
  "a page that never answers that it is seen holds up no call, and nothing is taken back",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const own = agent("own");
      const tab = yield* r.tab();
      let cancelled = false;
      r.core.knobs.instead = ({ method }) =>
        method === EMULATION
          ? Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  cancelled = true;
                }),
              ),
            )
          : undefined;
      yield* through(r.calling(own, r.tools.snapshot({ tab })));
      const stopped = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
      yield* TestClock.adjust("50 millis");
      yield* Fiber.interrupt(stopped);
      expect(cancelled).toBe(false);
    }),
);

it.effect("the person's page's dialog is answered though it holds the page", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const own = agent("own");
    const tab = yield* r.tab();
    const handle = yield* handleIn(r, tab);
    // The dialog holds the page: Chromium answers nothing of it but the dialog's own.
    r.core.knobs.instead = ({ method }) =>
      method === EMULATION || method.startsWith("Runtime.") ? Effect.never : undefined;
    r.core.emit({
      type: "cdp",
      handle,
      method: "Page.javascriptDialogOpening",
      params: { url: "https://a.test/", message: "Sure?", type: "confirm", defaultPrompt: "" },
    });
    yield* r.until(tab, (each) => each.page.state === "open" && !!each.page.now?.dialog);
    yield* through(r.calling(own, r.tools.dialog({ tab, accept: true })));
    expect(r.core.sent.some(({ method }) => method === "Page.handleJavaScriptDialog")).toBe(true);
    // Once it is gone, the next call tells the page it is seen.
    r.core.knobs.instead = () => undefined;
    r.core.emit({ type: "cdp", handle, method: "Page.javascriptDialogClosed", params: {} });
    yield* r.until(tab, (each) => each.page.state === "open" && !each.page.now?.dialog);
    yield* through(r.calling(own, r.tools.snapshot({ tab })));
    expect(told(r, handle).at(-1)).toBe(true);
  }),
);
