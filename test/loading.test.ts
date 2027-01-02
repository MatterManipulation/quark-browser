// A page that goes on loading: when agents read and act on it, and what they are told.
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { browserRig } from "./browser-rig.js";
import { agent, click, PERSON, PROFILE, type Rig, rig, through } from "./rig.js";

const own = agent("own");
const STILL = "The page is still loading: more may come.";

/** What `work` answered, and how long it took on the test's clock. */
const timed = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  through(
    Effect.gen(function* () {
      const from = yield* Clock.currentTimeMillis;
      const answer = yield* work;
      return { answer, ms: (yield* Clock.currentTimeMillis) - from };
    }),
  );

const going = (r: Rig, handle: string, url: string) =>
  r.calling(own, r.pages.navigate(handle, { kind: "url", url }, own));

it.effect("a page with a picture that never answers is read 3 s after it is parsed, once", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const opened = yield* timed(r.calling(own, r.tools.open({ url: "https://a.test/picture" })));
    expect(opened.ms).toBeGreaterThanOrEqual(3_000);
    expect(opened.ms).toBeLessThan(3_500);
    // Its title is read by then, and the answer says more may come.
    expect(opened.answer).toMatch(/^Opened tab \w+: a\.test · https:\/\/a\.test\/picture/);
    expect(opened.answer).toContain(STILL);
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    const again = yield* timed(r.calling(own, r.tools.snapshot({ tab })));
    expect(again.ms).toBeLessThan(500);
    expect(again.answer).toContain(STILL);
    // The person's window goes on showing it loading.
    expect(yield* r.browser.tab(tab)).toMatchObject({ state: { state: "loading" }, usable: true });
  }),
);

/** Has the page answer whether its content was quiet as `quiet` says, by the
 * milliseconds since now. */
const content = (r: Pick<Rig, "core">, quiet: (ms: number) => boolean) =>
  Effect.gen(function* () {
    const from = yield* Clock.currentTimeMillis;
    r.core.knobs.instead = ({ params }) =>
      String(params.expression).includes("browser.content")
        ? Clock.currentTimeMillis.pipe(
            Effect.map((now) => ({ result: { value: quiet(now - from) } })),
          )
        : undefined;
  });

it.effect("a page still filling in is read once its content has stayed for half a second", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    yield* content(r, (ms) => ms > 6_000);
    const { answer, ms } = yield* timed(
      r.calling(own, r.tools.open({ url: "https://a.test/picture" })),
    );
    expect(ms).toBeGreaterThanOrEqual(6_000);
    expect(ms).toBeLessThan(7_000);
    expect(answer).toContain(STILL);
  }),
);

it.effect("a page whose content never stays is read 15 s after it came, and waited for once", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    yield* content(r, () => false);
    const opened = yield* timed(r.calling(own, r.tools.open({ url: "https://a.test/picture" })));
    expect(opened.ms).toBeGreaterThanOrEqual(15_000);
    expect(opened.ms).toBeLessThan(15_500);
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    expect((yield* timed(r.calling(own, r.tools.snapshot({ tab })))).ms).toBeLessThan(500);
  }),
);

/** The page's DevTools say a request goes out, its answer begins, all of it is in. */
const asking = (r: Pick<Rig, "core">, handle: string, requestId: string, type: string) => {
  const url = "https://b.test/part";
  const says = (method: string, params = {}) =>
    r.core.emit({ type: "cdp", handle, method, params: { requestId, type, ...params } });
  return {
    sent: () =>
      type === "WebSocket"
        ? says("Network.webSocketCreated", { url })
        : says("Network.requestWillBeSent", { request: { method: "GET", url } }),
    answered: () => says("Network.responseReceived", { response: { status: 200, url } }),
    done: () => says(type === "WebSocket" ? "Network.webSocketClosed" : "Network.loadingFinished"),
  };
};

/** How often the page was asked whether its content was quiet. */
const watched = (r: Pick<Rig, "core">) =>
  r.core.sent.filter(({ params }) => String(params.expression).includes("browser.content")).length;

