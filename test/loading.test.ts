// A page that goes on loading, and one whose server doesn't answer: when agents
// read and act on it, what they are told, and what the person can still do.
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { pageOf } from "../src/tabs/state.js";
import { browserRig } from "./browser-rig.js";
import { LINK } from "./core.js";
import { agent, click, codeOf, PERSON, type Rig, rig, through } from "./rig.js";
import { handleIn, open } from "./tools-rig.js";

const own = agent("own");
const SLOW = "https://slow.test/unanswered";
const ON_ITS_WAY =
  "still on its way: its server hasn't answered within 15 s. It goes on loading, and a snapshot waits for it again.";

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
    expect(opened.answer).toContain("The page is still loading: more may come.");
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    const again = yield* timed(r.calling(own, r.tools.snapshot({ tab })));
    expect(again.ms).toBeLessThan(500);
    expect(again.answer).toContain("The page is still loading: more may come.");
    // The person's window goes on showing it loading.
    expect((yield* r.browser.tab(tab)).state).toEqual({ state: "loading" });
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
    const state = yield* r.state(handle);
    expect(state).toMatchObject({ url: "https://a.test/", loading: false });
    expect(state.starting).toBeUndefined();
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

it.effect("an action that leads to another page waits for that page", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    r.core.knobs.link = SLOW;
    const handle = yield* r.opened(own);
    const acting = yield* Effect.forkChild(
      timed(r.calling(own, r.pages.act(handle, click(LINK), own))),
    );
    yield* r.until(handle, (state) => state.starting === true);
    yield* TestClock.adjust("8 seconds");
    r.core.answers(handle, "https://slow.test/");
    const { answer, ms } = yield* Fiber.join(acting);
    expect(answer).toMatchObject({ navigated: true, url: "https://slow.test/", settled: true });
    expect(answer.coming).toBeUndefined();
    expect(ms).toBeGreaterThanOrEqual(8_000);
  }),
);

it.effect("an action that leads to a server that doesn't answer says so within 15 s", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    r.core.knobs.link = SLOW;
    const { tab, text } = yield* open(r, own);
    const ref = /\[Elsewhere\]\((e\d+)\)/.exec(text)?.[1] as string;
    const { answer, ms } = yield* timed(r.calling(own, r.tools.act({ tab, action: "click", ref })));
    expect(answer).toBe(`It led to a page ${ON_ITS_WAY}`);
    expect(ms).toBeLessThan(15_500);
  }),
);

it.effect("a navigation whose server is slow goes on, and the next look gets its page", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { tab } = yield* open(r, own);
    const handle = yield* handleIn(r, tab);
    const went = yield* timed(r.calling(own, r.tools.navigate({ tab, to: SLOW })));
    expect(went.answer).toBe(`The page is ${ON_ITS_WAY}`);
    expect(went.ms).toBeLessThan(15_500);
    // Its logs are Browser's own to read: they wait for no server.
    expect((yield* timed(r.calling(own, r.tools.logs({ tab, kind: "network" })))).ms).toBe(0);
    const looking = yield* Effect.forkChild(r.calling(own, r.tools.snapshot({ tab })));
    yield* TestClock.adjust("5 seconds");
    r.core.answers(handle, "https://slow.test/");
    expect(yield* through(Fiber.join(looking))).toContain("slow.test · https://slow.test/");
  }),
);

it.effect("an open whose server never answers keeps its tab, which can go elsewhere", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const { answer, ms } = yield* timed(r.calling(own, r.tools.open({ url: SLOW })));
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    expect(answer).toBe(`Opened tab ${tab}: its page is ${ON_ITS_WAY}`);
    expect(ms).toBeLessThan(15_500);
    const look = yield* timed(codeOf(r.calling(own, r.tools.snapshot({ tab }))));
    expect(look.answer).toBe("WEB_NOT_COME");
    expect(look.ms).toBeLessThan(15_500);
    const elsewhere = r.calling(own, r.tools.navigate({ tab, to: "https://b.test/" }));
    expect(yield* through(elsewhere)).toMatch(/^Now at: b\.test/);
  }),
);

it.effect("the person leaves a new tab whose server never answers for another address", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    const id = yield* r.browser.open({ url: SLOW, profile, owner: { kind: "person" } });
    yield* r.until(id, (tab) => pageOf(tab)?.starting === true);
    yield* r.browser.go(id, "https://b.test/", PERSON);
    const tab = yield* r.until(id, (each) => pageOf(each)?.url === "https://b.test/");
    expect(tab.url).toBe("https://b.test/");
  }),
);

it.effect("the person takes a tab over while its agent's page is on its way: it still comes", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    const navigating = yield* Effect.forkChild(codeOf(going(r, handle, SLOW)));
    yield* r.until(handle, (state) => state.starting === true);
    yield* r.pages.control(handle, "take");
    expect(yield* Fiber.join(navigating)).toBe("WEB_PERSON_DRIVING");
    r.core.answers(handle, "https://slow.test/");
    yield* r.until(handle, (state) => state.url === "https://slow.test/" && !state.loading);
    expect((yield* r.state(handle)).driver).toMatchObject({ kind: "person" });
  }),
);

it.effect("a load that fails after its agent was answered still says so on the page", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.opened(own);
    r.core.knobs.instead = ({ method, params }) => {
      if (method !== "Page.navigate") return undefined;
      r.core.emit({ type: "navigation", handle, phase: "start", url: String(params.url) });
      return Effect.sleep("20 seconds").pipe(
        Effect.as({ errorText: "net::ERR_CONNECTION_TIMED_OUT" }),
      );
    };
    expect((yield* through(going(r, handle, "https://b.test/"))).outcome).toBe("coming");
    yield* TestClock.adjust("6 seconds");
    yield* r.until(handle, (state) => state.failed !== undefined);
    const { failed, loading, starting } = yield* r.state(handle);
    expect({ failed, loading, starting }).toMatchObject({
      failed: { url: "https://b.test/" },
      loading: false,
      starting: undefined,
    });
  }),
);
