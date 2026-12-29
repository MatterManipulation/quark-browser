// A page that goes on loading, and one whose server doesn't answer: when agents
// read and act on it, what they are told, and what the person can still do.
import { expect, it } from "@effect/vitest";
import { WebFailed } from "@matter/sdk";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { pageOf } from "../src/tabs/state.js";
import { browserRig } from "./browser-rig.js";
import { LINK } from "./core.js";
import { agent, click, codeOf, PERSON, PROFILE, type Rig, rig, through } from "./rig.js";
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

/** Has the page's server at `url` stay silent until the test says how that ended. */
const silent = (r: Pick<Rig, "core">, url: string) => {
  const ended = Deferred.makeUnsafe<{ frameId: string; errorText?: string }>();
  r.core.knobs.instead = ({ handle, method, params }) => {
    if (method !== "Page.navigate" || params.url !== url) return undefined;
    r.core.emit({ type: "navigation", handle, phase: "start", url });
    return Deferred.await(ended);
  };
  return (errorText: string) => Deferred.succeed(ended, { frameId: "main", errorText });
};

/** Where the page was sent, in turn. */
const wentTo = (r: Pick<Rig, "core">) =>
  r.core.sent.filter(({ method }) => method === "Page.navigate").map(({ params }) => params.url);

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

it.effect("a new tab whose address brings no page is done loading", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/nothing" });
    yield* r.until(handle, (state) => !state.loading && !state.starting);
  }),
);

it.effect("a page says nothing more of itself while the next is on its way", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    // One that loaded, and one that goes on loading.
    for (const url of ["https://b.test/", "https://b.test/picture"]) {
      const handle = yield* r.pages.create({ profile: PROFILE, url });
      yield* r.until(handle, (state) => state.url === url);
      yield* TestClock.adjust("1 second");
      yield* r.pages.go(handle, { kind: "url", url: SLOW }, PERSON);
      yield* r.until(handle, (state) => state.starting === true);
      const from = r.core.sent.length;
      yield* TestClock.adjust("20 seconds");
      yield* r.heard(handle);
      expect(r.core.sent.slice(from)).toEqual([]);
      expect((yield* r.state(handle)).usable).toBeUndefined();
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
    // Why it doesn't come is in its logs, which wait for no server.
    expect((yield* timed(r.calling(own, r.tools.logs({ tab, kind: "network" })))).ms).toBe(0);
    const look = yield* timed(codeOf(r.calling(own, r.tools.snapshot({ tab }))));
    expect(look.answer).toBe("WEB_NOT_COME");
    expect(look.ms).toBeLessThan(15_500);
    const elsewhere = r.calling(own, r.tools.navigate({ tab, to: "https://b.test/" }));
    expect(yield* through(elsewhere)).toMatch(/^Now at: b\.test/);
  }),
);

it.effect("a new tab left for another address hears no more of the one it left", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const ends = silent(r, SLOW);
    const handle = yield* r.pages.create({ profile: PROFILE, url: SLOW });
    yield* r.until(handle, (state) => state.starting === true);
    yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
    yield* r.until(handle, (state) => state.url === "https://b.test/" && !state.loading);
    const enabled = () => r.core.sent.filter(({ method }) => method === "Page.enable").length;
    const before = enabled();
    yield* ends("net::ERR_CONNECTION_TIMED_OUT");
    yield* r.heard(handle);
    expect((yield* r.state(handle)).failed).toBeUndefined();
    yield* r.calling(own, r.pages.snapshot(handle, {}, own));
    expect(enabled()).toBe(before);
  }),
);

it.effect(
  "a page drawn anew before it came goes where it was last sent, and nowhere once stopped",
  () =>
    Effect.gen(function* () {
      const r = yield* rig;
      const elsewhere = "https://b.test/unanswered";
      const handle = yield* r.pages.create({ profile: PROFILE, url: SLOW });
      yield* r.until(handle, (state) => state.starting === true);
      r.core.moved(handle);
      yield* r.heard(handle);
      yield* r.pages.go(handle, { kind: "url", url: elsewhere }, PERSON);
      yield* r.heard(handle);
      r.core.moved(handle);
      // It goes there as it is set up, which its logs wait for.
      yield* r.calling(own, r.pages.logs(handle, own, 0));
      expect(wentTo(r)).toEqual([SLOW, SLOW, elsewhere, elsewhere]);
      yield* r.pages.go(handle, { kind: "stop" }, PERSON);
      yield* r.until(handle, (state) => !state.loading);
      r.core.moved(handle);
      yield* r.calling(own, r.pages.logs(handle, own, 0));
      expect(wentTo(r)).toHaveLength(4);
    }),
);

it.effect("a page drawn anew as it is sent off has its directives before it is sent again", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const applied = yield* Deferred.make<void>();
    // Matter makes the guest anew, and only then refuses what was sent to the last.
    r.core.knobs.instead = ({ handle, method }) => {
      if (method !== "Page.navigate") return undefined;
      r.core.knobs.instead = () => undefined;
      r.core.knobs.configuring = Deferred.await(applied);
      r.core.moved(handle);
      return Effect.sleep("1 second").pipe(
        Effect.andThen(
          Effect.fail(new WebFailed({ reason: "WEB_STALE_REVISION", description: "Moved." })),
        ),
      );
    };
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://a.test/", agent: own });
    yield* TestClock.adjust("2 seconds");
    yield* r.heard(handle);
    expect(wentTo(r)).toHaveLength(1);
    yield* Deferred.succeed(applied, undefined);
    yield* r.until(handle, (state) => state.url === "https://a.test/" && !state.loading);
    expect(wentTo(r)).toHaveLength(2);
  }),
);