it.effect("a page still getting what it needs is waited for, and asked nothing meanwhile", () =>
  Effect.gen(function* () {
    // An app's script, its styles, a frame, data and its slow body, a socket.
    const needs = ["Script", "Stylesheet", "Document", "Fetch", "XHR", "EventSource", "WebSocket"];
    for (const type of needs)
      for (const comes of [true, false]) {
        const r = yield* rig;
        const handle = yield* r.opened(own);
        const reading = yield* Effect.forkChild(timed(going(r, handle, "https://b.test/picture")));
        yield* r.until(handle, (state) => state.url === "https://b.test/picture");
        const part = asking(r, handle, "part", type);
        part.sent();
        if (type !== "WebSocket") part.answered();
        yield* TestClock.adjust("4500 millis");
        expect({ type, watched: watched(r) }).toEqual({ type, watched: 0 });
        expect((yield* r.state(handle)).usable).toBeUndefined();
        if (comes) part.done();
        const { ms } = yield* Fiber.join(reading);
        // What it brought is given its half second; what never comes, 15 s.
        expect(ms).toBeGreaterThanOrEqual(comes ? 5_000 : 15_000);
        expect(ms).toBeLessThan(comes ? 6_100 : 15_500);
      }
  }),
);

it.effect("a page that loads on with nothing it waits for is waited for, and asked nothing", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const reading = yield* Effect.forkChild(timed(going(r, handle, "https://b.test/picture")));
    yield* r.until(handle, (state) => state.url === "https://b.test/picture");
    // Its picture came: a frame still writes its rows, say.
    asking(r, handle, "picture", "Image").done();
    const { ms } = yield* Fiber.join(reading);
    expect(ms).toBeGreaterThanOrEqual(15_000);
    expect(watched(r)).toBe(0);
  }),
);

it.effect("data that came between two looks at the page is given its half second", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const reading = yield* Effect.forkChild(timed(going(r, handle, "https://b.test/picture")));
    yield* r.until(handle, (state) => state.url === "https://b.test/picture");
    yield* TestClock.adjust("2600 millis");
    const data = asking(r, handle, "data", "Fetch");
    data.sent();
    data.answered();
    data.done();
    const { ms } = yield* Fiber.join(reading);
    expect(ms).toBeGreaterThanOrEqual(3_400);
    expect(ms).toBeLessThan(4_000);
  }),
);

it.effect("a link that brings no page leaves one still coming to go on loading", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/slow" });
    yield* r.until(handle, (state) => state.url === "https://a.test/slow");
    yield* r.pages.go(handle, { kind: "url", url: "https://a.test/nothing" }, PERSON);
    yield* r.heard(handle);
    expect(yield* r.state(handle)).toMatchObject({ url: "https://a.test/slow", loading: true });
    r.core.emit({ type: "cdp", handle, method: "Page.loadEventFired", params: {} });
    yield* r.until(handle, (state) => !state.loading);
  }),
);

it.effect("an agent waits no longer for a page its dialog holds, and is told of it", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const alerts = (handle: string) =>
      r.core.emit({
        type: "cdp",
        handle,
        method: "Page.javascriptDialogOpening",
        params: { type: "alert", message: "Hi", url: "https://a.test/picture" },
      });
    const opening = yield* Effect.forkChild(
      timed(r.calling(own, r.tools.open({ url: "https://a.test/picture" }))),
    );
    while (!r.core.pages.size) yield* TestClock.adjust("50 millis");
    const handle = [...r.core.pages.keys()][0] as string;
    while (!r.core.page(handle).url) yield* TestClock.adjust("50 millis");
    alerts(handle);
    const opened = yield* Fiber.join(opening);
    expect(opened.ms).toBeLessThan(1_000);
    expect(opened.answer).toContain('An alert dialog waits: "Hi"');
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    const going = yield* Effect.forkChild(
      timed(r.calling(own, r.tools.navigate({ tab, to: "https://b.test/picture" }))),
    );
    while (!r.core.page(handle).url.includes("b.test")) yield* TestClock.adjust("50 millis");
    alerts(handle);
    const went = yield* Fiber.join(going);
    expect(went.ms).toBeLessThan(1_000);
    expect(went.answer).toContain('An alert dialog waits: "Hi"');
  }),
);

it.effect("a page whose document never comes whole is read 15 s after it came", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { answer, ms } = yield* timed(
      r.calling(own, r.tools.open({ url: "https://a.test/slow" })),
    );
    expect(ms).toBeGreaterThanOrEqual(15_000);
    expect(ms).toBeLessThan(15_500);
    expect(answer).toMatch(/^Opened tab \w+: a\.test · https:\/\/a\.test\/slow/);
    expect(answer).toContain('button "Sign in"');
  }),
);

