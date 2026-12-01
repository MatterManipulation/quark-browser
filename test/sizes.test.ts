// A tab's page laid out at a size of its own: the person's pick and an
// agent's ask, the page drawn smaller to fit its place, kept through a new
// guest, its pictures taken as it is drawn, and asked about as a change.
import { expect, it } from "@effect/vitest";
import { WebFailed } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { SIZES } from "../src/sizes.js";
import { type BrowserRig, browserRig } from "./browser-rig.js";
import { agent, through } from "./rig.js";
import { calls, handleIn, open } from "./tools-rig.js";

const own = agent("own");

it.effect(
  "a size the person picks after an agent acted in another tab is in what windows draw: its pill, its menu's tick",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const theirs = yield* open(r, own);
      yield* through(
        r.calling(
          own,
          r.tools.act({ tab: theirs.tab, action: "click", ref: "e1", element: "Sign in" }),
        ),
      );
      const id = yield* r.tab();
      yield* r.pages.resize(yield* handleIn(r, id), SIZES.phone);
      const drawn = yield* r.view((view) =>
        view.tabs.some((tab) => tab.id === id && tab.size !== undefined),
      );
      expect(drawn?.tabs.find((tab) => tab.id === id)?.size).toEqual(SIZES.phone);
    }),
);

it.effect(
  "the person lays a page out at a size, drawn to fit its place, kept through a new guest, then back at the window's",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const handle = yield* handleIn(r, id);
      const sent = (method: string) => r.core.sent.filter((each) => each.method === method);
      const laidOut = () => sent("Emulation.setDeviceMetricsOverride").at(-1)?.params;
      yield* r.pages.resize(handle, SIZES.phone);
      expect(laidOut()).toEqual({
        width: 390,
        height: 844,
        deviceScaleFactor: 0,
        mobile: true,
        scale: 1,
      });
      expect(sent("Emulation.setTouchEmulationEnabled").at(-1)?.params).toEqual({
        enabled: true,
        maxTouchPoints: 5,
      });
      expect((yield* r.browser.tab(id)).size).toEqual(SIZES.phone);
      // The window showing it has room for half of it.
      yield* r.pages.fit(handle, 0.5);
      expect(laidOut()).toMatchObject({ width: 390, scale: 0.5 });
      // A new guest is laid out the same before anything reaches it.
      const before = sent("Emulation.setDeviceMetricsOverride").length;
      const was = r.core.page(handle).state.document;
      r.core.moved(handle);
      const drawn = r.core.page(handle).state.document;
      // Its guest drawn anew, then the page it went back to, loaded.
      yield* r.until(id, (tab) => {
        const page = tab.page.state === "open" ? tab.page.now : undefined;
        return (
          !!page?.document && page.document !== was && page.document !== drawn && !page.loading
        );
      });
      expect(sent("Emulation.setDeviceMetricsOverride").length).toBe(before + 1);
      expect(laidOut()).toMatchObject({ width: 390, scale: 0.5 });
      // Back at the window's size.
      yield* r.pages.resize(handle, undefined);
      expect(sent("Emulation.clearDeviceMetricsOverride")).toHaveLength(1);
      expect(sent("Emulation.setTouchEmulationEnabled").at(-1)?.params).toEqual({
        enabled: false,
      });
      expect((yield* r.browser.tab(id)).size).toBeUndefined();
    }),
);

it.effect(
  "an agent lays its page out at a size by name or its own, reads it at that size, and puts it back",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { attached, calling } = calls();
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const laidOut = () =>
        r.core.sent.filter((each) => each.method === "Emulation.setDeviceMetricsOverride").at(-1)
          ?.params;
      const resize = (size: Parameters<typeof r.tools.resize>[0]["size"]) =>
        through(calling(own, r.tools.resize({ tab, size })));
      expect(yield* resize("tablet")).toMatch(/^Laid out at Tablet, 820 × 1180: /);
      expect(laidOut()).toMatchObject({ width: 820, height: 1180, mobile: true });
      expect(yield* resize({ width: 500, height: 600 })).toMatch(/^Laid out at 500 × 600: /);
      expect(laidOut()).toMatchObject({ width: 500, height: 600, mobile: false });
      // A picture of an element is taken where the page draws it, at its fit.
      yield* r.pages.fit(handle, 0.5);
      yield* calling(own, r.tools.snapshot({ tab, of: "e1", image: true }));
      expect(attached).toHaveLength(1);
      expect(r.core.captures.at(-1)?.command.rect).toEqual({ x: 5, y: 10, width: 40, height: 15 });
      expect(yield* resize("window")).toMatch(/^Laid out at its window's size: /);
      expect((yield* r.browser.tab(tab)).size).toBeUndefined();
      expect((yield* r.browser.need(tab)).log.map((line) => line.text)).toContain(
        "Laid out at Tablet, 820 × 1180",
      );
    }),
);