it.effect("an agent's reload of a page that hasn't come needs what going there does", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    yield* r.pages.answer(PROFILE.id, "https://slow.test:443", "agents", false);
    const handle = yield* r.pages.create({ profile: PROFILE, url: SLOW });
    yield* r.until(handle, (state) => state.starting === true);
    const reload = r.calling(own, r.pages.navigate(handle, { kind: "reload" }, own));
    expect(yield* through(codeOf(reload))).toBe("WEB_SITE_DENIED");
    expect(wentTo(r)).toEqual([SLOW]);
  }),
);

it.effect("an agent's reload of a page that failed to load needs what going there does", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    yield* r.pages.answer(PROFILE.id, "https://fail.test:443", "agents", false);
    const handle = yield* r.pages.create({ profile: PROFILE, url: "https://fail.test/" });
    yield* r.until(handle, (state) => state.failed !== undefined);
    const own = agent("own");
    const reload = r.calling(own, r.pages.navigate(handle, { kind: "reload" }, own));
    expect(yield* through(codeOf(reload))).toBe("WEB_SITE_DENIED");
    expect((yield* r.state(handle)).driver.kind).not.toBe("agent");
  }),
);

it.effect("a reload of a page that hasn't come asks for it again", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    yield* through(r.calling(own, r.tools.open({ url: SLOW })));
    const tab = (yield* r.browser.tabs)[0]?.id as string;
    const reload = yield* timed(r.calling(own, r.tools.navigate({ tab, to: "reload" })));
    expect(reload.answer).toBe(`The page is ${ON_ITS_WAY}`);
    expect(reload.ms).toBeLessThan(15_500);
    expect(wentTo(r)).toEqual([SLOW, SLOW]);
  }),
);

it.effect("a page stopped at a site once its call was answered: the next snapshot says so", () =>
  Effect.gen(function* () {
    const r = yield* browserRig;
    const profile = (yield* r.browser.defaultProfile).id;
    yield* r.pages.answer(profile, "https://denied.test:443", "agents", false);
    const { tab } = yield* open(r, own);
    // The tab that shows a page, and a new one.
    yield* through(r.calling(own, r.tools.navigate({ tab, to: SLOW })));
    const fresh = yield* open(r, own, SLOW);
    for (const id of [tab, fresh.tab]) {
      const handle = yield* handleIn(r, id);
      r.core.page(handle).unanswered = undefined;
      r.core.emit({ type: "blocked", handle, url: "https://denied.test/", by: "directive" });
      yield* r.until(id, (each) => pageOf(each)?.blocked !== undefined);
      expect(yield* through(r.calling(own, r.tools.snapshot({ tab: id })))).toContain(
        `In tab ${id}, the page tried to go on to denied.test, which the person doesn't let agents work on, so it stopped.`,
      );
    }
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

it.effect("a load that fails once its agent was answered, or the person took over, says so", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    for (const takes of [false, true]) {
      const handle = yield* r.opened(own);
      const ends = silent(r, SLOW);
      const navigating = yield* Effect.forkChild(Effect.result(going(r, handle, SLOW)));
      yield* r.until(handle, (state) => state.starting === true);
      if (takes) yield* r.pages.control(handle, "take");
      yield* through(Fiber.join(navigating));
      yield* ends("net::ERR_CONNECTION_TIMED_OUT");
      yield* r.until(handle, (each) => each.failed !== undefined);
      const state = yield* r.state(handle);
      expect(state).toMatchObject({ failed: { url: SLOW }, loading: false });
      expect(state.starting).toBeUndefined();
    }
  }),
);

it.effect("the person's address goes no further once an agent has the page", () =>
  Effect.gen(function* () {
    const r = yield* rig;
    const handle = yield* r.made();
    const from = wentTo(r).length;
    // The page moves on as the address is sent, and an agent takes it meanwhile.
    r.core.knobs.sending = ({ method }) => {
      if (method !== "Page.navigate") return;
      r.core.knobs.sending = () => undefined;
      const page = r.core.page(handle);
      page.state = { ...page.state, revision: "moved" };
    };
    yield* r.pages.go(handle, { kind: "url", url: "https://b.test/" }, PERSON);
    r.core.emit({ type: "navigation", handle, phase: "start", url: "https://a.test/own" });
    yield* r.until(handle, (state) => state.starting === true);
    const acting = yield* Effect.forkChild(
      Effect.result(r.calling(own, r.pages.act(handle, click(), own))),
    );
    yield* r.until(handle, (state) => state.driver.kind === "agent");
    r.core.said(handle, {});
    yield* TestClock.adjust("1 second");
    expect(wentTo(r)).toHaveLength(from);
    yield* Fiber.interrupt(acting);
  }),
);