it.effect("a page that loads is answered at once, and asked nothing more later", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    yield* TestClock.adjust("1 second");
    const from = r.core.sent.length;
    const { ms } = yield* timed(going(r, handle, "https://b.test/"));
    expect(ms).toBeLessThanOrEqual(100);
    // Long past when a page still loading is read as it is.
    yield* TestClock.adjust("30 seconds");
    yield* r.heard(handle);
    // It says what it is as it comes and once it loaded, though it says it loaded twice.
    const reads = r.core.sent
      .slice(from)
      .filter(({ method }) => method === "Page.getNavigationHistory");
    expect(reads).toHaveLength(2);
  }),
);

it.effect("a connection dropped midway ends the load, its title read", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const { answer, ms } = yield* timed(going(r, handle, "https://b.test/dropped"));
    expect(answer).toMatchObject({ outcome: "page", title: "b.test" });
    expect(ms).toBeLessThanOrEqual(100);
    expect((yield* r.state(handle)).loading).toBe(false);
  }),
);

it.effect("a navigation that brings no page leaves the one shown, loaded", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    yield* r.pages.go(handle, { kind: "url", url: "https://a.test/nothing" }, PERSON);
    yield* r.heard(handle);
    expect(yield* r.state(handle)).toMatchObject({ url: "https://a.test/", loading: false });
  }),
);

it.effect("a page says nothing more of itself while the next is on its way", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    // One that loaded, one that goes on loading, and one agents read as it is by then.
    for (const [url, after] of [
      ["https://b.test/", 1_000],
      ["https://b.test/picture", 1_000],
      ["https://b.test/picture", 4_000],
    ] as const) {
      const handle = yield* r.pages.create({ profile: PROFILE, url });
      yield* r.until(handle, (state) => state.url === url);
      yield* TestClock.adjust(after);
      expect((yield* r.state(handle)).usable).toBe(after === 4_000 ? true : undefined);
      yield* r.pages.go(handle, { kind: "url", url: "https://a.test/never" }, PERSON);
      yield* r.heard(handle);
      const from = r.core.sent.length;
      yield* TestClock.adjust("20 seconds");
      yield* r.heard(handle);
      expect(r.core.sent.slice(from)).toEqual([]);
      const { loading, usable } = yield* r.state(handle);
      expect({ loading, usable }).toEqual({ loading: true, usable: undefined });
    }
  }),
);

it.effect("a load that ends as it was to be read as it is reads the page once", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/picture" });
    yield* r.until(handle, (state) => state.url !== "");
    yield* TestClock.adjust("2900 millis");
    const reads: string[] = [];
    r.core.knobs.instead = ({ method }) => {
      if (method !== "Page.getNavigationHistory") return undefined;
      reads.push(method);
      return Effect.sleep("1 second").pipe(Effect.as({ currentIndex: 0, entries: [] }));
    };
    r.core.emit({ type: "cdp", handle, method: "Page.loadEventFired", params: {} });
    yield* TestClock.adjust("5 seconds");
    yield* r.until(handle, (state) => !state.loading);
    expect(reads).toHaveLength(1);
  }),
);

it.effect("an action on a page still loading waits for none of that load", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    yield* through(going(r, handle, "https://b.test/picture"));
    const { answer, ms } = yield* timed(r.calling(own, r.pages.act(handle, click(), own)));
    expect(answer).toMatchObject({ navigated: false, settled: true });
    expect(ms).toBeLessThan(500);
  }),
);

it.effect("an action on a page still loading that leads to another waits for that one", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    yield* through(going(r, handle, "https://b.test/picture"));
    // The click sends the page on, to a server that takes a second to answer.
    r.core.knobs.instead = ({ params }) => {
      if (params.type === "mouseReleased")
        r.core.emit({ type: "navigation", handle, phase: "start", url: "https://c.test/" });
      return undefined;
    };
    const acting = yield* Effect.forkChild(
      timed(r.calling(own, r.pages.act(handle, click(), own))),
    );
    yield* r.until(handle, (state) => state.usable === undefined);
    yield* TestClock.adjust("1 second");
    r.core.wander(handle, "https://c.test/");
    const { answer, ms } = yield* Fiber.join(acting);
    expect(answer).toMatchObject({ navigated: true, url: "https://c.test/", settled: true });
    expect(ms).toBeGreaterThanOrEqual(1_000);
  }),
);