it.effect("a resize approved by Matter in Asks before each change adds no Browser card", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const asks = agent("asks");
    const { tab } = yield* open(r, asks);
    yield* through(r.calling(asks, r.tools.resize({ tab, size: "phone" })));
    expect(r.asked).toEqual([]);
    expect((yield* r.browser.tab(tab)).size).toEqual(SIZES.phone);
  }),
);

for (const [laidOut, size] of [
  ["a desktop's", SIZES.desktop],
  ["a phone's", SIZES.phone],
] as const)
  for (const fit of [1, 0.75, 0.5])
    it.effect(
      `an agent's press on a page laid out at ${laidOut} size, drawn at ${fit} of it, lands on the element it aimed at`,
      () =>
        Effect.gen(function* () {
          const r = yield* browserRig;
          const { tab } = yield* open(r, own);
          const handle = yield* handleIn(r, tab);
          yield* r.pages.resize(handle, size);
          yield* r.pages.fit(handle, fit);
          yield* through(r.calling(own, r.tools.snapshot({ tab })));
          yield* through(r.calling(own, r.tools.act({ tab, action: "click", ref: "e1" })));
          // The button's box is 10,20 80×30 in the page: its middle, where Emulation draws it.
          const pressed = r.core
            .inputs()
            .filter((each) => each.params.type === "mousePressed")
            .at(-1)?.params;
          expect({ x: pressed?.x, y: pressed?.y }).toEqual({ x: 50 * fit, y: 35 * fit });
        }),
    );

/** The last size Emulation was told to lay the page out at. */
const lastMetrics = (r: BrowserRig) =>
  r.core.sent.filter((each) => each.method === "Emulation.setDeviceMetricsOverride").at(-1)?.params;

it.effect(
  "an agent's size and the person's take turns on a page: what is recorded is what was applied last",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const { tab } = yield* open(r, own);
      const handle = yield* handleIn(r, tab);
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let held = false;
      r.core.knobs.instead = (sent) =>
        sent.method === "Emulation.setTouchEmulationEnabled" && !held
          ? Effect.sync(() => {
              held = true;
            }).pipe(
              Effect.andThen(Deferred.succeed(reached, undefined)),
              Effect.andThen(Deferred.await(release)),
              Effect.as({}),
            )
          : undefined;
      const phone = yield* Effect.forkChild(
        through(r.calling(own, r.tools.resize({ tab, size: "phone" }))),
      );
      yield* Deferred.await(reached);
      // The person's Desktop goes as far as it may while the agent's Phone is held.
      const desktop = yield* r.pages
        .resize(handle, SIZES.desktop)
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(phone);
      yield* Fiber.join(desktop);
      expect((yield* r.browser.tab(tab)).size).toEqual(SIZES.desktop);
      expect(lastMetrics(r)).toMatchObject({ width: 1920, height: 1080 });
    }),
);

it.effect(
  "a size the page refuses part of is undone: the earlier size is put back and stays recorded; one that can't be put back says the size is unsure",
  () =>
    Effect.gen(function* () {
      const r = yield* browserRig;
      const id = yield* r.tab();
      const handle = yield* handleIn(r, id);
      yield* r.pages.resize(handle, SIZES.phone);
      // Its touch is refused once, after its metrics went: Phone is put back.
      let touched = 0;
      r.core.knobs.instead = (sent) =>
        sent.method === "Emulation.setTouchEmulationEnabled" && ++touched === 1
          ? Effect.fail(new WebFailed({ reason: "WEB_COMMAND_FAILED", description: "No." }))
          : undefined;
      expect(Exit.isFailure(yield* Effect.exit(r.pages.resize(handle, SIZES.laptop)))).toBe(true);
      r.core.knobs.instead = () => undefined;
      expect((yield* r.browser.tab(id)).size).toEqual(SIZES.phone);
      expect(lastMetrics(r)).toMatchObject({ width: 390, height: 844, mobile: true });
      // Nothing can be put back either: the page's size is unsure, until it is picked again.
      let metrics = 0;
      r.core.knobs.instead = (sent) =>
        sent.method === "Emulation.setTouchEmulationEnabled" ||
        (sent.method === "Emulation.setDeviceMetricsOverride" && ++metrics > 1)
          ? Effect.fail(new WebFailed({ reason: "WEB_COMMAND_FAILED", description: "No." }))
          : undefined;
      expect(Exit.isFailure(yield* Effect.exit(r.pages.resize(handle, SIZES.laptop)))).toBe(true);
      r.core.knobs.instead = () => undefined;
      expect(yield* r.browser.tab(id)).toMatchObject({ sizeUnsure: true });
      expect((yield* r.browser.tab(id)).size).toBeUndefined();
      yield* r.pages.resize(handle, SIZES.tablet);
      expect(yield* r.browser.tab(id)).toMatchObject({ size: SIZES.tablet });
      expect((yield* r.browser.tab(id)).sizeUnsure).toBeUndefined();
    }),
);
